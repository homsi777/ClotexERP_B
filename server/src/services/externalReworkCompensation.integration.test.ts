import { assertNoQualityHold } from './externalJobQualityHold.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';

test('external rework (free/replacement/paid) linked to original job + supplier compensation approved by accountant', {
  skip: process.env.CLOTEX_MANUFACTURING_LOCAL_TESTS !== '1',
}, async () => {
  const url = new URL(process.env.CLOTEX_MANUFACTURING_TEST_DATABASE_URL ?? '');
  assert.equal(url.port, '55483');
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schema = 'rw_' + randomUUID().replaceAll('-', '');
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET LOCAL search_path TO ${schema},public`);
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.query(await readFile(new URL(f, dir), 'utf8'));
    const { createProcessingExternalJob } = await import('./externalJobService.js');
    const { receiveManufacturingBatch, priceManufacturingServices, completeManufacturingInventory } = await import('./externalManufacturingLifecycle.js');
    const { listBillingLines } = await import('./externalMfgService.js');
    const comp = await import('./externalCompensationService.js');
    const client = db as unknown as import('pg').PoolClient;
    const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;

    const co = randomUUID(), user = randomUUID(), sup = randomUUID(), prep = randomUUID(), whRaw = randomUUID(), whFin = randomUUID(), item = randomUUID();
    await q("INSERT INTO companies(id,code,name) VALUES ($1,'RW','a')", [co]);
    await q("INSERT INTO users(id,company_id,username,password_hash) VALUES ($1,$2,'u','x')", [user, co]);
    await q("INSERT INTO suppliers(id,company_id,code,name,is_processing_party) VALUES ($1,$2,'DYE','مصبغة',true)", [sup, co]);
    await q("INSERT INTO external_job_preparation_types(id,company_id,name) VALUES ($1,$2,'صباغة')", [prep, co]);
    await q("INSERT INTO warehouses(id,company_id,code,name,fabric_stage) VALUES ($1,$2,'RAW','خام','RAW'),($3,$2,'FIN','جاهز','FINISHED')", [whRaw, co, whFin]);
    await q("INSERT INTO fabric_items(id,company_id,internal_code,name) VALUES ($1,$2,'I1','POPLIN')", [item, co]);
    await q("INSERT INTO currencies(code,name,symbol,is_active) VALUES ('USD','USD','$',true) ON CONFLICT (code) DO NOTHING");
    const roll = async (bc: string, len: number) => (await q(
      "INSERT INTO fabric_rolls(company_id,barcode,item_id,warehouse_id,length_m,unit_cost,currency_code,status) VALUES ($1,$2,$3,$4,$5,2,'USD','AVAILABLE') RETURNING id", [co, bc, item, whRaw, len]))[0].id as string;
    const a1 = await roll('A1', 60), a2 = await roll('A2', 40), stranger = await roll('S1', 10);

    // الإرسالية الأصلية + استلامها كاملاً إلى مستودع الجاهز
    const j1 = await createProcessingExternalJob(client, co, user, { supplierId: sup, fabricStage: 'RAW', preparationTypeId: prep, sourceWarehouseId: whRaw, rollIds: [a1, a2] });
    const rcv = async (jobId: string, lens: number[], paper: string) => receiveManufacturingBatch(client, co, user, jobId, {
      requestId: randomUUID(), dyePaperNo: paper, destinationWarehouseId: whFin, attachments: [], lines: lens.map((lengthM) => ({ lengthM })),
      completedServiceIds: (await q('SELECT id FROM external_job_services WHERE job_id=$1', [jobId])).map((x) => x.id),
    });
    await rcv(j1.id, [58, 39], 'P1');
    const results = await q('SELECT result_roll_id AS id, length_m::float AS l FROM external_job_return_lines WHERE job_id=$1 ORDER BY length_m DESC', [j1.id]);
    const [r1, r2] = results.map((x) => x.id as string);
    assert.equal((await q('SELECT status FROM fabric_rolls WHERE id=$1', [r1]))[0].status, 'AVAILABLE');
    const costR1 = (await q('SELECT unit_cost::float c FROM fabric_rolls WHERE id=$1', [r1]))[0].c;

    // شروط إعادة الإرسال: النوع يتطلب إرسالية أصلية وسبباً، والأتواب يجب أن تكون راجعة من الأصل
    const base = { supplierId: sup, fabricStage: 'FINISHED', preparationTypeId: prep, sourceWarehouseId: whFin };
    await db.query('SAVEPOINT s1');
    await assert.rejects(createProcessingExternalJob(client, co, user, { ...base, rollIds: [r1], reworkKind: 'FREE_REDO', reworkReason: 'خطأ صباغة' }), /الإرسالية الأصلية/);
    await db.query('ROLLBACK TO SAVEPOINT s1');
    await db.query('SAVEPOINT s2');
    await assert.rejects(createProcessingExternalJob(client, co, user, { ...base, rollIds: [r1], previousJobId: j1.id, reworkKind: 'FREE_REDO' }), /سبب/);
    await db.query('ROLLBACK TO SAVEPOINT s2');
    // توب غريب في مستودع الجاهز (ليس راجعاً من الأصل)
    await q('UPDATE fabric_rolls SET warehouse_id=$2 WHERE id=$1', [stranger, whFin]);
    await db.query('SAVEPOINT s3');
    await assert.rejects(createProcessingExternalJob(client, co, user, { ...base, rollIds: [stranger], previousJobId: j1.id, reworkKind: 'FREE_REDO', reworkReason: 'x y z' }), /راجعة من الإرسالية الأصلية/);
    await db.query('ROLLBACK TO SAVEPOINT s3');

    // إعادة تحضير مجانية لتوب محدد فقط (جزئية)
    const j2 = await createProcessingExternalJob(client, co, user, { ...base, rollIds: [r1], previousJobId: j1.id, reworkKind: 'FREE_REDO', reworkReason: 'خطأ في صباغة اللون' });
    const j2row = (await q('SELECT previous_job_id, rework_kind, rework_reason FROM external_jobs WHERE id=$1', [j2.id]))[0];
    assert.deepEqual([j2row.previous_job_id, j2row.rework_kind], [j1.id, 'FREE_REDO']);
    assert.equal((await q('SELECT count(*)::int n FROM external_job_lines WHERE job_id=$1', [j2.id]))[0].n, 1, 'توب واحد فقط أُعيد إرساله');
    assert.equal((await q('SELECT status FROM fabric_rolls WHERE id=$1', [r2]))[0].status, 'AVAILABLE', 'التوب الآخر لم يُمس');
    assert.ok((await q("SELECT 1 FROM inventory_movements WHERE roll_id=$1 AND reference_id=$2", [r1, j2.id])).length > 0, 'حركة الإرسال مسجّلة');
    assert.equal((await q('SELECT sent_unit_cost::float c FROM external_job_lines WHERE job_id=$1', [j2.id]))[0].c, costR1, 'تكلفة التوب محفوظة في سطر الإرسال');
    await rcv(j2.id, [57], 'P2');
    await completeManufacturingInventory(client, co, user, j1.id);
    await completeManufacturingInventory(client, co, user, j2.id);
    const free = (await listBillingLines(client, co, { jobId: j2.id })) as Array<Record<string, unknown>>;
    assert.ok(free.length > 0 && free.every((l) => l.status === 'EXCLUDED' && /بلا مصنعية جديدة/.test(String(l.exclude_note))), 'الإعادة المجانية لا تُفوتر');
    await db.query('SAVEPOINT s4');
    await assert.rejects(priceManufacturingServices(client, co, user, j2.id, { lines: [{ serviceId: randomUUID(), unitPrice: 1, currencyCode: 'USD', basis: 'METER', approvedQuantity: 1 }] }), /إعادة إرسال مجانية/);
    await db.query('ROLLBACK TO SAVEPOINT s4');
    // الأصل يبقى قابلاً للفوترة
    const orig = (await listBillingLines(client, co, { jobId: j1.id })) as Array<Record<string, unknown>>;
    assert.ok(orig.length > 0 && orig.every((l) => l.status === 'PENDING'), 'الإرسالية الأصلية لا تتأثر');

    // إعادة بمصنعية مدفوعة بطلب منا (تُفوتر عادةً، دون أي تسعير تلقائي)
    const r2b = r2;
    const j3 = await createProcessingExternalJob(client, co, user, { ...base, rollIds: [r2b], previousJobId: j1.id, reworkKind: 'PAID_REDO', reworkReason: 'طلب عميل: درجة أغمق' });
    await rcv(j3.id, [38], 'P3');
    await completeManufacturingInventory(client, co, user, j3.id);
    const paid = (await listBillingLines(client, co, { jobId: j3.id })) as Array<Record<string, unknown>>;
    assert.ok(paid.length > 0 && paid.every((l) => l.status === 'PENDING' && l.unit_price == null), 'مدفوعة: بند معلّق بلا سعر تلقائي');

    // تبديل بسبب عيب المصبغة: يُعامل كالمجانية
    const rr = (await q('SELECT result_roll_id AS id FROM external_job_return_lines WHERE job_id=$1', [j2.id]))[0].id as string;
    const j4 = await createProcessingExternalJob(client, co, user, { ...base, rollIds: [rr], previousJobId: j2.id, reworkKind: 'REPLACEMENT', reworkReason: 'عيب نسيج من المصبغة' });
    await rcv(j4.id, [55], 'P4');
    await completeManufacturingInventory(client, co, user, j4.id);
    assert.ok(((await listBillingLines(client, co, { jobId: j4.id })) as Array<Record<string, unknown>>).every((l) => l.status === 'EXCLUDED'));

    // ───── التعويض: يدوي، يُعتمد قبل أي قيد، ويخصم من ذمة المصبغة ─────
    const sug = await comp.suggestCompensation(client, co, j1.id, [a2]);
    assert.deepEqual(sug.byCurrency, [{ currency: 'USD', amount: 80 }], 'اقتراح بقيمة التكلفة 40م × 2');
    const snap = JSON.stringify(await q('SELECT id,status,unit_cost,length_m FROM fabric_rolls ORDER BY id'));
    await db.query('SAVEPOINT s5');
    await assert.rejects(comp.proposeCompensation(client, co, user, { jobId: j1.id, rollIds: [randomUUID()], basis: 'AGREED', coverage: 'PARTIAL', amount: 10, currencyCode: 'USD', reason: 'تلف' }), /ليس ضمن/);
    await db.query('ROLLBACK TO SAVEPOINT s5');
    const c1 = await comp.proposeCompensation(client, co, user, { jobId: j1.id, rollIds: [a2], basis: 'AGREED', coverage: 'PARTIAL', amount: 50, currencyCode: 'USD', reason: 'اتفاق على تعويض جزئي عن توب تالف' });
    assert.equal((await q("SELECT count(*)::int n FROM journal_entries WHERE source_type='EXTERNAL_COMPENSATION'"))[0].n, 0, 'لا قيد قبل الاعتماد');
    assert.equal((await comp.listCompensations(client, co, { supplierId: sup }))[0].status, 'PROPOSED');
    await comp.approveCompensation(client, co, user, c1.id, 'معتمد');
    const je = await q(`SELECT l.debit::float d, l.credit::float c, l.party_type, l.party_id FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.source_type='EXTERNAL_COMPENSATION' AND e.source_id=$1 ORDER BY l.debit DESC`, [c1.id]);
    assert.deepEqual([je[0].d, je[0].party_type, je[0].party_id, je[1].c], [50, 'SUPPLIER', sup, 50], 'مدين ذمة المورد / دائن حساب التعويضات');
    await db.query('SAVEPOINT s6');
    await assert.rejects(comp.approveCompensation(client, co, user, c1.id), /بانتظار الاعتماد/);
    await db.query('ROLLBACK TO SAVEPOINT s6');
    assert.equal(JSON.stringify(await q('SELECT id,status,unit_cost,length_m FROM fabric_rolls ORDER BY id')), snap, 'التعويض لا يمسّ حالة الأتواب أو تكلفتها');
    // الإلغاء بعد الاعتماد يعكس القيد
    await comp.cancelCompensation(client, co, user, c1.id, 'تم الاتفاق على إلغائه');
    assert.equal((await q("SELECT count(*)::int n FROM journal_entries WHERE source_type='EXTERNAL_COMPENSATION_REVERSAL'"))[0].n, 1);
    // رفض مقترح
    const c2 = await comp.proposeCompensation(client, co, user, { jobId: j1.id, rollIds: [a1, a2], basis: 'COST', coverage: 'FULL', amount: 200, currencyCode: 'USD', reason: 'تلف كامل' });
    await comp.rejectCompensation(client, co, user, c2.id, 'لم يُتفق');
    assert.deepEqual((await comp.listCompensations(client, co, { supplierId: sup })).map((x) => x.status).sort(), ['CANCELLED', 'REJECTED']);

    // ───── 1) التبديل/الإعادة: القديم لا يبقى متاحاً مع البديل ولا تتكرر القيمة ─────
    assert.notEqual((await q('SELECT status FROM fabric_rolls WHERE id=$1', [r1]))[0].status, 'AVAILABLE', 'التوب القديم ليس متاحاً (لدى المصنّع حتى الإغلاق ثم INACTIVE) بعد استلام البديل');
    const n2 = (await q('SELECT result_roll_id AS id FROM external_job_return_lines WHERE job_id=$1', [j2.id]))[0].id as string;
    const n2row = (await q('SELECT status, unit_cost::float c FROM fabric_rolls WHERE id=$1', [n2]))[0];
    assert.equal(n2row.c, costR1, 'البديل بنفس التكلفة (لا تكلفة مكررة)');
    const live = await q("SELECT id FROM fabric_rolls WHERE id = ANY($1::uuid[]) AND status='AVAILABLE'", [[r1, n2]]);
    assert.equal(live.length, 0, 'القديم والبديل لا يُتاحان معاً (البديل نفسه مُرسَل في j4 المفتوحة)');
    // ───── 3) لا إرسالان مفتوحان لنفس التوب ─────
    await db.query('SAVEPOINT dup');
    await assert.rejects(createProcessingExternalJob(client, co, user, { ...base, rollIds: [n2] }));
    await db.query('ROLLBACK TO SAVEPOINT dup');
    // ───── 2) مصير التوب عند اعتماد التعويض مستقل عن القيد ─────
    const cs = [await roll('C1', 10), await roll('C2', 10), await roll('C3', 10), await roll('C4', 10)];
    const j6 = await createProcessingExternalJob(client, co, user, { supplierId: sup, fabricStage: 'RAW', preparationTypeId: prep, sourceWarehouseId: whRaw, rollIds: cs });
    await rcv(j6.id, [10, 10, 10, 10], 'P6');
    const res = (await q('SELECT result_roll_id AS id FROM external_job_return_lines WHERE job_id=$1 ORDER BY id', [j6.id])).map((x) => x.id as string);
    assert.equal(res.length, 4);
    const c3 = await comp.proposeCompensation(client, co, user, { jobId: j6.id, rollIds: res, basis: 'AGREED', coverage: 'PARTIAL', amount: 30, currencyCode: 'USD', reason: 'عيب صباغة في أربعة أتواب' });
    await db.query('SAVEPOINT bad');
    await assert.rejects(comp.approveCompensation(client, co, user, c3.id, 'x', { [randomUUID()]: 'SCRAP' }), /غير ضمن/);
    await db.query('ROLLBACK TO SAVEPOINT bad');
    await comp.approveCompensation(client, co, user, c3.id, 'ok', { [res[0]]: 'QUALITY_HOLD', [res[1]]: 'REWORK', [res[2]]: 'SCRAP' });
    const st = async (id: string) => (await q('SELECT status, inspection_hold_ref h FROM fabric_rolls WHERE id=$1', [id]))[0];
    assert.deepEqual([(await st(res[0])).status, (await st(res[0])).h], ['AVAILABLE', (await q('SELECT comp_no FROM external_job_compensations WHERE id=$1', [c3.id]))[0].comp_no], 'محجوز للفحص');
    await db.query('SAVEPOINT hold');
    await assert.rejects(assertNoQualityHold(client, co, res[0]), /محجوزة للفحص/);
    await db.query('ROLLBACK TO SAVEPOINT hold');
    assert.equal((await st(res[1])).status, 'AVAILABLE', 'إعادة تصنيع: يبقى متاحاً للإرسال');
    assert.equal((await st(res[2])).status, 'INACTIVE', 'إتلاف: خرج من المتاح');
    assert.ok((await q("SELECT 1 FROM inventory_movements WHERE roll_id=$1 AND movement_type='DAMAGE' AND reference_no IS NOT NULL", [res[2]])).length > 0, 'حركة إتلاف مسجّلة');
    assert.deepEqual([(await st(res[3])).status, (await st(res[3])).h], ['AVAILABLE', null], 'إبقاء: دون تغيير');
    const dmap = Object.fromEntries((await comp.listCompensationRolls(client, co, c3.id)).map((x) => [x.id, x.disposition]));
    assert.deepEqual([dmap[res[0]], dmap[res[1]], dmap[res[2]], dmap[res[3]]], ['QUALITY_HOLD', 'REWORK', 'SCRAP', 'KEEP'], 'المصائر محفوظة');
    assert.equal((await q("SELECT sum(l.debit)::float d FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.source_type='EXTERNAL_COMPENSATION' AND e.source_id=$1", [c3.id]))[0].d, 30, 'القيد بالمبلغ المتفق عليه لا بقيمة الإتلاف');
    assert.equal(await comp.releaseCompensationHold(client, co, user, c3.id, 'فُحص وسليم'), 1);
    await assertNoQualityHold(client, co, res[0]);
    await db.query('ROLLBACK');
  } finally { await db.query('ROLLBACK').catch(() => undefined); await db.end(); }
});
