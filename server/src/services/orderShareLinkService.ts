import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { JwtPayload } from '../middleware/auth.js';
import { listOrderLineTracking } from './customerOrderTrackingService.js';

const fail = (message: string, code = 'VALIDATION'): never => { throw Object.assign(new Error(message), { code }); };
const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const MAX_DAYS = 30;

/** ينشئ رابط مشاركة لحالة طلبية. الرمز يُعاد مرة واحدة فقط ولا يُخزَّن. */
export async function createShareLink(db: PoolClient, u: JwtPayload, orderId: string, days = 14) {
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) fail(`مدة الرابط من 1 إلى ${MAX_DAYS} يوماً`);
  const o = (await db.query('SELECT id,status FROM customer_orders WHERE company_id=$1 AND id=$2', [u.companyId, orderId])).rows[0];
  if (!o) return fail('الطلبية غير موجودة', 'NOT_FOUND');
  if (o.status === 'draft') fail('لا يُشارك مسودة طلبية', 'CONFLICT');
  const token = randomBytes(32).toString('base64url');
  const r = await db.query(`INSERT INTO order_share_links(company_id,order_id,token_hash,created_by_user_id,expires_at) VALUES($1,$2,$3,$4,now()+($5||' days')::interval) RETURNING id,expires_at`,
    [u.companyId, orderId, hash(token), u.sub, String(days)]);
  await db.query(`INSERT INTO audit_logs(company_id,user_id,action,entity_type,entity_id,details) VALUES($1,$2,'ORDER_SHARE_LINK_CREATED','customer_order',$3,$4::jsonb)`, [u.companyId, u.sub, orderId, JSON.stringify({ days })]);
  return { id: r.rows[0].id as string, token, expiresAt: r.rows[0].expires_at as string };
}

export async function listShareLinks(db: PoolClient, u: JwtPayload, orderId: string) {
  return (await db.query(`SELECT id,created_at AS "createdAt",expires_at AS "expiresAt",revoked_at IS NOT NULL AS revoked,(expires_at<now()) AS expired,view_count AS "viewCount",last_viewed_at AS "lastViewedAt"
      FROM order_share_links WHERE company_id=$1 AND order_id=$2 ORDER BY created_at DESC LIMIT 50`, [u.companyId, orderId])).rows;
}

export async function revokeShareLink(db: PoolClient, u: JwtPayload, id: string) {
  const r = await db.query(`UPDATE order_share_links SET revoked_at=now(),revoked_by_user_id=$3 WHERE company_id=$1 AND id=$2 AND revoked_at IS NULL RETURNING order_id`, [u.companyId, id, u.sub]);
  if (!r.rows.length) return fail('الرابط غير موجود أو أُلغي مسبقاً', 'NOT_FOUND');
  await db.query(`INSERT INTO audit_logs(company_id,user_id,action,entity_type,entity_id,details) VALUES($1,$2,'ORDER_SHARE_LINK_REVOKED','customer_order',$3,'{}'::jsonb)`, [u.companyId, u.sub, r.rows[0].order_id]);
}

/** القراءة العامة: بلا اسم عميل ولا أسعار ولا ملاحظات داخلية. null = رابط غير صالح/منتهٍ/ملغى. */
export async function publicOrderStatus(db: PoolClient, token: string) {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const l = (await db.query(`UPDATE order_share_links SET view_count=view_count+1,last_viewed_at=now() WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now() RETURNING company_id,order_id,expires_at`, [hash(token)])).rows[0];
  if (!l) return null;
  const sys = { sub: '00000000-0000-0000-0000-000000000000', companyId: l.company_id, username: 'public-share', role: 'viewer', permissions: [], isPlatformAdmin: false } as JwtPayload;
  const t = await listOrderLineTracking(db, sys, { orderId: l.order_id, includeClosed: true, limit: 200 });
  if (!t.rows.length) return null;
  const first = t.rows[0] as Record<string, unknown>;
  return {
    orderNo: first.orderNo, orderDate: first.orderDate, expiresAt: l.expires_at,
    lines: t.rows.map((r: Record<string, unknown>) => ({
      materialName: r.materialName, designCode: r.designCode, colorName: r.colorName, colorCode: r.colorCode, unit: r.unit,
      ordered: r.ordered, delivered: r.delivered, remainingDelivery: r.remainingDelivery, stage: r.stage,
      agreedDeliveryDate: r.agreedDeliveryDate, expectedReadyDate: r.expectedReadyDate,
    })),
  };
}
