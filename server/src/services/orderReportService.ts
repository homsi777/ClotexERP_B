import type { PoolClient } from 'pg';
import type { JwtPayload } from '../middleware/auth.js';
import { listOrderLineTracking } from './customerOrderTrackingService.js';

/** ملخص إداري للطلبيات والعينات. الكميات بوحدتها (متر/كغ منفصلتان)، ولا إجماليات مالية أو جمع عملات. */
export async function orderReportSummary(db: PoolClient, u: JwtPayload) {
  const sys = { ...u, role: 'admin' } as JwtPayload;
  const rows = (await listOrderLineTracking(db, sys, { limit: 1000 })).rows as Array<Record<string, any>>;
  const unitTotals = (pick: (r: Record<string, any>) => number, filter: (r: Record<string, any>) => boolean = () => true) => {
    const t = { meter: 0, kg: 0 };
    for (const r of rows) if (filter(r)) t[r.unit as 'meter' | 'kg'] += pick(r);
    return { meter: Math.round(t.meter * 100) / 100, kg: Math.round(t.kg * 100) / 100 };
  };
  const byStage: Record<string, number> = {}, byFollow: Record<string, number> = {}, byCustomer: Record<string, number> = {};
  for (const r of rows) {
    byStage[r.stage] = (byStage[r.stage] ?? 0) + 1;
    byFollow[r.followUpName ?? 'غير محدد'] = (byFollow[r.followUpName ?? 'غير محدد'] ?? 0) + 1;
    byCustomer[r.customerName] = (byCustomer[r.customerName] ?? 0) + 1;
  }
  const top = (m: Record<string, number>) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, lines]) => ({ name, lines }));
  const orders = (await db.query(`SELECT status, COUNT(*)::int n FROM customer_orders WHERE company_id=$1 GROUP BY status`, [u.companyId])).rows;
  const samples = (await db.query(`SELECT status, COUNT(*)::int n FROM sample_requests WHERE company_id=$1 GROUP BY status`, [u.companyId])).rows;
  const sm = Object.fromEntries(samples.map((s) => [s.status, s.n])) as Record<string, number>;
  const decided = (sm.APPROVED ?? 0) + (sm.CONVERTED ?? 0) + (sm.REJECTED ?? 0);
  const rejectReasons = (await db.query(`SELECT reject_reason AS reason, COUNT(*)::int n FROM sample_requests WHERE company_id=$1 AND status='REJECTED' AND reject_reason IS NOT NULL GROUP BY 1 ORDER BY n DESC LIMIT 10`, [u.companyId])).rows;
  const versions = (await db.query(`SELECT COALESCE(AVG(cnt),0)::float avg, COALESCE(MAX(cnt),0)::int max FROM (SELECT COUNT(*) cnt FROM sample_versions WHERE company_id=$1 GROUP BY sample_id) x`, [u.companyId])).rows[0];
  return {
    lines: rows.length,
    orderStatuses: Object.fromEntries(orders.map((o) => [o.status, o.n])),
    quantities: { ordered: unitTotals((r) => r.ordered), reserved: unitTotals((r) => r.reserved), delivered: unitTotals((r) => r.delivered), remainingDelivery: unitTotals((r) => r.remainingDelivery),
      toManufacture: unitTotals((r) => r.manufactureQty), remainingSupply: unitTotals((r) => r.remainingSupply) },
    counts: { overdue: rows.filter((r) => r.overdue).length, atRisk: rows.filter((r) => r.atRisk).length, needsManufacture: rows.filter((r) => r.manufactureQty > 0.0005).length,
      outOfTolerance: rows.filter((r) => r.outOfTolerance).length, awaitingSample: rows.filter((r) => r.awaitingSample).length, partlyReady: rows.filter((r) => r.reserved > 0.0005 && r.remainingSupply > 0.0005).length },
    byStage, topFollowUp: top(byFollow), topCustomers: top(byCustomer),
    samples: { byStatus: sm, approvalRatePct: decided ? Math.round((((sm.APPROVED ?? 0) + (sm.CONVERTED ?? 0)) / decided) * 100) : null,
      convertedRatePct: (sm.APPROVED ?? 0) + (sm.CONVERTED ?? 0) ? Math.round(((sm.CONVERTED ?? 0) / ((sm.APPROVED ?? 0) + (sm.CONVERTED ?? 0))) * 100) : null,
      avgVersions: Math.round(versions.avg * 100) / 100, maxVersions: versions.max, rejectReasons },
    note: 'القيمة المتوقعة للطلبيات منفصلة عن المبيعات الفعلية (الفواتير المعتمدة). لا إجماليات مالية هنا ولا جمع عملات أو وحدات.',
  };
}
