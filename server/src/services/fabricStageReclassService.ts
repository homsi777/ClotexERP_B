/**
 * معاينة (قراءة فقط) لإعادة تصنيف أتواب مستودع خام كـ«خام» دفعة واحدة.
 * لا تغيّر أي بيانات: لا باركود ولا كميات ولا تكلفة ولا مستودع ولا حالة. التنفيذ الفعلي غير متاح عمداً
 * قبل اعتماد المعاينة من المالك (يُبنى لاحقاً فوق applyRelink المسجَّل والقابل للتراجع).
 */
type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

export type ReclassPlan = 'ALREADY_RAW' | 'SET_ITEM_STAGE' | 'MOVE_TO_EXISTING_RAW_TWIN' | 'MOVE_TO_NEW_RAW_TWIN';

export async function previewRawWarehouseReclass(db: Db, companyId: string, warehouseId: string) {
  const wh = (await db.query(`SELECT id, name, fabric_stage FROM warehouses WHERE id=$1 AND company_id=$2`, [warehouseId, companyId])).rows[0];
  if (!wh) throw Object.assign(new Error('المستودع غير موجود ضمن هذه الشركة'), { code: 'NOT_FOUND' });
  if (wh.fabric_stage !== 'RAW') throw Object.assign(new Error('المعاينة متاحة لمستودعات مرحلتها «خام» فقط'), { code: 'VALIDATION' });

  const rows = (await db.query(
    `SELECT i.id AS item_id, i.name, i.internal_code, i.supplier_code, i.fabric_stage,
            count(*) FILTER (WHERE r.warehouse_id=$2)::int AS rolls_here,
            COALESCE(sum(CASE WHEN r.warehouse_id=$2 AND r.entry_basis<>'WEIGHT' THEN r.length_m END),0)::float AS meters_here,
            COALESCE(sum(CASE WHEN r.warehouse_id=$2 AND r.entry_basis='WEIGHT' THEN r.length_m END),0)::float AS kg_here,
            count(*) FILTER (WHERE r.warehouse_id<>$2 AND w.fabric_stage IS DISTINCT FROM 'RAW')::int AS rolls_in_other_stage
       FROM fabric_items i
       JOIN fabric_rolls r ON r.item_id=i.id AND r.company_id=i.company_id AND r.status<>'INACTIVE'
       LEFT JOIN warehouses w ON w.id=r.warehouse_id
      WHERE i.company_id=$1
      GROUP BY i.id
     HAVING count(*) FILTER (WHERE r.warehouse_id=$2) > 0
      ORDER BY i.name`, [companyId, warehouseId])).rows;

  const items = [] as any[];
  for (const x of rows) {
    let plan: ReclassPlan; let twinId: string | null = null;
    if (x.fabric_stage === 'RAW' && x.rolls_in_other_stage === 0) plan = 'ALREADY_RAW';
    else if (x.fabric_stage !== 'FINISHED' && x.rolls_in_other_stage === 0) plan = 'SET_ITEM_STAGE';
    else {
      // الخامة تخدم الجاهز أيضاً: لا نغيّر مرحلتها؛ تُنقل أتواب هذا المستودع إلى خامة «خام» مقابلة
      const twin = (await db.query(
        `SELECT id FROM fabric_items WHERE company_id=$1 AND id<>$2 AND fabric_stage='RAW' AND is_active
            AND lower(btrim(name))=lower(btrim($3)) AND lower(btrim(coalesce(supplier_code,'')))=lower(btrim($4)) LIMIT 1`,
        [companyId, x.item_id, x.name, x.supplier_code ?? ''])).rows[0];
      twinId = twin?.id ?? null;
      plan = twin ? 'MOVE_TO_EXISTING_RAW_TWIN' : 'MOVE_TO_NEW_RAW_TWIN';
    }
    items.push({
      itemId: x.item_id, name: x.name, code: x.supplier_code || '', currentStage: x.fabric_stage,
      rollsHere: x.rolls_here, metersHere: x.meters_here, kgHere: x.kg_here, rollsInOtherStage: x.rolls_in_other_stage, plan, twinItemId: twinId,
    });
  }
  const sum = (f: (i: any) => number, plans?: ReclassPlan[]) => items.filter((i) => !plans || plans.includes(i.plan)).reduce((s, i) => s + f(i), 0);
  return {
    warehouse: { id: wh.id, name: wh.name }, applyEnabled: false,
    guarantees: ['لا تتغير الباركودات', 'لا تتغير الكميات (متر/كيلو)', 'لا تتغير التكاليف', 'لا يتغير المستودع أو الحالة', 'تُسجَّل العملية وتقبل التراجع عند التنفيذ بعد الاعتماد'],
    totals: { items: items.length, rolls: sum((i) => i.rollsHere), meters: sum((i) => i.metersHere), kg: sum((i) => i.kgHere) },
    byPlan: (['ALREADY_RAW', 'SET_ITEM_STAGE', 'MOVE_TO_EXISTING_RAW_TWIN', 'MOVE_TO_NEW_RAW_TWIN'] as ReclassPlan[]).map((p) => ({
      plan: p, items: items.filter((i) => i.plan === p).length,
      rolls: sum((i) => i.rollsHere, [p]), meters: sum((i) => i.metersHere, [p]), kg: sum((i) => i.kgHere, [p]),
    })),
    items,
  };
}
