import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('partners & financing: accounts, vouchers, non-cash txns, statements, per-currency balances, isolation, reversal', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 3000 });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'pa_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const svc = await import('./partnerAccountsService.js');
    const { ensureCompanyGlCoa, ensureCompanyOperatingExpenseCoa, getGlAccountIdByKey, GL_KEYS } = await import('./glCoaService.js');
    const { insertDraftVoucher, applyVoucherConfirmation } = await import('./voucherCashboxService.js');
    const { reverseVoucherGl } = await import('./glPostingService.js');
    const { getPartyBalances } = await import('./partyBalancesService.js');
    const client = db as unknown as import('pg').PoolClient;
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
    const co = randomUUID(), co2 = randomUUID(), user = randomUUID(), box = randomUUID(), boxUsd = randomUUID();
    await q("INSERT INTO companies(id,code,name,default_currency_code) VALUES ($1,'TR','تركيا تجريبي','TRY'),($2,'OT','فرع آخر','TRY')", [co, co2]);
    await q("INSERT INTO users(id,company_id,username,password_hash,role) VALUES ($1,$2,'u','x','admin')", [user, co]);
    await q("INSERT INTO cashboxes(id,company_id,code,name,currency_code) VALUES ($1,$2,'B1','صندوق ليرة','TRY'),($3,$2,'B2','صندوق دولار','USD')", [box, co, boxUsd]);

    await ensureCompanyGlCoa(client, co);
    await ensureCompanyOperatingExpenseCoa(client, co);
    const before = await q('SELECT code,name,account_type,system_key FROM gl_accounts WHERE company_id=$1 ORDER BY code', [co]);
    const jeBefore = (await q('SELECT count(*)::int n FROM journal_entries WHERE company_id=$1', [co]))[0].n;

    // ── 1) إنشاء الحسابات: تجميعي لكل نوع، وطبيعة الرصيد حسب النوع
    const A = await svc.createPartnerAccount(client, co, user, { name: 'شريك أ', kind: 'PARTNER', ownershipPercent: 60 });
    const A2 = await svc.createPartnerAccount(client, co, user, { name: 'شريك أ (قرض)', kind: 'PARTNER', classification: 'LOAN' });
    const M = await svc.createPartnerAccount(client, co, user, { name: 'مدير ب', kind: 'MANAGEMENT' });
    const F = await svc.createPartnerAccount(client, co, user, { name: 'بنك التمويل', kind: 'FINANCER' });
    const B = await svc.createPartnerAccount(client, co, user, { name: 'شريك ج', kind: 'PARTNER' });
    const gl = async (id: string) => (await q('SELECT code,account_type,system_key FROM gl_accounts WHERE id=$1', [id]))[0];
    assert.equal((await gl(A.glAccountId)).account_type, 'EQUITY');
    assert.equal((await gl(A.glAccountId)).system_key, 'GL_PARTNER_CURRENT');
    assert.equal((await gl(A2.glAccountId)).account_type, 'LIABILITY', 'تمويل الشريك كقرض ليس حقوق ملكية');
    assert.equal((await gl(M.glAccountId)).system_key, 'GL_MANAGEMENT_CURRENT');
    assert.equal(A2.glAccountId, F.glAccountId, 'القروض والتمويلات حساب تجميعي واحد');
    assert.notEqual(A.glAccountId, M.glAccountId, 'فصل جاري الشركاء عن جاري الإدارة');
    assert.deepEqual([A.code, M.code], ['PA0001', 'PA0003']);
    await assert.rejects(() => svc.createPartnerAccount(client, co, user, { name: ' شريك أ ', kind: 'PARTNER' }), /مسبقاً/);
    // الحسابات القائمة لم تتغير (إضافة فقط)
    const after = await q('SELECT code,name,account_type,system_key FROM gl_accounts WHERE company_id=$1 ORDER BY code', [co]);
    for (const b of before) assert.ok(after.some((a) => a.code === b.code && a.name === b.name && a.account_type === b.account_type && a.system_key === b.system_key), `حساب قائم تغيّر: ${b.code}`);

    // ── 2) رصيد افتتاحي (مسودة لا أثر لها ثم اعتماد)
    const open = await svc.createPartnerTxn(client, co, user, { txnType: 'OPENING', partnerId: A.id, direction: 'CREDIT', amount: 1000, currencyCode: 'TRY', txnDate: '2026-12-01', description: 'افتتاحي' });
    assert.equal(open.status, 'DRAFT');
    assert.deepEqual((await svc.getPartnerAccount(client, co, A.id))!.balances, {});
    await svc.approvePartnerTxn(client, co, user, open.id);
    assert.deepEqual((await svc.getPartnerAccount(client, co, A.id))!.balances, { TRY: 1000 });
    const mOpen = await svc.createPartnerTxn(client, co, user, { txnType: 'OPENING', partnerId: M.id, direction: 'DEBIT', amount: 200, currencyCode: 'TRY', txnDate: '2026-12-01' });
    await svc.approvePartnerTxn(client, co, user, mOpen.id);
    assert.deepEqual((await svc.getPartnerAccount(client, co, M.id))!.balances, { TRY: -200 }, 'مدين على الإدارة');
    await assert.rejects(() => svc.approvePartnerTxn(client, co, user, open.id), /ليست مسودة/);
    await assert.rejects(() => svc.updatePartnerTxn(client, co, user, open.id, { txnType: 'OPENING', partnerId: A.id, direction: 'CREDIT', amount: 1, currencyCode: 'TRY' }), /معتمدة/);

    // ── 3) سندات القبض/الصرف بطرف PARTNER (نفس مسار السندات القائم)
    const voucher = async (type: 'RECEIPT' | 'PAYMENT', partner: string, amount: number, ccy: string, cashbox: string, date: string) => {
      const vd = await insertDraftVoucher(client, {
        companyId: co, userId: user, voucherType: type, voucherDate: date, cashboxId: cashbox, partyType: 'PARTNER', partyId: partner, partyName: 'x', amount, currencyCode: ccy,
        exchangeRateToUsd: 1, amountUsd: 0, usdConverted: false, description: type === 'RECEIPT' ? 'إيداع شريك' : 'سحب شخصي', notes: null,
      } as never);
      await applyVoucherConfirmation(client, {
        companyId: co, voucherId: vd.id, voucherNo: vd.voucherNo, voucherDate: date, voucherType: type, amount, currencyCode: ccy, exchangeRateToUsd: 1, amountUsd: 0, usdConverted: false,
        cashboxId: cashbox, partyType: 'PARTNER', partyId: partner, partyName: 'x', description: type === 'RECEIPT' ? 'إيداع شريك' : 'سحب شخصي', userId: user,
      });
      await q("UPDATE vouchers SET status='CONFIRMED' WHERE id=$1", [vd.id]);
      return vd;
    };
    const dep = await voucher('RECEIPT', A.id, 500, 'TRY', box, '2026-12-02');
    await voucher('PAYMENT', A.id, 300, 'TRY', box, '2026-12-03');
    assert.deepEqual((await svc.getPartnerAccount(client, co, A.id))!.balances, { TRY: 1200 }, 'إيداع +500 وسحب −300');
    assert.equal(Number((await q('SELECT current_balance FROM cashboxes WHERE id=$1', [box]))[0].current_balance), 200, 'الصندوق تأثر بالسندين فقط');
    // سند دولار: عملة مستقلة
    await voucher('RECEIPT', A.id, 50, 'USD', boxUsd, '2026-12-04');
    assert.deepEqual((await svc.getPartnerAccount(client, co, A.id))!.balances, { TRY: 1200, USD: 50 });
    // لا أطراف مصنَّفة وسيطة: السند لم يمر على حسابات «غير مصنف»
    assert.equal((await q("SELECT count(*)::int n FROM journal_lines jl JOIN gl_accounts g ON g.id=jl.gl_account_id WHERE g.system_key IN ('GL_SUSPENSE_RECEIPT','GL_SUSPENSE_PAYMENT') AND jl.company_id=$1", [co]))[0].n, 0);

    // ── 4) حركات بلا خزينة
    const expAcc = await getGlAccountIdByKey(client, co, GL_KEYS.OPERATING_EXPENSE_GENERAL);
    const e1 = await svc.createPartnerTxn(client, co, user, { txnType: 'COMPANY_EXPENSE_BY_PARTNER', partnerId: A.id, counterGlAccountId: expAcc, amount: 100, currencyCode: 'TRY', txnDate: '2026-12-05', description: 'قرطاسية' });
    await svc.approvePartnerTxn(client, co, user, e1.id);
    assert.equal((await svc.getPartnerAccount(client, co, A.id))!.balances.TRY, 1300);
    await assert.rejects(() => svc.createPartnerTxn(client, co, user, { txnType: 'COMPANY_EXPENSE_BY_PARTNER', partnerId: A.id, amount: 5, currencyCode: 'TRY' }), /الحساب المقابل/);
    // تحويل مباشر بين حسابين بلا صندوق
    const cashBefore = Number((await q('SELECT current_balance FROM cashboxes WHERE id=$1', [box]))[0].current_balance);
    const tr = await svc.createPartnerTxn(client, co, user, { txnType: 'TRANSFER', partnerId: A.id, counterPartnerId: B.id, amount: 250, currencyCode: 'TRY', txnDate: '2026-12-06' });
    await svc.approvePartnerTxn(client, co, user, tr.id);
    assert.equal((await svc.getPartnerAccount(client, co, A.id))!.balances.TRY, 1050);
    assert.equal((await svc.getPartnerAccount(client, co, B.id))!.balances.TRY, 250);
    assert.equal(Number((await q('SELECT current_balance FROM cashboxes WHERE id=$1', [box]))[0].current_balance), cashBefore, 'التحويل لا يمس الصندوق');
    await assert.rejects(() => svc.createPartnerTxn(client, co, user, { txnType: 'TRANSFER', partnerId: A.id, counterPartnerId: A.id, amount: 1, currencyCode: 'TRY' }), /نفس الحساب/);
    // أرباح: تتطلب قراراً، ولشريك فقط
    await assert.rejects(() => svc.createPartnerTxn(client, co, user, { txnType: 'PROFIT_ALLOCATION', partnerId: A.id, amount: 400, currencyCode: 'TRY' }), /قرار/);
    await assert.rejects(() => svc.createPartnerTxn(client, co, user, { txnType: 'PROFIT_ALLOCATION', partnerId: F.id, amount: 400, currencyCode: 'TRY', decisionRef: 'D-1' }), /شريك فقط/);
    const pr = await svc.createPartnerTxn(client, co, user, { txnType: 'PROFIT_ALLOCATION', partnerId: A.id, amount: 400, currencyCode: 'TRY', decisionRef: 'محضر 5/2026', txnDate: '2026-12-07' });
    await svc.approvePartnerTxn(client, co, user, pr.id);
    assert.equal((await svc.getPartnerAccount(client, co, A.id))!.balances.TRY, 1450);
    const dist = (await q("SELECT sum(debit)::float d FROM journal_lines jl JOIN gl_accounts g ON g.id=jl.gl_account_id WHERE g.system_key='GL_PARTNER_DISTRIBUTIONS' AND jl.company_id=$1", [co]))[0].d;
    assert.equal(dist, 400, 'الأرباح مدينة على حساب التوزيعات لا على مصروف');
    // تسوية
    await assert.rejects(() => svc.createPartnerTxn(client, co, user, { txnType: 'ADJUSTMENT', partnerId: M.id, direction: 'CREDIT', counterGlAccountId: expAcc, amount: 10, currencyCode: 'TRY' }), /سبب التسوية/);
    const adj = await svc.createPartnerTxn(client, co, user, { txnType: 'ADJUSTMENT', partnerId: M.id, direction: 'CREDIT', counterGlAccountId: expAcc, amount: 200, currencyCode: 'TRY', description: 'تسوية مصاريف سفر', txnDate: '2026-12-08' });
    await svc.approvePartnerTxn(client, co, user, adj.id);
    assert.equal((await svc.getPartnerAccount(client, co, M.id))!.balances.TRY, 0, 'سُوِّي مدين الإدارة');

    // ── 5) قيود متوازنة لكل عملة، وبلا أي أثر على أرصدة العملاء/الموردين
    const unbalanced = await q(`SELECT je.id FROM journal_entries je JOIN journal_lines jl ON jl.entry_id=je.id WHERE je.company_id=$1 GROUP BY je.id, jl.currency_code HAVING round(sum(jl.debit),2) <> round(sum(jl.credit),2)`, [co]);
    assert.equal(unbalanced.length, 0);
    assert.equal((await getPartyBalances(client, co, 'SUPPLIER')).rows.length, 0, 'لا تظهر بذمم الموردين');
    assert.equal((await getPartyBalances(client, co, 'CUSTOMER')).rows.length, 0, 'ولا بذمم العملاء');

    // ── 6) الإلغاء يعكس القيد ويبقى أثره في الكشف
    await svc.cancelPartnerTxn(client, co, user, pr.id, 'قرار ملغى');
    assert.equal((await svc.getPartnerAccount(client, co, A.id))!.balances.TRY, 1050);
    await assert.rejects(() => svc.cancelPartnerTxn(client, co, user, pr.id, 'x2'), /ملغاة/);
    const draft = await svc.createPartnerTxn(client, co, user, { txnType: 'OPENING', partnerId: B.id, direction: 'CREDIT', amount: 9, currencyCode: 'TRY' });
    assert.equal((await svc.cancelPartnerTxn(client, co, user, draft.id, 'خطأ إدخال')).status, 'CANCELLED', 'إلغاء مسودة بلا قيد');
    // إلغاء سند بطرف شريك يعكس رصيده
    await reverseVoucherGl(client, { companyId: co, voucherId: dep.id, voucherNo: dep.voucherNo, userId: user });
    assert.equal((await svc.getPartnerAccount(client, co, A.id))!.balances.TRY, 550, 'عكس سند الإيداع (−500)');

    // ── 7) كشف الحساب: رصيد سابق + جارٍ + مرجع، ولكل عملة
    const st = await svc.getPartnerStatement(client, co, A.id, { from: '2026-12-03', currency: 'TRY' });
    assert.equal(st.opening.TRY, 1500, 'قبل 3/12: افتتاحي 1000 + إيداع 500');
    assert.ok(st.rows.every((r) => r.currency === 'TRY'));
    assert.equal(st.rows[0].debit, 300);
    assert.equal(st.rows[0].balance, 1200);
    assert.equal(st.totals.TRY.closing, 550);
    assert.ok(st.rows.some((r) => r.reference === pr.txnNo) && st.rows.some((r) => r.reference === tr.txnNo));
    const all = await svc.getPartnerStatement(client, co, A.id);
    assert.deepEqual(all.currencies, ['TRY', 'USD']);
    assert.equal(all.totals.USD.closing, 50);

    // ── 8) الإجماليات لكل عملة ولكل نوع/طبيعة
    const sum = await svc.getPartnersSummary(client, co);
    assert.equal(sum.byCurrency.TRY.toPartners, 800, 'A=550 + B=250');
    assert.equal(sum.byCurrency.TRY.byPartners, 0);
    assert.equal(sum.byCurrency.TRY.byClassification.EQUITY_CURRENT.toPartners, 800);
    assert.equal(sum.byCurrency.USD.toPartners, 50);
    assert.equal((await svc.getPartnersSummary(client, co, { kind: 'FINANCER' })).byCurrency.TRY, undefined);

    // ── 9) عزل الفروع + تقييد الحسابات
    assert.equal(await svc.getPartnerAccount(client, co2, A.id), null);
    await assert.rejects(() => svc.approvePartnerTxn(client, co2, user, tr.id), /غير موجودة/);
    assert.deepEqual(await svc.listPartnerAccounts(client, co2), []);
    await assert.rejects(() => svc.assertActivePartnerForVoucher(client, co2, A.id), /غير موجود/);
    await svc.updatePartnerAccount(client, co, user, B.id, { isActive: false });
    await assert.rejects(() => svc.assertActivePartnerForVoucher(client, co, B.id), /غير فعّال/);
    assert.equal((await svc.listPartnerAccounts(client, co, { kind: 'PARTNER' })).some((p) => p.id === B.id), false);
    assert.equal((await svc.listPartnerAccounts(client, co, { kind: 'PARTNER', active: 'all' })).some((p) => p.id === B.id), true);

    // ── 10) التدقيق + لا قيود قديمة تغيّرت
    assert.ok((await q("SELECT count(*)::int n FROM audit_logs WHERE company_id=$1 AND action LIKE 'PARTNER_%'", [co]))[0].n >= 10);
    assert.equal(jeBefore, 0);
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    await db.end();
  }
});
