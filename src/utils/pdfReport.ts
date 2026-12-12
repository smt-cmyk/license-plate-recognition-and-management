import { jsPDF } from 'jspdf';
import type { PlateSighting, RoutePoint } from '../types/anpr';
import {
  computeRouteDistanceKm,
  formatDateFa,
  formatDwellFa,
  formatTimeMsFa,
  toLocalDateKey,
  toPersianDigits,
} from './plateTracker';

export interface PdfExportResult {
  fileName: string;
  rowCount: number;
  pageCount: number;
}

/**
 * Filters sightings to only records captured on the local calendar date of `referenceTs`,
 * sorted newest first.
 */
export function filterTodaySightings(
  sightings: ReadonlyArray<PlateSighting>,
  referenceTs = Date.now()
): PlateSighting[] {
  const todayKey = toLocalDateKey(referenceTs);
  return sightings
    .filter((s) => toLocalDateKey(s.entryTimestamp || s.timestamp) === todayKey)
    .sort((a, b) => (b.entryTimestamp || b.timestamp) - (a.entryTimestamp || a.timestamp));
}

/**
 * Splits table rows into deterministic A4 portrait page chunks so page 1 preserves room
 * for the summary KPI strip while subsequent pages carry extra rows with repeated headers.
 */
export function paginateRowsForPdf<T>(
  rows: ReadonlyArray<T>,
  firstPageCapacity = 15,
  nextPageCapacity = 19
): T[][] {
  if (rows.length === 0) return [[]];
  const pages: T[][] = [];
  pages.push(rows.slice(0, firstPageCapacity));
  let offset = firstPageCapacity;
  while (offset < rows.length) {
    pages.push(rows.slice(offset, offset + nextPageCapacity));
    offset += nextPageCapacity;
  }
  return pages;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

/**
 * Renders a crisp A4 portrait (210x297mm @ ~150DPI -> 1240x1754px) Windows-printer-ready
 * Persian RTL table PDF of today's observed license plates and downloads it immediately.
 */
export async function generateTodaySightingsPdf(params: {
  sightings: ReadonlyArray<PlateSighting>;
  routePoints?: ReadonlyArray<RoutePoint>;
  locationLabel?: string;
  nowMs?: number;
}): Promise<PdfExportResult> {
  const nowMs = params.nowMs ?? Date.now();
  const todayKey = toLocalDateKey(nowMs);
  const todayRows = filterTodaySightings(params.sightings, nowMs);
  const todayRoutePoints = (params.routePoints ?? []).filter(
    (pt) => toLocalDateKey(pt.timestamp) === todayKey
  );
  const todayDistanceKm = computeRouteDistanceKm(todayRoutePoints);
  const repeat2xCount = todayRows.filter((s) => s.passNumber === 2).length;
  const siren3xCount = todayRows.filter((s) => s.passNumber >= 3).length;

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const PAGE_W = 1240;
  const PAGE_H = 1754;
  const MARGIN_X = 48;
  const TABLE_W = PAGE_W - MARGIN_X * 2; // 1144px
  const pages = paginateRowsForPdf(todayRows, 15, 19);
  const totalPages = pages.length;

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  // Table columns (right -> left for Persian RTL)
  // Total width = 60 + 280 + 80 + 260 + 234 + 230 = 1144
  const cols = [
    { key: 'idx', label: 'ردیف', w: 60 },
    { key: 'plate', label: 'شماره پلاک و استان', w: 280 },
    { key: 'pass', label: 'تردد', w: 80 },
    { key: 'vehicle', label: 'نوع، مدل و رنگ خودرو', w: 260 },
    { key: 'times', label: 'ورود / خروج و مدت حضور', w: 234 },
    { key: 'loc', label: 'مکان و مختصات', w: 230 },
  ] as const;

  let runningRowNumber = 0;

  pages.forEach((pageRows, pageIdx) => {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('عدم دسترسی به موتور ترسیم PDF در مرورگر.');
    }

    ctx.direction = 'rtl';
    ctx.textBaseline = 'middle';

    // Crisp white paper background for Windows printers
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);

    // Top Windows-blue accent rule
    ctx.fillStyle = '#0078D4';
    ctx.fillRect(0, 0, PAGE_W, 8);

    // Header Card
    const headerY = 32;
    const headerH = 108;
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, MARGIN_X, headerY, TABLE_W, headerH, 8);
    ctx.fill();
    ctx.stroke();

    // Right side: Title & location
    ctx.textAlign = 'right';
    ctx.fillStyle = '#0f172a';
    ctx.font = '800 24px "Vazirmatn", "Tahoma", sans-serif';
    ctx.fillText(
      'گزارش پلاک‌های ثبت‌شده امروز — سامانه پلاک‌بین',
      PAGE_W - MARGIN_X - 20,
      headerY + 34
    );

    ctx.fillStyle = '#475569';
    ctx.font = '500 15px "Vazirmatn", "Tahoma", sans-serif';
    const areaLabel = params.locationLabel
      ? `محدوده پایش: ${params.locationLabel}`
      : 'پایش آفلاین پلاک خودروها و مسیر گشت';
    ctx.fillText(
      truncateText(ctx, areaLabel, 660),
      PAGE_W - MARGIN_X - 20,
      headerY + 72
    );

    // Left side: Date, time, page number
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 15px "Vazirmatn", "Tahoma", sans-serif';
    ctx.fillText(`تاریخ گزارش: ${formatDateFa(nowMs)}`, MARGIN_X + 20, headerY + 30);

    ctx.fillStyle = '#334155';
    ctx.font = '500 14px "Vazirmatn", "Tahoma", sans-serif';
    ctx.fillText(`ساعت تهیه خروجی: ${formatTimeMsFa(nowMs)}`, MARGIN_X + 20, headerY + 57);
    ctx.fillText(
      `صفحه ${toPersianDigits(pageIdx + 1)} از ${toPersianDigits(totalPages)}`,
      MARGIN_X + 20,
      headerY + 83
    );

    let cursorY = headerY + headerH + 18;

    // Summary KPI boxes only on Page 1
    if (pageIdx === 0) {
      const kpis = [
        {
          label: 'کل تردد ثبت‌شده امروز',
          value: `${toPersianDigits(todayRows.length)} خودرو`,
          accent: '#0078D4',
        },
        {
          label: 'تردد تکراری (۲X)',
          value: `${toPersianDigits(repeat2xCount)} مورد`,
          accent: '#d97706',
        },
        {
          label: 'هشدار آژیر (۳X+)',
          value: `${toPersianDigits(siren3xCount)} مورد`,
          accent: '#dc2626',
        },
        {
          label: 'مسافت گشت امروز',
          value: `${toPersianDigits(todayDistanceKm.toFixed(2))} کیلومتر`,
          accent: '#0d9488',
        },
      ];

      const gap = 14;
      const boxW = (TABLE_W - gap * 3) / 4;
      const boxH = 74;

      kpis.forEach((kpi, idx) => {
        const bx = PAGE_W - MARGIN_X - boxW * (idx + 1) - gap * idx;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.25;
        drawRoundedRect(ctx, bx, cursorY, boxW, boxH, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = kpi.accent;
        ctx.fillRect(bx, cursorY, boxW, 4);

        ctx.textAlign = 'center';
        ctx.fillStyle = '#64748b';
        ctx.font = '500 13px "Vazirmatn", "Tahoma", sans-serif';
        ctx.fillText(kpi.label, bx + boxW / 2, cursorY + 26);

        ctx.fillStyle = '#0f172a';
        ctx.font = '800 19px "Vazirmatn", "Tahoma", sans-serif';
        ctx.fillText(kpi.value, bx + boxW / 2, cursorY + 54);
      });

      cursorY += boxH + 20;
    }

    // Standard Table Header
    const theadH = 44;
    ctx.fillStyle = '#1e293b';
    drawRoundedRect(ctx, MARGIN_X, cursorY, TABLE_W, theadH, 4);
    ctx.fill();

    let colRightX = PAGE_W - MARGIN_X;
    ctx.font = '700 14px "Vazirmatn", "Tahoma", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';

    cols.forEach((col, cIdx) => {
      const colLeftX = colRightX - col.w;
      ctx.fillText(col.label, colLeftX + col.w / 2, cursorY + theadH / 2);
      if (cIdx < cols.length - 1) {
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(colLeftX, cursorY + 6);
        ctx.lineTo(colLeftX, cursorY + theadH - 6);
        ctx.stroke();
      }
      colRightX = colLeftX;
    });

    cursorY += theadH;

    // Empty state row if no today sightings
    if (pageRows.length === 0) {
      const emptyH = 120;
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.fillRect(MARGIN_X, cursorY, TABLE_W, emptyH);
      ctx.strokeRect(MARGIN_X, cursorY, TABLE_W, emptyH);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#475569';
      ctx.font = '600 16px "Vazirmatn", "Tahoma", sans-serif';
      ctx.fillText(
        'در تاریخ امروز هنوز پلاکی در سامانه ثبت نشده است.',
        PAGE_W / 2,
        cursorY + emptyH / 2
      );
    } else {
      const ROW_H = 74;
      pageRows.forEach((s, rIdx) => {
        runningRowNumber += 1;
        const ry = cursorY + rIdx * ROW_H;
        const isEven = rIdx % 2 === 0;

        ctx.fillStyle = isEven ? '#ffffff' : '#f8fafc';
        ctx.fillRect(MARGIN_X, ry, TABLE_W, ROW_H);

        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.strokeRect(MARGIN_X, ry, TABLE_W, ROW_H);

        // Draw vertical column dividers & cell contents
        let rx = PAGE_W - MARGIN_X;

        // 1. Row index
        {
          const col = cols[0];
          const lx = rx - col.w;
          ctx.textAlign = 'center';
          ctx.fillStyle = '#334155';
          ctx.font = '700 14px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText(toPersianDigits(runningRowNumber), lx + col.w / 2, ry + ROW_H / 2);
          rx = lx;
        }

        // 2. Plate badge + province
        {
          const col = cols[1];
          const lx = rx - col.w;
          ctx.strokeStyle = '#cbd5e1';
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx, ry + ROW_H);
          ctx.stroke();

          const pBoxW = 228;
          const pBoxH = 34;
          const pBoxX = lx + (col.w - pBoxW) / 2;
          const pBoxY = ry + 10;

          const isYellowPlate =
            s.plate.plateType === 'taxi' || s.plate.plateType === 'public';
          ctx.fillStyle = isYellowPlate ? '#fef9c3' : '#ffffff';
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 1.4;
          drawRoundedRect(ctx, pBoxX, pBoxY, pBoxW, pBoxH, 4);
          ctx.fill();
          ctx.stroke();

          // Blue I.R. Iran flag strip on left of plate box
          ctx.fillStyle = '#003399';
          ctx.fillRect(pBoxX + 1, pBoxY + 1, 22, pBoxH - 2);
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.direction = 'ltr';
          ctx.font = '700 8px "JetBrains Mono", sans-serif';
          ctx.fillText('IR', pBoxX + 12, pBoxY + pBoxH / 2);

          // Region box divider on right side of plate box (48px)
          const regionBoxW = 48;
          const regionX = pBoxX + pBoxW - regionBoxW;
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(regionX, pBoxY + 2);
          ctx.lineTo(regionX, pBoxY + pBoxH - 2);
          ctx.stroke();

          // Tiny 'ایران' + region digits on right sub-box
          ctx.direction = 'rtl';
          ctx.fillStyle = '#475569';
          ctx.font = '600 8.5px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText('ایران', regionX + regionBoxW / 2, pBoxY + 9);
          ctx.fillStyle = '#0f172a';
          ctx.font = '800 13px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText(
            toPersianDigits(s.plate.regionCode || '--'),
            regionX + regionBoxW / 2,
            pBoxY + 24
          );

          // Main 2-digit + letter + 3-digit sequence (fixed LTR coordinates)
          const mainLeft = pBoxX + 23;
          const mainW = regionX - mainLeft;
          ctx.fillStyle = '#0f172a';
          ctx.textAlign = 'center';
          ctx.font = '800 16px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText(
            toPersianDigits(s.plate.twoDigits),
            mainLeft + mainW * 0.22,
            pBoxY + pBoxH / 2 + 1
          );
          ctx.font = '800 16px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText(
            s.plate.letter,
            mainLeft + mainW * 0.47,
            pBoxY + pBoxH / 2 + 1
          );
          ctx.font = '800 16px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText(
            toPersianDigits(s.plate.threeDigits),
            mainLeft + mainW * 0.76,
            pBoxY + pBoxH / 2 + 1
          );

          // Province subtitle
          ctx.fillStyle = '#475569';
          ctx.font = '500 12px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText(
            `استان / کد: ${s.plate.provinceName}`,
            lx + col.w / 2,
            ry + 58
          );
          rx = lx;
        }

        // 3. Pass number badge
        {
          const col = cols[2];
          const lx = rx - col.w;
          ctx.strokeStyle = '#cbd5e1';
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx, ry + ROW_H);
          ctx.stroke();

          const is3x = s.passNumber >= 3;
          const is2x = s.passNumber === 2;
          ctx.fillStyle = is3x ? '#fee2e2' : is2x ? '#fef3c7' : '#e2e8f0';
          ctx.strokeStyle = is3x ? '#ef4444' : is2x ? '#f59e0b' : '#94a3b8';
          ctx.lineWidth = 1;
          drawRoundedRect(ctx, lx + 14, ry + 21, col.w - 28, 32, 4);
          ctx.fill();
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.fillStyle = is3x ? '#991b1b' : is2x ? '#92400e' : '#1e293b';
          ctx.font = '700 13px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText(
            `${toPersianDigits(s.passNumber)}×`,
            lx + col.w / 2,
            ry + ROW_H / 2
          );
          rx = lx;
        }

        // 4. Vehicle type, model & color
        {
          const col = cols[3];
          const lx = rx - col.w;
          ctx.strokeStyle = '#cbd5e1';
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx, ry + ROW_H);
          ctx.stroke();

          ctx.textAlign = 'right';
          ctx.fillStyle = '#0f172a';
          ctx.font = '700 14px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText(
            truncateText(ctx, `${s.vehicleType} · ${s.vehicleModel}`, col.w - 20),
            rx - 10,
            ry + 25
          );

          ctx.fillStyle = '#475569';
          ctx.font = '500 12.5px "Vazirmatn", "Tahoma", sans-serif';
          const extra = s.recoveredFromOcclusion ? ' · تکمیل از حافظه' : '';
          ctx.fillText(
            truncateText(ctx, `رنگ: ${s.vehicleColor}${extra}`, col.w - 20),
            rx - 10,
            ry + 51
          );
          rx = lx;
        }

        // 5. Entry / exit time & dwell
        {
          const col = cols[4];
          const lx = rx - col.w;
          ctx.strokeStyle = '#cbd5e1';
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx, ry + ROW_H);
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.fillStyle = '#0f172a';
          ctx.font = '600 13.5px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText(
            `${formatTimeMsFa(s.entryTimestamp)}  ←  ${formatTimeMsFa(s.exitTimestamp)}`,
            lx + col.w / 2,
            ry + 25
          );

          ctx.fillStyle = '#475569';
          ctx.font = '500 12.5px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText(
            `حضور در کادر: ${formatDwellFa(s.dwellMs)}`,
            lx + col.w / 2,
            ry + 51
          );
          rx = lx;
        }

        // 6. Location & GPS coords
        {
          const col = cols[5];
          const lx = rx - col.w;
          ctx.strokeStyle = '#cbd5e1';
          ctx.beginPath();
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx, ry + ROW_H);
          ctx.stroke();

          ctx.textAlign = 'right';
          ctx.fillStyle = '#0f172a';
          ctx.font = '600 13px "Vazirmatn", "Tahoma", sans-serif';
          ctx.fillText(
            truncateText(ctx, s.location.label || 'موقعیت ثبت‌شده', col.w - 18),
            rx - 9,
            ry + 25
          );

          ctx.textAlign = 'right';
          ctx.direction = 'ltr';
          ctx.fillStyle = '#64748b';
          ctx.font = '500 11.5px "JetBrains Mono", "Vazirmatn", monospace';
          ctx.fillText(
            `${s.location.lat.toFixed(4)}, ${s.location.lng.toFixed(4)}`,
            rx - 9,
            ry + 51
          );
          ctx.direction = 'rtl';
        }
      });
    }

    // Print Footer
    const footerY = PAGE_H - 42;
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(MARGIN_X, footerY - 18);
    ctx.lineTo(PAGE_W - MARGIN_X, footerY - 18);
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = '500 12.5px "Vazirmatn", "Tahoma", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(
      'خروجی استاندارد قابل چاپ برای پرینترهای ویندوز — سامانه آفلاین پلاک‌بین',
      PAGE_W - MARGIN_X,
      footerY
    );
    ctx.textAlign = 'left';
    ctx.fillText(
      `صفحه ${toPersianDigits(pageIdx + 1)} از ${toPersianDigits(totalPages)}`,
      MARGIN_X,
      footerY
    );

    const imgData = canvas.toDataURL('image/jpeg', 0.94);
    if (pageIdx > 0) {
      pdf.addPage('a4', 'portrait');
    }
    pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
  });

  const fileName = `PelakBin-Today-${todayKey}.pdf`;
  pdf.save(fileName);

  return {
    fileName,
    rowCount: todayRows.length,
    pageCount: totalPages,
  };
}
