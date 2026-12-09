import * as XLSX from 'xlsx';
import { STATUS_LABEL, type ReservationDetail, type ReservationRow } from './api/stockReservationsApi';

const dt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-GB', { hour12: false }).replace(',', '') : '');

function save(wb: XLSX.WorkBook, name: string) {
  XLSX.writeFile(wb, `${name.replace(/[\\/:*?"<>|]+/g, '_')}.xlsx`);
}

/** قائمة الحجوزات (كل النتائج المطابقة أو المحدد) — بلا أسعار. */
export function exportReservationsListExcel(items: ReservationRow[], fileName = 'حجوزات_البضاعة') {
  const rows = items.map((r) => ({
    'رقم الحجز': r.no, 'النوع': r.kind === 'RESERVATION' ? 'حجز' : r.kind === 'DRAFT_SALE' ? 'مسودة بيع (قديم)' : 'حجز أوردر (قديم)', 'العميل': r.customerName,
    'الأوردر': r.orderNo ?? '', 'المرجع الخارجي': r.externalRef ?? '', 'التاريخ': dt(r.createdAt), 'الموظف': r.userName ?? '', 'المستودع': r.warehouseNames ?? '',
    'عدد الخامات': r.materials, 'عدد الأتواب': r.rolls, 'الأمتار': Number(r.meters.toFixed(2)), 'الكيلو': Number(r.kg.toFixed(2)), 'العمر (يوم)': r.ageDays,
    'ينتهي': r.expiresOn ?? '', 'متأخر': r.overdue ? 'نعم' : '', 'الحالة': STATUS_LABEL[r.status] ?? r.status, 'فاتورة البيع': r.invoiceNo ?? '', 'آخر تحديث': dt(r.updatedAt), 'ملاحظات': r.notes ?? '',
  }));
  rows.push({
    'رقم الحجز': 'الإجمالي', 'النوع': '', 'العميل': '', 'الأوردر': '', 'المرجع الخارجي': '', 'التاريخ': '', 'الموظف': '', 'المستودع': '', 'عدد الخامات': 0,
    'عدد الأتواب': items.reduce((a, r) => a + r.rolls, 0), 'الأمتار': Number(items.reduce((a, r) => a + r.meters, 0).toFixed(2)), 'الكيلو': Number(items.reduce((a, r) => a + r.kg, 0).toFixed(2)),
    'العمر (يوم)': 0, 'ينتهي': '', 'متأخر': '', 'الحالة': '', 'فاتورة البيع': '', 'آخر تحديث': '', 'ملاحظات': '',
  });
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'الحجوزات');
  save(wb, fileName);
}

/** حجز واحد: ورقة الأتواب التفصيلية + ورقة الإجمالي حسب الخامة واللون. */
export function exportReservationExcel(d: ReservationDetail) {
  const live = d.rolls.filter((r) => !r.removed);
  const q = (r: ReservationDetail['rolls'][number]) => (r.entryBasis === 'WEIGHT' ? { m: 0, kg: Number(r.weightKg ?? r.lengthM) } : { m: Number(r.lengthM), kg: 0 });
  const detail = live.map((r) => ({
    '#': r.seq, 'الخامة': r.materialName ?? '', 'الدسان': r.dsam ?? '', 'اللون': r.colorName ?? '', 'كود اللون': r.colorCode ?? '', 'اللوط': r.lot ?? '',
    'الباركود': r.barcode, 'رقم التوب': r.rollNo ?? '', 'الطول (م)': q(r).m, 'الوزن (كجم)': q(r).kg, 'مباع': r.sold ? 'نعم' : '',
  }));
  const agg = new Map<string, { 'الخامة': string; 'الدسان': string; 'اللون': string; 'كود اللون': string; 'عدد الأتواب': number; 'الأمتار': number; 'الكيلو': number }>();
  for (const r of live) {
    const k = `${r.itemId}|${r.colorId ?? ''}`;
    const cur = agg.get(k) ?? { 'الخامة': r.materialName ?? '', 'الدسان': r.dsam ?? '', 'اللون': r.colorName ?? '', 'كود اللون': r.colorCode ?? '', 'عدد الأتواب': 0, 'الأمتار': 0, 'الكيلو': 0 };
    cur['عدد الأتواب'] += 1; cur['الأمتار'] += q(r).m; cur['الكيلو'] += q(r).kg; agg.set(k, cur);
  }
  const head = [
    ['رقم الحجز', d.header.reservationNo], ['العميل', d.header.customerName], ['الأوردر', d.header.orderNo ?? ''], ['الحالة', STATUS_LABEL[d.header.status]],
    ['التاريخ', dt(d.header.createdAt)], ['الموظف', d.header.userName ?? ''], ['ملاحظات', d.header.notes ?? ''], [],
    ['إجمالي الأتواب', d.totals.rolls], ['إجمالي الأمتار', d.totals.meters], ['إجمالي الكيلو', d.totals.kg],
  ];
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(head), 'الحجز');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detail), 'الأتواب');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([...agg.values()]), 'الإجمالي');
  save(wb, `حجز_${d.header.reservationNo}`);
}
