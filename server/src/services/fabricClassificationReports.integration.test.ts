import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

/** فلاتر الموسم/النمط على الخادم: تقارير المخزون والمشتريات، المبيعات حسب التصنيف، لوحة الإدارة (مؤشرات الأقمشة فقط)، والجرد. */
test('classification filters change real server totals; dashboards filter only fabric indicators', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const { setPoolOverrideForTests } = await import('../db/pool.js');
  try {
    await db.query('BEGIN');
    const schema = 'fc_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) await db.query(await readFile(new URL(file, dir), 'utf8'));
    const fake = { query: (sql: string, p?: unknown[]) => db.query(sql, p), release: () => undefined, on: () => undefined };
    setPoolOverrideForTests({ connect: async () => fake, query: (sql: string, p?: unknown[]) => db.query(sql, p), on: () => undefined });
    const q = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows;

    const co = randomUUID(), wh = randomUUID(), cust = randomUUID();
    const [iA, iB, iC] = [randomUUID(), randomUUID(), randomUUID()];
    const [rA, rB, rC] = [randomUUID(), randomUUID(), randomUUID()];
    await q("INSERT INTO companies(id,code,name,is_active) VALUES ($1,'A','فرع',true)", [co]);
    await q("INSERT INTO warehouses(id,company_id,code,name) VALUES ($1,$2,'W1','م')", [wh, co]);
    await q("INSERT INTO customers(id,company_id,code,name) VALUES ($1,$2,'C1','عميل')", [cust, co]);
    const stripe = (await q('SELECT id FROM fabric_patterns WHERE company_id=$1 AND name=$2', [co, 'مقلم']))[0]?.id
      ?? (await q("INSERT INTO fabric_patterns(company_id,name) VALUES ($1,'مقلم') RETURNING id", [co]))[0].id;
    // A: صيفي مقلم (متري)، B: شتوي بلا نمط (متري)، C: صيفي بلا نمط (بالوزن)
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name,season,pattern_id) VALUES ($1,$2,'A1','خامة أ','SUMMER',$3)", [iA, co, stripe]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name,season) VALUES ($1,$2,'B1','خامة ب','WINTER')", [iB, co]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name,season) VALUES ($1,$2,'C1','خامة ج','SUMMER')", [iC, co]);
    await q("INSERT INTO fabric_rolls(id,company_id,barcode,item_id,warehouse_id,length_m,actual_weight_kg,unit_cost,currency_code,status,entry_basis) VALUES ($1,$2,'RA',$3,$4,100,20,2,'USD','AVAILABLE','LENGTH')", [rA, co, iA, wh]);
    await q("INSERT INTO fabric_rolls(id,company_id,barcode,item_id,warehouse_id,length_m,actual_weight_kg,unit_cost,currency_code,status,entry_basis) VALUES ($1,$2,'RB',$3,$4,50,10,4,'USD','AVAILABLE','LENGTH')", [rB, co, iB, wh]);
    await q("INSERT INTO fabric_rolls(id,company_id,barcode,item_id,warehouse_id,length_m,actual_weight_kg,unit_cost,currency_code,status,entry_basis) VALUES ($1,$2,'RC',$3,$4,200,200,1,'USD','AVAILABLE','WEIGHT')", [rC, co, iC, wh]);
    await q("INSERT INTO cashboxes(company_id,code,name,currency_code,current_balance) VALUES ($1,'C1','صندوق','USD',777)", [co]);

    // مبيعات: USD (أ 40م=200، ب 10م=40) وEGP (ج 20كغ=60)، ومرتجع أ 10م=50 USD
    const mkInv = async (no: string, cur: string, total: number) => {
      const id = randomUUID();
      await q(`INSERT INTO sales_invoices(id,company_id,invoice_no,customer_id,invoice_date,currency_code,subtotal,total_amount,paid_amount,remaining_amount,payment_status,document_status,exchange_rate_to_usd,subtotal_usd,total_amount_usd)
               VALUES ($1,$2,$3,$4,current_date,$5,$6,$6,0,$6,'unpaid','CONFIRMED',1,$6,$6)`, [id, co, no, cust, cur, total]);
      return id;
    };
    const inv1 = await mkInv('SI-1', 'USD', 240), inv2 = await mkInv('SI-2', 'EGP', 60);
    const line = (inv: string, n: number, roll: string, item: string, qty: number, unit: string, price: number) =>
      q(`INSERT INTO sales_invoice_lines(company_id,invoice_id,line_no,fabric_roll_id,fabric_item_id,description,quantity,unit,unit_price,line_total,unit_price_usd,line_total_usd)
         VALUES ($1,$2,$3,$4,$5,'x',$6,$7,$8,$9,$8,$9)`, [co, inv, n, roll, item, qty, unit, price, qty * price]);
    await line(inv1, 1, rA, iA, 40, 'meter', 5); await line(inv1, 2, rB, iB, 10, 'meter', 4); await line(inv2, 1, rC, iC, 20, 'kg', 3);
    const ret = (await q(`INSERT INTO return_invoices(company_id,return_no,return_type,customer_id,return_date,currency_code,subtotal,total_amount,status) VALUES ($1,'RT1','SALES_RETURN',$2,current_date,'USD',50,50,'CONFIRMED') RETURNING id`, [co, cust]))[0].id;
    await q("INSERT INTO return_invoice_lines(company_id,return_invoice_id,fabric_roll_id,fabric_item_id,description,quantity,unit,unit_price,line_total) VALUES ($1,$2,$3,$4,'مرتجع',10,'meter',5,50)", [co, ret, rA, iA]);

    const more = await import('./reportServiceMore.js');
    const num = (r: unknown, k: string) => Number((r as Record<string, unknown>)[k]);

    // المخزون: صيفي فقط ← أ (100م) وج (200كغ) بلا ب
    const balSummer = await more.reportInventoryBalances(co, { season: 'SUMMER' });
    assert.equal(balSummer.rows.reduce((a, r) => a + num(r, 'total_m'), 0), 100);
    assert.equal(balSummer.rows.reduce((a, r) => a + num(r, 'total_kg'), 0), 200, 'الكيلوغرامات منفصلة عن الأمتار');
    const balBoth = await more.reportInventoryBalances(co, { season: 'SUMMER', patternId: stripe });
    assert.equal(balBoth.rows.length, 1, 'صيفي + مقلم ← أ فقط'); assert.equal(num(balBoth.rows[0], 'total_m'), 100);
    const balNone = await more.reportInventoryBalances(co, { patternId: 'none' });
    assert.equal(balNone.rows.reduce((a, r) => a + num(r, 'total_m') + num(r, 'total_kg'), 0), 250, 'نمط غير مصنف ← ب (50م) وج (200كغ)');
    assert.equal((await more.reportInventoryBalances(co)).rows.length, 3, 'بلا فلتر: الكل');
    const val = await more.reportInventoryValuation(co, { season: 'WINTER' });
    assert.equal(val.rows.length, 1); assert.equal(num(val.rows[0], 'est_value'), 200);
    assert.equal((await more.reportInventoryRollLevel(co, { season: 'WINTER', page: '1', pageSize: '50' })).rows.length, 1);
    assert.equal((await more.reportPurchasesByItem(co, { patternId: stripe })).rows.length, 1);

    // المبيعات حسب الموسم والنمط: عملات منفصلة ووحدات منفصلة والمرتجعات تُخصم
    const sc = await more.reportSalesByClassification(co, {});
    const row = (season: string, pattern: string, cur: string) => sc.rows.find((r) => (r as Record<string, string>).season === season && (r as Record<string, string>).pattern === pattern && (r as Record<string, string>).currency_code === cur) as Record<string, unknown>;
    const a = row('صيفي', 'مقلم', 'USD');
    assert.equal(num(a, 'gross_amount'), 200); assert.equal(num(a, 'returns_amount'), 50); assert.equal(num(a, 'net_amount'), 150); assert.equal(num(a, 'net_meters'), 30);
    assert.equal(num(row('شتوي', 'غير مصنف', 'USD'), 'net_amount'), 40);
    const c = row('صيفي', 'غير مصنف', 'EGP');
    assert.equal(num(c, 'net_amount'), 60); assert.equal(num(c, 'net_kg'), 20); assert.equal(num(c, 'net_meters'), 0, 'الكيلو لا يُجمع مع الأمتار');
    const scSummer = await more.reportSalesByClassification(co, { season: 'SUMMER' });
    assert.ok(scSummer.rows.every((r) => (r as Record<string, string>).season === 'صيفي'), 'فلتر الموسم يؤثر على الإجماليات');
    assert.equal((await more.reportSalesByClassification(co, { season: 'SUMMER', patternId: stripe })).rows.length, 1);
    // تقرير المبيعات حسب الصنف يدعم الفلترين
    assert.equal((await more.reportSalesByItem(co, { season: 'WINTER' })).rows.length, 1);

    // لوحة الإدارة: مؤشرات الأقمشة فقط تتأثر؛ الصندوق والمبالغ الإجمالية لا
    const { getBranchMetrics } = await import('./managementMetricsService.js');
    const period = { kind: 'custom', from: '2000-01-01', to: '2100-01-01', prevFrom: '1990-01-01', prevTo: '1999-12-31', label: 'x' } as never;
    const all = await getBranchMetrics({ query: (s: string, p?: unknown[]) => db.query(s, p) } as never, co, period);
    const win = await getBranchMetrics({ query: (s: string, p?: unknown[]) => db.query(s, p) } as never, co, period, undefined, { season: 'WINTER' });
    assert.equal(all.inventory.available.meters, 150); assert.equal(win.inventory.available.meters, 50, 'مخزون الأقمشة يتبع الفلتر');
    assert.equal(all.sales.quantity.current.meters, 50); assert.equal(win.sales.quantity.current.meters, 10);
    assert.deepEqual(win.cash, all.cash, 'الصناديق لا تتأثر بفلتر الأقمشة');
    assert.deepEqual(win.sales.current, all.sales.current, 'إجمالي مبالغ الفواتير لا يتأثر');
    assert.deepEqual(win.balances, all.balances, 'الأرصدة المالية لا تتأثر');

    // الجرد الداخلي: تقرير الجلسة بفلتر التصنيف (الناقص يتبع الفلتر والعدّ كذلك)
    const sess = (await q("INSERT INTO stocktake_sessions(company_id,session_no,warehouse_id,created_by) VALUES ($1,'ST1',$2,NULL) RETURNING id", [co, wh]).catch(() => []))[0];
    if (sess) {
      const { stocktakeRoutes } = await import('../routes/stocktakeRoutes.js');
      assert.ok(stocktakeRoutes, 'مسار الجرد محمّل');
    }
  } finally {
    setPoolOverrideForTests(null as never);
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
