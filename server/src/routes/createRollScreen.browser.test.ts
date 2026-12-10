import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('create-roll screen in a real browser: edit-then-add, delete-then-add, save, clash renumbering, concurrent barcodes', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'rr_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) await db.query(await readFile(new URL(file, dir), 'utf8'));
    let sp = 0;
    const fakeClient = {
      query: (sql: string, params?: unknown[]) => {
        const t = String(sql).trim().toUpperCase();
        if (t === 'BEGIN' || t.startsWith('BEGIN ')) return db.query(`SAVEPOINT sp${++sp}`);
        if (t === 'COMMIT') return db.query(`RELEASE SAVEPOINT sp${sp--}`);
        if (t === 'ROLLBACK') return db.query(`ROLLBACK TO SAVEPOINT sp${sp--}`);
        return db.query(sql, params);
      },
      release: () => undefined, on: () => undefined,
    };
    setPoolOverrideForTests({ connect: async () => fakeClient, query: (sql: string, params?: unknown[]) => db.query(sql, params), on: () => undefined });
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;
    const co = randomUUID(), user = randomUUID(), box = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active,default_currency_code) VALUES ($1,'TR','تركيا تجريبي',true,'TRY')", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'adm','x','admin',true)", [user, co]);
    const wk = randomUUID(), ac = randomUUID(), nobody = randomUUID();
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active,full_name) VALUES ($1,$4,'wk','x','warehouse',true,'موظف مخزن'),($2,$4,'ac','x','accountant',true,'محاسب'),($3,$4,'nb','x','viewer',true,'بلا صلاحيات')", [wk, ac, nobody, co]);
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const token = signAuthToken({ sub: user, companyId: co, username: 'adm', role: 'admin', permissions: [], isPlatformAdmin: false });
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const tok = (id: string, role: string, permissions: string[]) => signAuthToken({ sub: id, companyId: co, username: role, role, permissions, isPlatformAdmin: false });
    const T = { admin: token, wk: tok(wk, 'warehouse', ['inventory.view', 'inventory.manage']), ac: tok(ac, 'accountant', ['sales.view']), nb: tok(nobody, 'viewer', []) };
    const as = (who: keyof typeof T) => (method: 'GET' | 'PUT' | 'POST' | 'PATCH', path: string, payload?: unknown) => app.inject({ method, url: path, headers: { authorization: `Bearer ${T[who]}` }, payload: payload as never });

    const wh = randomUUID();
    await q("INSERT INTO warehouses(id,company_id,code,name,fabric_stage) VALUES ($1,$2,'W','مستودع الخام','RAW')", [wh, co]).catch(async () => { await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W','مستودع الخام')", [wh, co]); });
    const cat = async (parent: string | null, name: string) => (await q("INSERT INTO fabric_categories(company_id,parent_id,code,name) VALUES ($1,$2,$3,$3) RETURNING id", [co, parent, name]))[0].id as string;
    const l1 = await cat(null, 'ORIGINAL OXFORD'); const l2 = await cat(l1, '261600'); const l3 = await cat(l2, 'خام'); await cat(l3, '0');
    const { createServer } = await import('vite');
    const { default: puppeteer } = await import('puppeteer-core');
    const root = 'd:/projects/clotex';
    const server = await createServer({ root, server: { host: '127.0.0.1', port: 51799, strictPort: true } });
    await server.listen();
    const browser = await puppeteer.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
    const page = await browser.newPage();
    const errors: string[] = []; const failures: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e.message)));
    await page.evaluateOnNewDocument((tok: string) => { localStorage.setItem('fabric_erp_api_base_url', 'http://127.0.0.1:51799'); localStorage.setItem('fabric_erp_api_token', tok); }, token);
    await page.setRequestInterception(true);
    page.on('request', async (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/')) {
        try {
          const response = await app.inject({ method: request.method() as 'GET', url: url.pathname + url.search, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, payload: request.postData() || undefined });
          if (response.statusCode >= 400) failures.push(`${request.method()} ${url.pathname} ${response.statusCode} ${response.body.slice(0, 160)}`);
          await request.respond({ status: response.statusCode, contentType: 'application/json', body: response.body });
        } catch (e) { failures.push(String(e)); await request.respond({ status: 500, body: String(e) }); }
        return;
      }
      if (url.hostname !== '127.0.0.1') { await request.respond({ status: 204 }); return; }
      await request.continue();
    });
    await page.setViewport({ width: 1300, height: 1000 });
    await page.goto('http://127.0.0.1:51799/inventory/create', { waitUntil: 'networkidle2' });
    await new Promise((r) => setTimeout(r, 2500));
    const pick = async (sel: string, label: string) => {
      await page.waitForFunction((s, l) => { const el = document.querySelector(s) as HTMLSelectElement | null; return !!el && [...el.options].some((o) => (o.textContent ?? '').includes(l)); }, { timeout: 15000 }, sel, label);
      await page.evaluate((s, l) => { const el = document.querySelector(s) as HTMLSelectElement; const o = [...el.options].find((x) => (x.textContent ?? '').includes(l))!; el.value = o.value; el.dispatchEvent(new Event('change', { bubbles: true })); }, sel, label);
    };
    await page.type('#name', 'ORIGINAL OXFORD'); await new Promise((r) => setTimeout(r, 800));
    await page.evaluate(() => { const li = [...document.querySelectorAll('button,li,div')].find((e) => (e.textContent ?? '').trim() === 'ORIGINAL OXFORD' && e.children.length === 0) as HTMLElement | undefined; li?.click(); });
    await pick('#fabric-code', '261600'); await pick('#color-name', 'خام'); await pick('#color-code', '0');
    const bc = async () => page.$eval('#barcode', (e) => (e as HTMLInputElement).value);
    const addRoll = async (len: string) => {
      await page.click('#length', { clickCount: 3 }); await page.type('#length', len);
      const before = await bc();
      await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.textContent ?? '').includes('إضافة إلى القائمة')) as HTMLButtonElement; b.click(); });
      await new Promise((r) => setTimeout(r, 500));
      return before;
    };
    const added: string[] = [];
    for (const len of ['50', '51', '52', '53']) added.push(await addRoll(len));
    console.log('ADDED_BARCODES', JSON.stringify(added), 'next field', await bc());
    const rows = async () => page.evaluate(() => [...document.querySelectorAll('table tbody tr')].map((tr) => (tr.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 90)).filter((t) => /00\d{5}/.test(t)));
    console.log('ROWS1', JSON.stringify(await rows()));
    const btns = await page.evaluate(() => [...document.querySelectorAll('table tbody tr')].filter((tr) => /00\d{5}/.test(tr.textContent ?? '')).slice(0, 1).map((tr) => [...tr.querySelectorAll('button')].map((b) => `${b.getAttribute('title') ?? ''}|${b.getAttribute('aria-label') ?? ''}|${(b.textContent ?? '').trim()}`)));
    console.log('ROW_BUTTONS', JSON.stringify(btns));
    const click = async (text: string) => page.evaluate((t) => { const x = [...document.querySelectorAll('button')].find((e) => (e.textContent ?? '').includes(t)) as HTMLButtonElement | undefined; if (!x) throw new Error('no button ' + t); x.click(); }, text);
    const rowBtn = async (rowIdx: number, icon: string) => page.evaluate((i, ic) => { const trs = [...document.querySelectorAll('table tbody tr')].filter((tr) => /00\d{5}/.test(tr.textContent ?? '')); const b = [...trs[i].querySelectorAll('button')].find((x) => (x.textContent ?? '').includes(ic)) as HTMLButtonElement; b.click(); }, rowIdx, icon);
    const barcodesInList = async () => (await rows()).map((r) => /(00\d{5})/.exec(r)![1]);
    // السيناريو 1: تعديل التوب الأول ثم تحديثه ثم إضافة توب جديد — لا يجوز أن يتغير باركود الأول ولا أن يُحدَّث بدل الإضافة
    const first = (await barcodesInList())[0];
    await rowBtn(0, '✏️'); await new Promise((r) => setTimeout(r, 400));
    console.log('EDIT_MODE_BARCODE_FIELD', await bc(), 'expected first', first);
    await page.click('#length', { clickCount: 3 }); await page.type('#length', '60');
    await click('تحديث'); await new Promise((r) => setTimeout(r, 500));
    const afterUpdate = await rows();
    console.log('AFTER_UPDATE', JSON.stringify(afterUpdate), 'field now', await bc());
    const freshBeforeAdd = await bc();
    await addRoll('70');
    const afterAdd = await barcodesInList();
    console.log('AFTER_ADD_BARCODES', JSON.stringify(afterAdd), 'new roll used', freshBeforeAdd);
    assert.equal(afterAdd.length, 5, 'الإضافة تضيف سطراً جديداً ولا تحدّث الأول');
    assert.equal(afterAdd[0], first, 'باركود التوب الأول ثابت');
    assert.equal(new Set(afterAdd).size, 5, 'لا باركود مكرر بالقائمة');
    // السيناريو 2: حذف توب من المنتصف ثم إضافة توب جديد
    await rowBtn(1, '🗑️'); await new Promise((r) => setTimeout(r, 400));
    await addRoll('80');
    const afterDelAdd = await barcodesInList();
    console.log('AFTER_DELETE_ADD', JSON.stringify(afterDelAdd));
    assert.equal(afterDelAdd.length, 5); assert.equal(new Set(afterDelAdd).size, 5); assert.equal(afterDelAdd[0], first);
    // السيناريو 3أ: جهاز آخر حفظ توباً بباركود موجود بقائمتنا قبل أن نحفظ (سباق حقيقي) — يجب إعادة ترقيم المولَّد تلقائياً لا الفشل
    const dummyItem = randomUUID();
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,'ZZ','ZZ ITEM')", [dummyItem, co]);
    const clash = afterDelAdd[1];
    await q("INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,status) VALUES ($1,$2,$3,$4,10,'AVAILABLE')", [co, clash, dummyItem, wh]);
    // السيناريو 3: حفظ القائمة كاملة
    await click('حفظ كل الأتواب'); await new Promise((r) => setTimeout(r, 3500));
    const saved = (await q("SELECT barcode, length_m::float len FROM fabric_rolls WHERE company_id=$1 ORDER BY barcode", [co])) as Array<{ barcode: string; len: number }>;
    console.log('SAVED_IN_DB', JSON.stringify(saved));
    console.log('PAGE_AFTER_SAVE', JSON.stringify((await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 300)));
    const savedMine = saved.filter((r) => r.len !== 10);
    assert.equal(savedMine.length, 5, 'كل الأتواب الخمسة انحفظت رغم التعارض');
    assert.equal(saved.filter((r) => r.barcode === clash).length, 1, 'باركود الجهاز الآخر لم يُمسّ');
    const shown = (await barcodesInList()).concat([]);
    assert.ok(savedMine.some((r) => r.barcode === first), 'الأول بباركوده');
    assert.equal(new Set(saved.map((r) => r.barcode)).size, saved.length);
    assert.equal(saved.find((r) => r.barcode === first)?.len, 60, 'تعديل التوب الأول انحفظ');
    // السيناريو 4: توليد باركودات من مستخدمين مختلفين بالتزامن
    const u2 = randomUUID();
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$2,'u2','x','admin',true)", [u2, co]);
    const t2 = signAuthToken({ sub: u2, companyId: co, username: 'u2', role: 'admin', permissions: [], isPlatformAdmin: false });
    const calls = await Promise.all(Array.from({ length: 12 }, (_, i) => app.inject({ method: 'GET', url: '/api/inventory/rolls/next-barcode', headers: { authorization: `Bearer ${i % 2 ? t2 : token}` } })));
    const got = calls.map((c) => c.json().data.barcode as string);
    console.log('CONCURRENT_BARCODES', JSON.stringify(got));
    assert.equal(new Set(got).size, got.length, 'لا يتكرر باركود بين المستخدمين المتزامنين');
    assert.ok(got.every((b) => !saved.some((r) => r.barcode === b)), 'لا يُقترح باركود محفوظ');
    await browser.close(); await server.close();
    await app.close(); setPoolOverrideForTests(null as never);
    await db.query('ROLLBACK');
  } finally { await db.end(); }
});
