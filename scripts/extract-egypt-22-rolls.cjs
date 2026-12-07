// يستخرج تفاصيل الأتواب التي بلا صف مصدر استيراد من نسخة الإنتاج الاحتياطية المستعادة محلياً (قراءة فقط).
const pg = require('pg'), XLSX = require('xlsx'), path = require('path'), os = require('os'), fs = require('fs');
const E = '523a8dde-e656-48fd-b968-7e8e7c5d7015';
const SQL = `
select r.barcode, r.status, r.length_m, r.actual_weight_kg, i.name item, COALESCE(NULLIF(i.supplier_code,''),i.internal_code) icode,
       fc.name_ar color, fc.color_code, w.name wh, r.created_at, uc.username creator,
       (select m.movement_type from inventory_movements m where m.roll_id=r.id order by m.created_at limit 1) first_mv,
       (select m.created_at from inventory_movements m where m.roll_id=r.id and m.new_status='INACTIVE' order by m.created_at limit 1) off_at,
       (select u.username from inventory_movements m left join users u on u.id=m.created_by_user_id where m.roll_id=r.id and m.new_status='INACTIVE' order by m.created_at limit 1) off_by,
       (select m.notes from inventory_movements m where m.roll_id=r.id and m.new_status='INACTIVE' order by m.created_at limit 1) off_note
  from fabric_rolls r join fabric_items i on i.id=r.item_id left join fabric_colors fc on fc.id=r.color_id
  left join warehouses w on w.id=r.warehouse_id left join users uc on uc.id=r.created_by_user_id
 where r.company_id=$1 and not exists (select 1 from purchase_import_rows p where p.created_roll_id=r.id) order by r.barcode`;
(async () => {
  const c = new pg.Client({ connectionString: fs.readFileSync(path.join(os.homedir(), '.bk-proof.url'), 'utf8').trim() });
  await c.connect();
  const rows = (await c.query(SQL, [E])).rows; await c.end();
  const out = rows.map((x) => ({ باركود: x.barcode, الخامة: x.item, كود_الخامة: x.icode, اللون: x.color, كود_اللون: x.color_code, متر: Number(x.length_m), كغ: Number(x.actual_weight_kg),
    المستودع: x.wh, طريقة_الإدخال: x.first_mv, أنشأه: x.creator, وقت_الإنشاء: x.created_at.toISOString(), الحالة: x.status, عطّله: x.off_by, وقت_التعطيل: x.off_at && x.off_at.toISOString(), سبب_التعطيل: x.off_note }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(out), '22 توب COMO');
  const f = path.join(os.homedir(), 'clotex-audit-reports', 'egypt-22-manual-COMO-rolls.xlsx'); XLSX.writeFile(wb, f);
  const g = {}; for (const o of out) { const k = [o.أنشأه, o.طريقة_الإدخال, o.عطّله, o.سبب_التعطيل, o.وقت_الإنشاء.slice(0, 13), (o.وقت_التعطيل || '').slice(0, 13)].join(' | '); g[k] = (g[k] || 0) + 1; }
  console.log(g); const st = {}; for (const o of out) st[o.الحالة] = (st[o.الحالة] || 0) + 1; console.log('status', st); console.log('rolls', out.length, 'meters', out.reduce((s, o) => s + o.متر, 0).toFixed(1), 'kg', out.reduce((s, o) => s + o.كغ, 0).toFixed(2), 'colors', [...new Set(out.map((o) => o.اللون + '/' + o.كود_اللون))].join(' ')); console.log(f);
})();
