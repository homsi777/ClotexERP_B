import type { PoolClient } from 'pg';
import type { JwtPayload } from '../middleware/auth.js';

const fail = (message: string, code = 'VALIDATION'): never => { throw Object.assign(new Error(message), { code }); };

/** أتواب خام مطابقة (بالكود، وبالاسم فقط عند غياب الأكواد والاسم فريد) مع بيان ما إذا كانت مرتبطة ببند آخر. تطابق الكود وحده لا يخصّص البضاعة لعميل. */
export async function rawCandidates(db: PoolClient, u: JwtPayload, lineId: string) {
  const l = (await db.query('SELECT * FROM customer_order_lines WHERE company_id=$1 AND id=$2', [u.companyId, lineId])).rows[0];
  if (!l) return fail('البند غير موجود', 'NOT_FOUND');
  const code = (l.roll_no || l.dsam_number || '').trim();
  const rolls = (await db.query(
    `SELECT r.id,r.barcode,r.length_m::float,r.created_at,w.name AS warehouse_name,f.name AS material_name,f.internal_code,c.color_code,c.name_ar AS color_name,
            k.line_id AS linked_line_id,o.order_no AS linked_order_no,(k.line_id=$5) AS linked_here
       FROM fabric_rolls r JOIN fabric_items f ON f.company_id=r.company_id AND f.id=r.item_id JOIN warehouses w ON w.company_id=r.company_id AND w.id=r.warehouse_id
       LEFT JOIN fabric_colors c ON c.id=r.color_id AND c.company_id=r.company_id
       LEFT JOIN order_line_raw_links k ON k.roll_id=r.id AND k.company_id=r.company_id AND k.unlinked_at IS NULL
       LEFT JOIN customer_orders o ON o.id=k.order_id
      WHERE r.company_id=$1 AND r.status='AVAILABLE' AND r.length_m>0 AND w.fabric_stage='RAW'
        AND ((NULLIF($2,'') IS NOT NULL AND f.internal_code=$2) OR (NULLIF($2,'') IS NULL AND f.name=$3 AND (SELECT COUNT(*) FROM fabric_items fi WHERE fi.company_id=$1 AND fi.name=$3)=1))
        AND ($4='' OR c.color_code IS NULL OR c.color_code=$4 OR c.color_code='0')
      ORDER BY r.created_at DESC LIMIT 300`, [u.companyId, code, l.material_name, l.color_code ?? '', lineId])).rows;
  // بقية البنود المفتوحة بنفس الكود: ليختار المسؤول الطلبية الصحيحة
  const others = code ? (await db.query(
    `SELECT l.id AS line_id,o.order_no,c.name AS customer_name,l.color_name FROM customer_order_lines l JOIN customer_orders o ON o.id=l.order_id AND o.company_id=l.company_id JOIN customers c ON c.id=o.customer_id
      WHERE l.company_id=$1 AND (l.roll_no=$2 OR l.dsam_number=$2) AND o.status NOT IN ('draft','cancelled','completed') ORDER BY o.order_date`, [u.companyId, code])).rows : [];
  return { rolls, sameCodeLines: others };
}

export async function linkRaw(db: PoolClient, u: JwtPayload, lineId: string, rollIds: string[], note?: string) {
  if (!rollIds.length) fail('اختر توباً واحداً على الأقل');
  const l = (await db.query(`SELECT l.id,l.order_id,o.status FROM customer_order_lines l JOIN customer_orders o ON o.id=l.order_id AND o.company_id=l.company_id WHERE l.company_id=$1 AND l.id=$2`, [u.companyId, lineId])).rows[0];
  if (!l) return fail('البند غير موجود', 'NOT_FOUND');
  if (['draft', 'cancelled', 'completed'].includes(l.status)) fail('الطلبية ليست مفتوحة', 'CONFLICT');
  for (const rid of [...new Set(rollIds)].sort()) {
    const r = (await db.query(`SELECT r.id,r.status,w.fabric_stage FROM fabric_rolls r JOIN warehouses w ON w.id=r.warehouse_id AND w.company_id=r.company_id WHERE r.company_id=$1 AND r.id=$2 FOR SHARE OF r`, [u.companyId, rid])).rows[0];
    if (!r) fail('توب غير موجود', 'NOT_FOUND');
    if (r.fabric_stage !== 'RAW' || r.status !== 'AVAILABLE') fail('الربط للأتواب الخام المتاحة فقط', 'CONFLICT');
    try { await db.query(`INSERT INTO order_line_raw_links(company_id,order_id,line_id,roll_id,note,linked_by) VALUES($1,$2,$3,$4,$5,$6)`, [u.companyId, l.order_id, lineId, rid, note ?? null, u.sub]); }
    catch (e) { if ((e as { code?: string }).code === '23505') fail('أحد الأتواب مرتبط ببند آخر', 'CONFLICT'); throw e; }
  }
  await db.query(`INSERT INTO audit_logs(company_id,user_id,action,entity_type,entity_id,details) VALUES($1,$2,'RAW_LINKED','customer_order',$3,$4::jsonb)`, [u.companyId, u.sub, l.order_id, JSON.stringify({ lineId, rollIds })]);
}

export async function unlinkRaw(db: PoolClient, u: JwtPayload, lineId: string, rollId: string) {
  const r = await db.query(`UPDATE order_line_raw_links SET unlinked_at=clock_timestamp(),unlinked_by=$4 WHERE company_id=$1 AND line_id=$2 AND roll_id=$3 AND unlinked_at IS NULL RETURNING order_id`, [u.companyId, lineId, rollId, u.sub]);
  if (!r.rows.length) fail('الربط غير موجود', 'NOT_FOUND');
  await db.query(`INSERT INTO audit_logs(company_id,user_id,action,entity_type,entity_id,details) VALUES($1,$2,'RAW_UNLINKED','customer_order',$3,$4::jsonb)`, [u.companyId, u.sub, r.rows[0].order_id, JSON.stringify({ lineId, rollId })]);
}
