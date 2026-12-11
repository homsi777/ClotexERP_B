import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** تصحيح نوع الخدمة أثناء الفوترة، مراجع LX الأرشيفية، إشعارات المصنعية، وتفاصيل فواتير الخدمات. */
test('external billing: service correction, legacy LX reference, grouped alerts, invoice detail', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'em_' + randomUUID().replaceAll('-', '');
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

    const co = randomUUID(), adm = randomUUID(), acc = randomUUID(), keeper = randomUUID();
    const whRaw = randomUUID(), whFin = randomUUID(), itA = randomUUID(), itB = randomUUID(), c1 = randomUUID();
    const s1 = randomUUID(), s2 = randomUUID(), s3 = randomUUID();
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role,is_active) VALUES ($1,$4,'adm','x','admin',true),($2,$4,'acc','x','accountant',true),($3,$4,'keeper','x','warehouse',true)", [adm, acc, keeper, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name,fabric_stage) VALUES ($1,$3,'W1','خام','RAW'),($2,$3,'W2','جاهز','FINISHED')", [whRaw, whFin, co]);
    await q("INSERT INTO fabric_items(id,company_id,name,internal_code,is_active) VALUES ($1,$3,'خامة أ','A1',true),($2,$3,'خامة ب','B2',true)", [itA, itB, co]);
    await q("INSERT INTO fabric_colors(id,company_id,name_ar,color_code) VALUES ($1,$2,'أحمر','R1')", [c1, co]);
    await q("INSERT INTO suppliers(id,company_id,code,name,is_active) VALUES ($1,$4,'S1','مصبغة النور',true),($2,$4,'S2','مصبغة الأمل',true),($3,$4,'S3','مورد بضائع',true)", [s1, s2, s3, co]);
    let n = 0;
    const mkRoll = async (item: string, m: number, kg: number) => {
      const id = randomUUID();
      await q("INSERT INTO fabric_rolls(id,company_id,barcode,item_id,color_id,warehouse_id,length_m,actual_weight_kg,width_cm,gsm,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,150,150,'AVAILABLE')", [id, co, `E${++n}`, item, c1, whRaw, m, kg]);
      return id;
    };
    const { setCompanyActivationStatus } = await import('../services/activationService.js');
    await setCompanyActivationStatus(fakeClient as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
    const { signAuthToken } = await import('../middleware/auth.js');
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const tok = (id: string, role: string, perms: string[] = []) => signAuthToken({ sub: id, companyId: co, username: 'u', role, permissions: perms, isPlatformAdmin: false });
    const T = { adm: tok(adm, 'admin'), acc: tok(acc, 'accountant'), keeper: tok(keeper, 'warehouse', ['inventory.manage', 'inventory.view']) };
    const call = (method: 'GET' | 'POST' | 'PUT', path: string, payload?: unknown, as = T.acc) => app.inject({ method, url: path, headers: { authorization: `Bearer ${as}` }, payload: payload as never });
    const data = <X,>(r: { json: () => { data: X } }) => r.json().data;
    const SE = '/api/supplier-external', BL = '/api/external-billing';
    const mkSvc = async (name: string, code: string) => data<{ id: string }>(await call('POST', '/api/external-jobs/preparation-types', { name, code }));
    const prep = await mkSvc('تحضير', 'PRE'), dye = await mkSvc('صباغة', 'DYE');
    assert.equal((await call('PUT', `${SE}/suppliers/${s2}/services`, { items: [{ serviceId: prep.id, isActive: true }, { serviceId: dye.id, isActive: true }] })).statusCode, 200);
    const price = (svc: string, unitPrice: number, unit = 'METER') => call('POST', `${SE}/suppliers/${s2}/prices`, { serviceId: svc, unitPrice, currencyCode: 'USD', pricingUnit: unit, billingBasis: 'RECEIVED' });
    assert.equal((await price(prep.id, 1)).statusCode, 200); assert.equal((await price(dye.id, 4)).statusCode, 200);
    assert.equal((await call('PUT', `${SE}/settings`, { legacyReceiptEnabled: true }, T.adm)).statusCode, 200);

    // استلام مرحّل (مرجع LX): الموظف سجّل «تحضير» والحقيقي «صباغة»
    const lr = await call('POST', `${SE}/legacy-receipt`, { requestId: randomUUID(), supplierId: s2, serviceIds: [prep.id], supplierReceiptNo: 'OLD-1', legacyDispatchNo: 'OLD-D1', destinationWarehouseId: whFin, billingStatus: 'UNBILLED',
      lines: [{ itemId: itA, lengthM: 100, weightKg: 40, colorId: c1 }, { itemId: itB, lengthM: 60, weightKg: 20, colorId: c1 }] }, T.keeper);
    assert.equal(lr.statusCode, 201, lr.body);
    const L = data<{ jobId: string; jobNo: string; batchId: string }>(lr);
    const rollSnap = async () => JSON.stringify(await q("SELECT id, length_m::text, status, unit_cost::text FROM fabric_rolls WHERE company_id=$1 ORDER BY id", [co]));
    const movSnap = async () => (await q("SELECT count(*)::int AS n FROM inventory_movements WHERE company_id=$1", [co]))[0].n;
    const glSnap = async () => (await q("SELECT count(*)::int AS n FROM journal_entries WHERE company_id=$1", [co]))[0].n;
    // استلام جزئي/غير مُنهى مخزنياً: البنود تظهر للتسعير رغم عدم «انتهاء الاستلام»
    await q('UPDATE external_jobs SET inventory_completed_at=NULL WHERE id=$1', [L.jobId]);
    const lines0 = data<Array<Record<string, any>>>(await call('GET', `${BL}/lines?supplierId=${s2}`));
    assert.equal(lines0.length, 2, 'بنود الاستلام تظهر دون انتظار إنهاء الاستلام');
    assert.ok(lines0.every((l) => l.sent_unknown_legacy === true && l.sent_service_name === null && l.received_service_name === 'تحضير' && l.billed_service_name === 'تحضير' && l.receipt_no), 'الخدمة عند الإرسال غير معروفة + رقم مستند الاستلام');
    assert.ok(lines0.every((l) => l.suggested_price === 1), 'السعر المقترح لخدمة تحضير');

    // إشعارات: مجمّعة بمستند الاستلام، بدفتر الاستلام لا بالإرسالية، وLX لا يظهر كمتأخر
    const pq = data<{ items: Array<{ kind: string; id: string; label?: string; count?: number; href?: string }> }>(await call('GET', '/api/sales-invoices/pricing-queue'));
    const ext = pq.items.filter((i) => i.kind === 'EXTERNAL');
    assert.equal(ext.length, 1, 'إشعار واحد لمستند الاستلام');
    assert.equal(ext[0].count, 2); assert.equal(ext[0].label, 'مصنعية مستلمة بحاجة إلى تسعير');
    assert.ok(ext[0].href!.startsWith('/purchases/external-billing?') && ext[0].href!.includes(`job=${L.jobId}`) && !ext[0].href!.includes('external-jobs'), 'يفتح شاشة التسعير والفوترة');
    await q("UPDATE external_jobs SET sent_date = current_date - 200 WHERE id=$1", [L.jobId]);
    const late = await q("SELECT 1 FROM external_jobs j WHERE j.company_id=$1 AND j.document_status='CONFIRMED' AND j.job_kind<>'LEGACY_RECEIPT' AND j.lifecycle_closed_at IS NULL AND j.id=$2", [co, L.jobId]);
    assert.equal(late.length, 0);

    // تعديل الخدمة أثناء التسعير: تحضير ← صباغة
    const before = { rolls: await rollSnap(), mov: await movSnap(), gl: await glSnap() };
    const target = lines0[0];
    assert.equal((await call('POST', `${BL}/lines/service`, { lineId: target.id, serviceId: dye.id, reason: 'x' })).statusCode, 400, 'سبب قصير مرفوض');
    assert.equal((await call('POST', `${BL}/lines/service`, { lineId: target.id, serviceId: dye.id, reason: 'فاتورة المصبغة تثبت أنها صباغة' }, T.keeper)).statusCode, 403, 'مسؤول المخزون لا يعدّل الخدمة');
    // سعّر أولاً بالسعر القديم ثم صحّح الخدمة: لا يُعتمد السعر السابق
    assert.equal((await call('POST', `${BL}/lines/price`, { lines: [{ id: target.id, unitPrice: 1, currencyCode: 'USD' }] })).statusCode, 200);
    const ch = await call('POST', `${BL}/lines/service`, { lineId: target.id, serviceId: dye.id, reason: 'فاتورة المصبغة تثبت أنها صباغة' });
    assert.equal(ch.statusCode, 200, ch.body);
    const after = data<Array<Record<string, any>>>(await call('GET', `${BL}/lines?jobId=${L.jobId}`)).find((l) => l.id === target.id)!;
    assert.equal(after.status, 'PENDING', 'عاد بانتظار التسعير'); assert.equal(after.unit_price, null, 'السعر السابق لم يُعتمد');
    assert.equal(after.suggested_price, 4, 'سعر مقترح جديد من دليل صباغة');
    assert.deepEqual([after.sent_service_name, after.received_service_name, after.billed_service_name], [null, 'تحضير', 'صباغة'], 'ثلاثة حقول مستقلة');
    assert.equal(after.service_change_reason, 'فاتورة المصبغة تثبت أنها صباغة');
    assert.equal(JSON.stringify({ rolls: await rollSnap(), mov: await movSnap(), gl: await glSnap() }), JSON.stringify(before), 'لا تغيير بالمخزون ولا حركات ولا قيود');
    assert.equal((await q("SELECT name FROM external_job_services WHERE id=(SELECT job_service_id FROM external_service_billing_lines WHERE id=$1)", [target.id]))[0].name, 'تحضير', 'بيانات الاستلام الأصلية لم تتغير');
    const log = data<Array<{ from_service_name: string; to_service_name: string; reason: string; by: string }>>(await call('GET', `${BL}/lines/${target.id}/service-changes`));
    assert.deepEqual([log.length, log[0].from_service_name, log[0].to_service_name], [1, 'تحضير', 'صباغة']);
    assert.equal((await call('POST', `${BL}/lines/service`, { lineId: target.id, serviceId: dye.id, reason: 'تكرار نفس الخدمة' })).statusCode, 400, 'نفس الخدمة المعتمدة');

    // تسعير الجميع + فاتورة تجمع مستندين: الثاني استلام مرحّل آخر
    const lr2 = await call('POST', `${SE}/legacy-receipt`, { requestId: randomUUID(), supplierId: s2, serviceIds: [dye.id], supplierReceiptNo: 'OLD-2', destinationWarehouseId: whFin, billingStatus: 'UNBILLED', lines: [{ itemId: itA, lengthM: 50, weightKg: 18, colorId: c1 }] }, T.keeper);
    assert.equal(lr2.statusCode, 201, lr2.body);
    const all = data<Array<Record<string, any>>>(await call('GET', `${BL}/lines?supplierId=${s2}`));
    assert.equal(all.length, 3);
    assert.equal(new Set(all.map((l) => l.batch_id)).size, 2, 'مستندا استلام منفصلان');
    assert.equal((await call('POST', `${BL}/lines/price`, { lines: all.map((l) => ({ id: l.id, unitPrice: Number(l.suggested_price ?? 1), currencyCode: 'USD' })) })).statusCode, 200);
    const pq2 = data<{ items: Array<{ kind: string; label?: string; count?: number }> }>(await call('GET', '/api/sales-invoices/pricing-queue')).items.filter((i) => i.kind === 'EXTERNAL');
    assert.ok(pq2.every((i) => i.label === 'مصنعية مسعّرة بانتظار الفوترة'), 'بعد التسعير: بانتظار الفوترة');
    const invR = await call('POST', `${BL}/invoices`, { supplierId: s2, supplierInvoiceNo: 'SUP-9', supplierInvoiceDate: '2026-12-01', lineIds: all.map((l) => l.id), acknowledgeUnknownBilling: true, acknowledgeOpeningBalance: true });
    assert.equal(invR.statusCode, 201, invR.body);
    const created = data<Array<{ id: string; total: number }>>(invR);
    assert.equal(created.length, 1, 'فاتورة واحدة لمستندي استلام');
    const list = data<Array<{ id: string; lines: number }>>(await call('GET', `${BL}/invoices`));
    assert.equal(list.filter((i) => i.id === created[0].id).length, 1, 'سطر واحد للفاتورة');
    const detail = data<{ invoice: { invoice_no: string }; lines: Array<{ receipt_no: string; billed_service_name: string; received_service_name: string; service_changed: boolean; job_no: string }> }>(await call('GET', `${BL}/invoices/${created[0].id}`));
    assert.equal(detail.lines.length, 3); assert.equal(new Set(detail.lines.map((l) => l.receipt_no)).size, 2);
    assert.ok(detail.lines.some((l) => l.service_changed && l.billed_service_name === 'صباغة' && l.received_service_name === 'تحضير'));
    assert.equal((await call('GET', `${BL}/invoices/${created[0].id}`, undefined, T.keeper)).statusCode, 403);
    // منع إعادة فوترة بند مفوتر، وتعديل خدمة بند مفوتر
    assert.equal((await call('POST', `${BL}/invoices`, { supplierId: s2, supplierInvoiceNo: 'SUP-10', supplierInvoiceDate: '2026-12-01', lineIds: [all[0].id], acknowledgeUnknownBilling: true, acknowledgeOpeningBalance: true })).statusCode, 409);
    assert.equal((await call('POST', `${BL}/lines/service`, { lineId: all[1].id, serviceId: prep.id, reason: 'محاولة على مفوتر' })).statusCode, 400);
    const pq3 = data<{ items: Array<{ kind: string }> }>(await call('GET', '/api/sales-invoices/pricing-queue')).items.filter((i) => i.kind === 'EXTERNAL');
    assert.equal(pq3.length, 0, 'تختفي الإشعارات بعد الفوترة');
    // المحاسب فقط يرى طابور الإشعارات الخارجية
    const kq = data<{ items: unknown[] }>(await call('GET', '/api/sales-invoices/pricing-queue', undefined, T.keeper));
    assert.equal(kq.items.length, 0);
    setPoolOverrideForTests(null);
    await app.close();
  } finally {
    setPoolOverrideForTests(null);
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
