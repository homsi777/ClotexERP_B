import type { FabricRollDto } from '../api/fabricRollsApi';
import { BRAND } from '../../branding';
import {
  displayImportedColorCode,
  displayImportedColorName,
  displayInventoryMaterialCode,
} from '../importDisplay';
import { getRollLengthMeters, summarizeRollAvailability } from '../inventory/rollAvailability';
import { documentFooterStyles, renderDocumentFooterHtml } from './renderDocumentFooter';
import i18n from '../../i18n/config';

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, { ns: 'terminology', ...options });
const ti = (key: string, options?: Record<string, unknown>) => i18n.t(key, { ns: 'inventory', ...options });

const NAVY = '#4C3890';
const FONT = "Tahoma, Arial, 'Segoe UI', 'Arabic Typesetting', sans-serif";
const LABEL_GRAY = '#f4f0fb';
const SUBTOTAL_GRAY = '#f1edfa';
const CELL_LINE = '#e3dcf1';

const getStatusLabels = (): Record<string, string> => ({
  AVAILABLE: ti('rollStatus.available'),
  RESERVED: ti('rollStatus.reserved'),
  SOLD: ti('rollStatus.sold'),
  DAMAGED: ti('rollStatus.damaged'),
  TRANSFERRED: ti('rollStatus.transferred'),
  AT_EXTERNAL_JOB: ti('rollStatus.atExternalJob'),
  INACTIVE: ti('rollStatus.inactive'),
});

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatAr(n: number, digits = 2): string {
  const v = Number.isFinite(n) ? n : 0;
  return v.toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function formatPrintDate(date: Date): string {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}-${month}-${year}`;
}

function formatPrintTime(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function rollWeightKg(roll: FabricRollDto): number {
  const raw = roll.actual_weight_kg ?? roll.calculated_weight_kg ?? '0';
  const n = parseFloat(String(raw));
  return Number.isFinite(n) ? n : 0;
}

function rollStatusLabel(roll: FabricRollDto): string {
  return getStatusLabels()[roll.status] ?? roll.status ?? '—';
}

export function renderInventoryRollsAuditA4Html(opts: {
  rolls: FabricRollDto[];
  searchQuery?: string;
  scopeLabel: string;
  warehouseLabel: string;
  printedAt?: Date;
  /** A4 أفقي افتراضياً لكثرة الأعمدة؛ تتكرر عناوين الأعمدة في كل صفحة ولا يُقص شيء. */
  orientation?: 'landscape' | 'portrait';
}): string {
  const landscape = (opts.orientation ?? 'landscape') === 'landscape';
  const pageW = landscape ? 297 : 210;
  const pageH = landscape ? 210 : 297;
  const rolls = opts.rolls ?? [];
  const printedAt = opts.printedAt ?? new Date();
  const searchQuery = String(opts.searchQuery ?? '').trim();
  const scopeLabel = String(opts.scopeLabel ?? '').trim() || '—';
  const warehouseLabel = String(opts.warehouseLabel ?? '').trim() || t('inventoryAudit.allWarehouses');

  // المُدخلة بالوزن: لا أمتار فعلية، فلا تدخل مجموع الأمتار
  const totalMeters = rolls.filter((roll) => roll.entry_basis !== 'WEIGHT').reduce((sum, roll) => sum + getRollLengthMeters(roll), 0);
  const totalKg = rolls.reduce((sum, roll) => sum + rollWeightKg(roll), 0);
  const avail = summarizeRollAvailability(rolls);

  const subtitle = searchQuery
    ? t('inventoryAudit.searchResults', { query: searchQuery })
    : t('inventoryAudit.allVisibleRolls');

  const preparedRolls = rolls
    .map((roll) => {
      const materialName = String(roll.item_name || '—').trim() || '—';
      const materialCode = displayInventoryMaterialCode({
        internal_code: roll.internal_code,
        supplier_code_item: roll.supplier_code_item,
      });
      const colorName = displayImportedColorName(roll.color_name_ar || roll.color_name_tr);
      const colorCode = displayImportedColorCode(roll.color_code);
      return {
        roll,
        materialName,
        materialCode: materialCode || '—',
        colorName,
        colorCode,
        lengthM: roll.entry_basis === 'WEIGHT' ? 0 : getRollLengthMeters(roll),
        byWeight: roll.entry_basis === 'WEIGHT',
        weightKg: rollWeightKg(roll),
      };
    })
    .sort((a, b) => {
      const compare = (left: string, right: string) =>
        left.localeCompare(right, 'ar', { numeric: true, sensitivity: 'base' });
      return (
        compare(a.materialName, b.materialName)
        || compare(a.materialCode, b.materialCode)
        || compare(a.colorName, b.colorName)
        || compare(a.colorCode, b.colorCode)
        || compare(a.roll.barcode || '', b.roll.barcode || '')
      );
    });

  const colorGroups = new Map<string, typeof preparedRolls>();
  for (const prepared of preparedRolls) {
    const key = [
      prepared.materialName,
      prepared.materialCode,
      prepared.colorName,
      prepared.colorCode,
    ].join('\u0000');
    const group = colorGroups.get(key);
    if (group) group.push(prepared);
    else colorGroups.set(key, [prepared]);
  }

  let printedRowIndex = 0;
  const bodyRows = Array.from(colorGroups.values())
    .map((group) => {
      const first = group[0];
      const groupMeters = group.reduce((sum, row) => sum + row.lengthM, 0);
      const groupKgOnly = group.every((row) => row.byWeight);
      const groupKg = group.reduce((sum, row) => sum + row.weightKg, 0);
      const colorIdentity =
        first.colorCode && first.colorCode !== '—'
          ? `${first.colorName} (${first.colorCode})`
          : first.colorName;

      const rowsHtml = group
        .map((row, index) => {
          printedRowIndex += 1;
          const isLastLine = index === group.length - 1;
          return `
        <tr class="line-row${isLastLine ? ' color-last-line' : ''}">
          <td class="cell text">${escapeHtml(row.materialName)}</td>
          <td class="cell mono center">${escapeHtml(row.materialCode)}</td>
          <td class="cell mono center">${escapeHtml(row.colorCode)}</td>
          <td class="cell text center">${escapeHtml(row.colorName)}</td>
          <td class="cell num">${row.byWeight ? '—' : formatAr(row.lengthM)}</td>
          <td class="cell num">${formatAr(row.weightKg)}</td>
          <td class="cell num center">${printedRowIndex}</td>
          <td class="cell mono center">${escapeHtml(row.roll.barcode || '—')}</td>
          <td class="cell mono center">${escapeHtml(row.roll.lot_no || '—')}</td>
          <td class="cell text center">${escapeHtml(row.roll.warehouse_name || '—')}</td>
          <td class="cell center">${escapeHtml(rollStatusLabel(row.roll))}</td>
        </tr>`;
        })
        .join('');

      return `${rowsHtml}
        <tr class="color-summary-row">
          <td class="cell color-summary-cell" colspan="11">
            ${t('inventoryAudit.colorTotal', { color: escapeHtml(colorIdentity) })}
            <strong>${group.length.toLocaleString('en-US')} ${t('inventoryAudit.rollUnit')}</strong>
            <span class="color-summary-separator">—</span>
            <strong class="num">${groupKgOnly ? `${formatAr(groupKg)} كغ` : `${formatAr(groupMeters)} ${t('inventoryAudit.meterUnit')}`}</strong>
          </td>
        </tr>`;
    })
    .join('');

  const metaRowsHtml = `
    <div class="meta-row">
      <table class="meta-card">
        <tbody>
          <tr>
            <td class="meta-lbl">${t('inventoryAudit.printDate')}</td>
            <td class="meta-val mono">${escapeHtml(formatPrintDate(printedAt))} ${escapeHtml(formatPrintTime(printedAt))}</td>
          </tr>
          <tr>
            <td class="meta-lbl">${t('inventoryAudit.displayScope')}</td>
            <td class="meta-val">${escapeHtml(scopeLabel)}</td>
          </tr>
        </tbody>
      </table>
      <table class="meta-card">
        <tbody>
          <tr>
            <td class="meta-lbl">${t('inventoryAudit.warehouse')}</td>
            <td class="meta-val">${escapeHtml(warehouseLabel)}</td>
          </tr>
          <tr>
            <td class="meta-lbl">${t('inventoryAudit.rollsCount')}</td>
            <td class="meta-val mono">${rolls.length.toLocaleString('en-US')}</td>
          </tr>
        </tbody>
      </table>
    </div>`;

  const lang = i18n.language === 'ar' ? 'ar' : 'tr';
  return `<!DOCTYPE html>
<html lang="${lang}" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="format-detection" content="telephone=no,email=no,address=no" />
  <title>${t('inventoryAudit.title')}</title>
  <style>
    @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${pageW}mm;
      max-width: ${pageW}mm;
      margin: 0 auto;
      font-family: ${FONT};
      color: #111;
      background: #fff;
      direction: rtl;
      overflow-x: hidden;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .page {
      width: ${pageW}mm;
      min-height: ${pageH}mm;
      display: flex;
      flex-direction: column;
      padding: 7mm 8mm 5mm;
    }
    .page-body { flex: 1 1 auto; min-height: 0; }
    .doc-head { display: flex; justify-content: space-between; align-items: center; margin: 0 0 6px; direction: rtl; }
    .doc-head-text { text-align: right; }
    .doc-head-brand { display: flex; align-items: center; gap: 10px; direction: ltr; }
    .brand-logo { height: 78px; width: auto; object-fit: contain; }
    .brand-tag { font-size: 9px; color: ${NAVY}; font-weight: 500; }
    .gold-rule { height: 1.5px; background: #B89854; margin: 0 0 8px; }
    .doc-title {
      text-align: right;
      font-size: 22px;
      font-weight: 900;
      color: ${NAVY};
      margin: 0 0 3px;
      line-height: 1.2;
    }
    .doc-subtitle {
      text-align: right;
      font-size: 10px;
      font-weight: 700;
      color: #333;
      margin: 0 0 10px;
      line-height: 1.35;
    }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    table th, table td { vertical-align: middle; box-sizing: border-box; }
    .meta-row {
      display: flex;
      gap: 10px;
      margin-bottom: 10px;
      direction: rtl;
    }
    .meta-card { flex: 1; border: none; }
    .meta-card td {
      border-bottom: 1px solid ${CELL_LINE};
      padding: 5px 4px;
      font-size: 10px;
      line-height: 1.3;
      font-weight: 500;
      color: #1f1f1f;
    }
    .meta-card tr:last-child td { border-bottom: none; }
    .meta-lbl { width: 38%; text-align: right; background: none; white-space: nowrap; color: ${NAVY}; font-weight: 900 !important; }
    .meta-val { text-align: right; background: #fff; }
    .data-table {
      border: 1px solid ${CELL_LINE};
      margin-bottom: 0;
    }
    .data-table thead th {
      background: ${NAVY};
      color: #fff;
      font-size: ${landscape ? 11 : 9.5}px;
      font-weight: 900;
      padding: 6px 3px;
      text-align: center;
      border: none;
      border-bottom: 1px solid ${NAVY};
      border-left: 1px solid rgba(255, 255, 255, 0.22);
      line-height: 1.25;
      vertical-align: middle;
    }
    .data-table thead th:last-child { border-left: none; }
    .data-table tbody .cell {
      padding: 4px 3px;
      font-size: ${landscape ? 10.5 : 9.2}px;
      font-weight: 700;
      color: #000;
      border-bottom: 1px solid ${CELL_LINE};
      border-left: 1px solid ${CELL_LINE};
      vertical-align: middle;
      line-height: 1.25;
      background: #fff;
    }
    .data-table tbody .cell:last-child { border-left: none; }
    .data-table tbody tr:last-child .cell { border-bottom: none; }
    .summary-row .cell {
      background: ${SUBTOTAL_GRAY};
      font-weight: 900;
      font-size: 9.5px;
      border-top: 1px solid ${CELL_LINE};
      color: ${NAVY};
    }
    .data-table tbody .color-summary-cell {
      padding: 1px 6px;
      background: ${SUBTOTAL_GRAY};
      border-top: 1px solid ${CELL_LINE};
      border-bottom: 1px solid ${CELL_LINE};
      color: ${NAVY};
      text-align: center;
      font-size: ${landscape ? 10 : 8}px;
      font-weight: 700;
      line-height: 1.25;
    }
    .color-summary-cell strong {
      font-weight: 900;
    }
    .color-summary-separator {
      display: inline-block;
      margin: 0 7px;
      color: #737d8a;
    }
    .color-last-line {
      page-break-after: avoid;
      break-after: avoid-page;
    }
    .color-summary-row {
      page-break-before: avoid;
      break-before: avoid-page;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .text { text-align: right; word-break: break-word; }
    .center { text-align: center; }
    .num {
      text-align: center;
      font-family: Consolas, "Courier New", monospace;
      direction: ltr;
      unicode-bidi: embed;
    }
    .mono {
      font-family: Consolas, "Courier New", monospace;
      direction: ltr;
      unicode-bidi: embed;
    }
    .print-note {
      margin-top: 8px;
      font-size: 8.5px;
      font-weight: 700;
      color: #444;
      text-align: center;
      line-height: 1.4;
    }
    ${documentFooterStyles(NAVY)}
    @media print {
      thead { display: table-header-group; }
      tfoot { display: table-footer-group; }
      tr { page-break-inside: avoid; }
      .page { min-height: auto; }
    }
  /* A4 flow: header repeats, rows/blocks never split across pages */thead{display:table-header-group}tr,.signature,.signatures,.sign,.sig,.totals,.summary-box{break-inside:avoid;page-break-inside:avoid}h1,h2,h3,.section-title{break-after:avoid;page-break-after:avoid}
/* A4 print margins: every page keeps the same margin (not only the first) */@page{margin:8mm 10mm}@media print{html,body{width:auto!important;max-width:none!important;min-height:0!important;height:auto!important}.page{width:auto!important;min-height:0!important;height:auto!important;padding:0!important;margin:0!important}}
</style>
</head>
<body>
  <div class="page" data-clotex-doc="inventory-rolls-audit-a4">
    <div class="page-body">
      <div class="doc-head">
        <div class="doc-head-text">
          <h1 class="doc-title">${t('inventoryAudit.title')}</h1>
          <p class="doc-subtitle">${escapeHtml(subtitle)}</p>
        </div>
        <div class="doc-head-brand">
          <img class="brand-logo" src="${BRAND.logoInline}" alt="${escapeHtml(BRAND.name)}" />
          <span class="brand-tag">${escapeHtml(BRAND.taglineDocs)}</span>
        </div>
      </div>
      <div class="gold-rule"></div>
      ${metaRowsHtml}
      <table class="data-table">
        <thead>
          <tr>
            <th style="width:14%">${t('inventoryAudit.colMaterialName')}</th>
            <th style="width:9%">${t('inventoryAudit.colMaterialCode')}</th>
            <th style="width:7%">${t('inventoryAudit.colColorCode')}</th>
            <th style="width:9%">${t('inventoryAudit.colColor')}</th>
            <th style="width:8%">${t('inventoryAudit.colMeter')}</th>
            <th style="width:8%">${t('inventoryAudit.colKg')}</th>
            <th style="width:5%">${t('inventoryAudit.colRollSeq')}</th>
            <th style="width:9%">${t('inventoryAudit.colBarcode')}</th>
            <th style="width:8%">${t('inventoryAudit.colLotNo')}</th>
            <th style="width:10%">${t('inventoryAudit.colWarehouse')}</th>
            <th style="width:10%">${t('inventoryAudit.colStatus')}</th>
          </tr>
        </thead>
        <tbody>
          ${bodyRows}
          <tr class="summary-row">
            <td class="cell center" colspan="4">${t('inventoryAudit.totalWithCount', { count: rolls.length.toLocaleString('en-US') })}</td>
            <td class="cell num">${formatAr(totalMeters)}</td>
            <td class="cell num">${formatAr(totalKg)}</td>
            <td class="cell" colspan="5"></td>
          </tr>
          <tr class="summary-row">
            <td class="cell center" colspan="4">منها محجوز (${avail.rolls.reserved.toLocaleString('en-US')} توب) — لا يُباع</td>
            <td class="cell num">${formatAr(avail.meters.reserved)}</td>
            <td class="cell num">${formatAr(avail.kg.reserved)}</td>
            <td class="cell" colspan="5"></td>
          </tr>
          <tr class="summary-row">
            <td class="cell center" colspan="4">المتاح للبيع (${avail.rolls.available.toLocaleString('en-US')} توب)</td>
            <td class="cell num">${formatAr(avail.meters.available)}</td>
            <td class="cell num">${formatAr(avail.kg.available)}</td>
            <td class="cell" colspan="5"></td>
          </tr>
        </tbody>
      </table>
      <p class="print-note">${t('inventoryAudit.printNote')}</p>
    </div>
    ${renderDocumentFooterHtml('invoice', false, { slogan: i18n.language === 'tr' ? 'Her metre hesaplı, her detay önemli' : 'كل متر محسوب.. وكل تفصيلة تفرق' })}
  </div>
</body>
</html>`;
}

export function buildInventoryRollsAuditFileName(searchQuery: string): string {
  const base = searchQuery.trim()
    ? `جرد_أتواب_${searchQuery.trim().replace(/[<>:"/\\|?*]/g, '_').slice(0, 40)}`
    : 'جرد_أتواب_حسب_الفلتر';
  return base;
}
