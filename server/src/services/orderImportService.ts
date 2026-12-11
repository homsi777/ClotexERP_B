import type { PoolClient } from 'pg';
import type { JwtPayload } from '../middleware/auth.js';
import { generateCustomerOrderNo } from '../utils/documentNumbers.js';

export interface ImportRow {
  externalNo?: string; customer: string; date?: string; material: string; design?: string; colorName?: string; colorCode?: string; qty: number;
  stage?: string; deliveryDate?: string; readyDate?: string; followUp?: string; note?: string; cartela?: string;
}
export interface ImportRowResult { index: number; status: 'OK' | 'ERROR' | 'DUPLICATE'; errors: string[]; warnings: string[]; customerId?: string; groupKey: string }

// أسماء المراحل المقبولة في Excel → مرحلة النظام. أي نص آخر يُتجاهل مع تحذير (لا نخترع مرحلة)
const STAGE_MAP: Record<string, string> = {
  'بانتظار النسيج': 'AWAIT_WEAVING', 'قيد النسيج': 'WEAVING', 'بانتظار التجهيز': 'AWAIT_FINISHING', 'قيد التجهيز': 'FINISHING',
  'قيد الفحص': 'INSPECTION', 'الفحص': 'INSPECTION', 'جاهز بالمخزون': 'READY_IN_STOCK', 'جاهز': 'READY_IN_STOCK',
};
const norm = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
// يقبل dd/mm/yyyy (أو dd-mm-yyyy / dd.mm.yyyy) ويحوّله إلى ISO؛ ويترك yyyy-mm-dd كما هو
const toIsoDate = (s?: string) => {
  const t = (s ?? '').trim();
  const m = t.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : t;
};
const normDates = (rows: ImportRow[]): ImportRow[] => rows.map((r) => ({ ...r, date: toIsoDate(r.date), deliveryDate: toIsoDate(r.deliveryDate), readyDate: toIsoDate(r.readyDate), followUp: toIsoDate(r.followUp) }));
const isDate = (s?: string) => !s || (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)));

export async function previewOrderImport(db: PoolClient, companyId: string, rawRows: ImportRow[]) {
  const rows = normDates(rawRows);
  const customers = (await db.query('SELECT id,code,name FROM customers WHERE company_id=$1', [companyId])).rows;
  const byName = new Map<string, string[]>();
  for (const c of customers) for (const k of [norm(c.name), norm(c.code)]) if (k) byName.set(k, [...(byName.get(k) ?? []), c.id]);
  const existing = new Set((await db.query(`SELECT external_ref FROM customer_orders WHERE company_id=$1 AND external_ref IS NOT NULL`, [companyId])).rows.map((r) => r.external_ref));
  const codes = new Set((await db.query('SELECT internal_code FROM fabric_items WHERE company_id=$1', [companyId])).rows.map((r) => norm(r.internal_code)));
  const seen = new Set<string>();
  const results: ImportRowResult[] = rows.map((r, index) => {
    const errors: string[] = [], warnings: string[] = [];
    const ids = [...new Set(byName.get(norm(r.customer)) ?? [])];
    if (!r.customer?.trim()) errors.push('العميل مطلوب');
    else if (ids.length === 0) errors.push('العميل غير موجود (لا يُنشأ تلقائياً — أنشئه أو صحّح الاسم)');
    else if (ids.length > 1) errors.push('اسم العميل يطابق أكثر من عميل');
    if (!r.material?.trim() && !r.design?.trim()) errors.push('الخامة أو الدسان مطلوب');
    if (!r.colorName?.trim() && !r.colorCode?.trim()) errors.push('اللون أو كوده مطلوب');
    if (!Number.isFinite(r.qty) || r.qty <= 0) errors.push('الكمية غير صالحة');
    for (const [label, v] of [['تاريخ الطلبية', r.date], ['موعد التسليم', r.deliveryDate], ['موعد الجاهزية', r.readyDate]] as const) if (!isDate(v)) errors.push(`${label} غير صالح (YYYY-MM-DD)`);
    if (r.stage?.trim() && !STAGE_MAP[r.stage.trim()]) warnings.push(`المرحلة «${r.stage}» غير معروفة — تُتجاهل`);
    if (r.design?.trim() && !codes.has(norm(r.design))) warnings.push('كود الدسان غير معرّف بالنظام — يُحفظ كنص دون إنشاء خامة');
    const groupKey = r.externalNo?.trim() ? `X:${r.externalNo.trim()}` : `C:${norm(r.customer)}|${r.date ?? ''}`;
    let status: ImportRowResult['status'] = errors.length ? 'ERROR' : 'OK';
    if (r.externalNo?.trim() && existing.has(r.externalNo.trim())) { status = 'DUPLICATE'; warnings.push('رقم الطلبية الخارجي مستورد من قبل — يُتخطى'); }
    const rowKey = [groupKey, norm(r.design), norm(r.material), norm(r.colorCode), norm(r.colorName)].join('|');
    if (seen.has(rowKey)) { status = status === 'OK' ? 'ERROR' : status; errors.push('سطر مكرر في الملف (نفس الطلبية والخامة واللون)'); }
    seen.add(rowKey);
    return { index, status, errors, warnings, customerId: ids.length === 1 ? ids[0] : undefined, groupKey };
  });
  // طلبية فيها سطر خاطئ لا تُستورد جزئياً
  const badGroups = new Set(results.filter((x) => x.status === 'ERROR').map((x) => x.groupKey));
  const orders = new Map<string, number>();
  for (const x of results) if (x.status === 'OK' && !badGroups.has(x.groupKey)) orders.set(x.groupKey, (orders.get(x.groupKey) ?? 0) + 1);
  for (const x of results) if (x.status === 'OK' && badGroups.has(x.groupKey)) x.warnings.push('لن تُستورد الطلبية لوجود سطر خاطئ فيها');
  return { rows: results, summary: { rows: rows.length, ok: results.filter((x) => x.status === 'OK' && !badGroups.has(x.groupKey)).length, errors: results.filter((x) => x.status === 'ERROR').length, duplicates: results.filter((x) => x.status === 'DUPLICATE').length, ordersToCreate: orders.size } };
}

/** الاستيراد ينشئ طلبيات (مفتوحة للمتابعة) وبنودها وتتبعها فقط: لا حجز ولا فاتورة ولا قيد ولا حركة مخزون ولا عميل/خامة/لون جديد. */
export async function commitOrderImport(db: PoolClient, u: JwtPayload, rawRows: ImportRow[]) {
  const rows = normDates(rawRows);
  await db.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext('ORDER_IMPORT'))`, [u.companyId]);
  const pv = await previewOrderImport(db, u.companyId, rows);
  const bad = new Set(pv.rows.filter((x) => x.status === 'ERROR').map((x) => x.groupKey));
  const groups = new Map<string, number[]>();
  for (const x of pv.rows) if (x.status === 'OK' && !bad.has(x.groupKey)) groups.set(x.groupKey, [...(groups.get(x.groupKey) ?? []), x.index]);
  const created: Array<{ orderNo: string; id: string; lines: number }> = [];
  for (const [key, idxs] of groups) {
    const first = rows[idxs[0]];
    const customerId = pv.rows[idxs[0]].customerId!;
    const orderNo = await generateCustomerOrderNo(db, u.companyId);
    const o = (await db.query(
      `INSERT INTO customer_orders(company_id,order_no,order_date,customer_id,status,notes,expected_date,created_by_user_id,updated_by_user_id,external_ref,murash_state,murash_state_at)
       VALUES($1,$2,COALESCE($3::date,current_date),$4,'pending_supply',$5,$6::date,$7,$7,$8,'IN_FOLLOWUP',clock_timestamp()) RETURNING id`,
      [u.companyId, orderNo, first.date || null, customerId, `مستورد من Excel${first.externalNo ? ` (رقم خارجي ${first.externalNo})` : ''}`, first.deliveryDate || null, u.sub, key.startsWith('X:') ? key.slice(2) : null])).rows[0];
    let n = 0;
    for (const i of idxs) {
      const r = rows[i]; n += 1;
      const line = (await db.query(
        `INSERT INTO customer_order_lines(company_id,order_id,line_no,material_name,dsam_number,roll_no,color_code,color_name,length,unit_type,note,reference_barcode)
         VALUES($1,$2,$3,$4,$5,'',$6,$7,$8,'meter',$9,$10) RETURNING id`,
        [u.companyId, o.id, n, r.material?.trim() ?? '', r.design?.trim() ?? '', r.colorCode?.trim() ?? '', r.colorName?.trim() ?? '', r.qty, r.note?.trim() || null, r.cartela?.trim() || null])).rows[0];
      const follow = r.followUp?.trim() ? (await db.query(`SELECT id FROM users WHERE company_id=$1 AND (lower(username)=lower($2) OR lower(full_name)=lower($2)) LIMIT 2`, [u.companyId, r.followUp.trim()])).rows : [];
      await db.query(
        `INSERT INTO customer_order_line_tracking(line_id,company_id,order_id,stage,agreed_delivery_date,expected_ready_date,follow_up_user_id,updated_by_user_id)
         VALUES($1,$2,$3,$4,$5::date,$6::date,$7,$8)`,
        [line.id, u.companyId, o.id, STAGE_MAP[r.stage?.trim() ?? ''] ?? 'NONE', r.deliveryDate || null, r.readyDate || null, follow.length === 1 ? follow[0].id : null, u.sub]);
    }
    created.push({ orderNo, id: o.id, lines: n });
  }
  await db.query(`INSERT INTO audit_logs(company_id,user_id,action,entity_type,entity_id,details) VALUES($1,$2,'ORDER_IMPORT','customer_order',NULL,$3::jsonb)`,
    [u.companyId, u.sub, JSON.stringify({ rows: rows.length, created: created.length, skippedErrors: pv.summary.errors, duplicates: pv.summary.duplicates })]);
  return { created, summary: pv.summary };
}
