import type { PoolClient } from 'pg';

export type FabricStage = 'RAW' | 'FINISHED';
type Db = Pick<PoolClient, 'query'>;

export const parseFabricStage = (v: unknown): FabricStage | null => (v === 'RAW' || v === 'FINISHED' ? v : null);

export class StageMismatchError extends Error {
  code = 'STAGE_MISMATCH';
  constructor(public requested: FabricStage, public warehouseStage: FabricStage, public warehouseName: string) {
    super(`نوع القماش المختار (${requested === 'RAW' ? 'خام' : 'جاهز'}) يختلف عن نوع المستودع «${warehouseName}» (${warehouseStage === 'RAW' ? 'خام' : 'جاهز'}) — أكّد التغيير صراحةً لإتمام العملية`);
  }
}

/**
 * نوع القماش لعملية إدخال: تلقائياً من نوع المستودع، أو يدوياً بالاختيار.
 * عند اختلاف المختار عن نوع المستودع يُرمى StageMismatchError (409) ما لم يُؤكَّد صراحةً (confirmMismatch).
 * الصلاحية (من يحق له التأكيد) تُفرض عند مدخل الطلب (المسار) لا هنا.
 * مستودع غير مصنّف ولا اختيار ⇒ null (السلوك القديم: خامة بلا نوع).
 */
export async function resolveEntryStage(
  db: Db,
  companyId: string,
  o: { warehouseId?: string | null; requested?: unknown; confirmMismatch?: boolean },
): Promise<{ stage: FabricStage | null; warehouseStage: FabricStage | null; mismatch: boolean }> {
  const requested = parseFabricStage(o.requested);
  let warehouseStage: FabricStage | null = null;
  let warehouseName = '';
  if (o.warehouseId) {
    const r = await db.query<{ fabric_stage: string | null; name: string }>('SELECT fabric_stage, name FROM warehouses WHERE id=$1 AND company_id=$2', [o.warehouseId, companyId]);
    warehouseStage = parseFabricStage(r.rows[0]?.fabric_stage);
    warehouseName = r.rows[0]?.name ?? '';
  }
  const mismatch = !!(requested && warehouseStage && requested !== warehouseStage);
  if (mismatch && !o.confirmMismatch) throw new StageMismatchError(requested!, warehouseStage!, warehouseName);
  return { stage: requested ?? warehouseStage, warehouseStage, mismatch };
}
