import QRCode from 'qrcode';
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeightRule,
  ImageRun,
  Packer,
  PageBreak,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType
} from 'docx';
import { Site, User } from '../types';

export function buildWorkerQrPayload(worker: User, site?: Site): string {
  const safeWorkerId = String(worker?.id || 'UNKNOWN-ID');
  const safeWorkerName = String(worker?.name || 'Unnamed Worker');
  const safeWorkerRole = String(worker?.role || 'Labor');
  const safeSiteId = String(worker?.siteId || site?.id || '');
  const safeIqamaId = String(worker?.iqamaId || '');

  return JSON.stringify({
    type: 'WORKER_ATTENDANCE_QR',
    version: '1.0',
    userId: safeWorkerId,
    name: safeWorkerName,
    role: safeWorkerRole,
    siteId: safeSiteId,
    iqamaId: safeIqamaId,
    companyId: String(worker?.companyId || ''),
    generatedAt: new Date().toISOString().split('T')[0]
  });
}

export async function generateWorkerQrDataUrl(worker: User, site?: Site, width = 400): Promise<string> {
  const payload = buildWorkerQrPayload(worker, site);
  return QRCode.toDataURL(payload, {
    width,
    margin: 2,
    errorCorrectionLevel: 'H',
    color: {
      dark: '#0f172a',
      light: '#ffffff'
    }
  });
}

function getInitials(name: string): string {
  const parts = String(name || 'W')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'W';
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function createInitialsAvatarDataUrl(name: string, size = 240): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#4f46e5');
  grad.addColorStop(1, '#1e1b4b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.round(size * 0.38)}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(getInitials(name), size / 2, size / 2 + 2);

  return canvas.toDataURL('image/png');
}

function loadImageElement(src: string, useCors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) {
      img.crossOrigin = 'anonymous';
    }
    const timer = window.setTimeout(() => {
      reject(new Error('Image load timeout'));
    }, 8000);

    img.onload = async () => {
      window.clearTimeout(timer);
      try {
        if (typeof img.decode === 'function') {
          await img.decode();
        }
      } catch {
        // Proceed if already loaded
      }
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('Image load error'));
    };
    img.src = src;
  });
}

function cropImageToSquarePngDataUrl(img: HTMLImageElement, size = 240): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) throw new Error('Invalid image dimensions');

  // Center-crop cover fit
  const side = Math.min(srcW, srcH);
  const sx = (srcW - side) / 2;
  const sy = (srcH - side) / 2;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/png');
}

/**
 * Resolves any worker photo (data URL, same-origin path, or remote CORS URL via proxy fallback)
 * into a guaranteed clean PNG data URL suitable for Canvas export, Print, and DOCX ImageRun.
 */
export async function resolveWorkerAvatarPngDataUrl(
  avatarUrl: string | undefined,
  workerName: string,
  size = 240
): Promise<string> {
  const raw = String(avatarUrl || '').trim();
  if (!raw) {
    return createInitialsAvatarDataUrl(workerName, size);
  }

  // 1. Data URL or blob URL -> draw cleanly to square PNG
  if (raw.startsWith('data:image/') || raw.startsWith('blob:')) {
    try {
      const img = await loadImageElement(raw, false);
      return cropImageToSquarePngDataUrl(img, size);
    } catch {
      return createInitialsAvatarDataUrl(workerName, size);
    }
  }

  // 2. Direct load with anonymous CORS (works for same-origin and CORS-enabled CDNs)
  try {
    const img = await loadImageElement(raw, true);
    return cropImageToSquarePngDataUrl(img, size);
  } catch {
    // Fall through to backend image proxy
  }

  // 3. Backend proxy fallback for external HTTP(S) images blocked by CORS
  if (/^https?:\/\//i.test(raw)) {
    try {
      const proxyUrl = `/api/proxy-image?url=${encodeURIComponent(raw)}`;
      const res = await fetch(proxyUrl);
      if (res.ok) {
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        try {
          const img = await loadImageElement(objectUrl, false);
          return cropImageToSquarePngDataUrl(img, size);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }
    } catch {
      // Fall through to initials avatar
    }
  }

  return createInitialsAvatarDataUrl(workerName, size);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function truncateText(text: string, maxLen: number): string {
  const s = String(text || '');
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

export async function renderDigitalPassPngDataUrl(params: {
  worker: User;
  site?: Site;
  companyName?: string;
  qrDataUrl?: string;
  avatarDataUrl?: string;
}): Promise<string> {
  const { worker, site, companyName } = params;
  const safeWorkerId = String(worker?.id || 'UNKNOWN-ID');
  const safeWorkerName = String(worker?.name || 'Unnamed Worker');
  const safeWorkerRole = String(worker?.role || 'Labor');
  const safeDesignation = String(worker?.designation || safeWorkerRole);
  const safeDailyRate = Number.isFinite(Number(worker?.dailyRate)) ? Number(worker?.dailyRate) : 0;
  const safeIqamaId = String(worker?.iqamaId || '');
  const safeSiteName = String(site?.name || 'Corporate HQ');
  const safeCompanyName = String(companyName || '').trim() || 'Company Workspace';
  const issuedDate = new Date().toISOString().split('T')[0];

  const [qrUrl, avatarUrl] = await Promise.all([
    params.qrDataUrl ? Promise.resolve(params.qrDataUrl) : generateWorkerQrDataUrl(worker, site, 400),
    params.avatarDataUrl
      ? Promise.resolve(params.avatarDataUrl)
      : resolveWorkerAvatarPngDataUrl(worker?.avatar, safeWorkerName, 240)
  ]);

  const [qrImg, avatarImg] = await Promise.all([
    loadImageElement(qrUrl, false),
    loadImageElement(avatarUrl, false).catch(() => null)
  ]);

  const canvas = document.createElement('canvas');
  const width = 600;
  const height = 940;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize canvas context.');

  // Outer card background
  const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
  bgGrad.addColorStop(0, '#0f172a');
  bgGrad.addColorStop(0.25, '#1e293b');
  bgGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Top accent strip
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, 0, width, 12);

  // Dynamic Company Name header
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(truncateText(safeCompanyName.toUpperCase(), 34), width / 2, 54);

  ctx.fillStyle = '#94a3b8';
  ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
  ctx.fillText('OFFICIAL WORKFORCE DIGITAL PASS', width / 2, 80);

  // Inner white card body
  ctx.fillStyle = '#ffffff';
  drawRoundedRect(ctx, 36, 108, 528, 788, 24);
  ctx.fill();

  // Worker Photo + Identity block
  const photoX = 68;
  const photoY = 140;
  const photoSize = 112;

  ctx.save();
  drawRoundedRect(ctx, photoX, photoY, photoSize, photoSize, 20);
  ctx.clip();
  if (avatarImg) {
    ctx.drawImage(avatarImg, photoX, photoY, photoSize, photoSize);
  } else {
    ctx.fillStyle = '#4f46e5';
    ctx.fillRect(photoX, photoY, photoSize, photoSize);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getInitials(safeWorkerName), photoX + photoSize / 2, photoY + photoSize / 2 + 2);
  }
  ctx.restore();

  // Photo border ring
  ctx.strokeStyle = '#6366f1';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, photoX, photoY, photoSize, photoSize, 20);
  ctx.stroke();

  // Worker name, designation & site beside photo
  const textX = photoX + photoSize + 24;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  ctx.fillText(truncateText(safeWorkerName, 22), textX, photoY + 34);

  ctx.fillStyle = '#4f46e5';
  ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
  ctx.fillText(truncateText(safeDesignation.toUpperCase(), 26), textX, photoY + 62);

  ctx.fillStyle = '#475569';
  ctx.font = '600 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Site: ${truncateText(safeSiteName, 24)}`, textX, photoY + 88);

  // Role/Status pill
  ctx.fillStyle = '#dcfce7';
  drawRoundedRect(ctx, textX, photoY + 98, 128, 24, 12);
  ctx.fill();
  ctx.fillStyle = '#166534';
  ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
  ctx.fillText(`● ${String(worker?.status || 'Active').toUpperCase()}`, textX + 12, photoY + 114);

  // Divider line
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(68, 282);
  ctx.lineTo(532, 282);
  ctx.stroke();

  // QR Frame
  ctx.fillStyle = '#f8fafc';
  drawRoundedRect(ctx, 118, 304, 364, 364, 18);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.drawImage(qrImg, 134, 320, 332, 332);

  // Worker Metadata Grid
  const leftX = 72;
  const rightX = 324;
  let y = 716;

  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
  ctx.fillText('WORKER ID', leftX, y);
  ctx.fillText('IQAMA / ID', rightX, y);

  y += 24;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 17px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(truncateText(safeWorkerId, 20), leftX, y);
  ctx.fillText(truncateText(safeIqamaId || 'N/A', 18), rightX, y);

  y += 42;
  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
  ctx.fillText('DAILY WAGE RATE', leftX, y);
  ctx.fillText('ISSUED DATE', rightX, y);

  y += 24;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 17px system-ui, -apple-system, sans-serif';
  ctx.fillText(`SAR ${safeDailyRate.toFixed(2)} / Day`, leftX, y);
  ctx.fillText(issuedDate, rightX, y);

  // Footer instruction
  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Scan this Digital Pass at site checkpoints for IN / OUT attendance.', width / 2, 868);

  return canvas.toDataURL('image/png');
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function buildPassBadgeCardCell(params: {
  worker: User;
  site?: Site;
  companyName: string;
  avatarBytes: Uint8Array;
  qrBytes: Uint8Array;
  issuedDate: string;
}): TableCell {
  const { worker, site, companyName, avatarBytes, qrBytes, issuedDate } = params;
  const safeName = truncateText(String(worker?.name || 'Unnamed Worker'), 28);
  const safeId = truncateText(String(worker?.id || 'UNKNOWN-ID'), 24);
  const safeRole = truncateText(String(worker?.designation || worker?.role || 'Labor'), 26);
  const safeCompany = truncateText(String(companyName || 'Company Workspace').toUpperCase(), 32);
  const safeSite = truncateText(String(site?.name || 'Corporate HQ'), 26);
  const safeIqama = String(worker?.iqamaId || 'N/A');

  const innerHeaderBorder = {
    top: { style: BorderStyle.SINGLE, size: 12, color: 'F59E0B' },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: '334155' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
  };

  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
  };

  const cardInnerTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    rows: [
      // Band 1: Company Header
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            columnSpan: 2,
            borders: innerHeaderBorder,
            shading: { fill: '0F172A', type: ShadingType.CLEAR },
            margins: { top: 100, bottom: 90, left: 120, right: 120 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 20 },
                children: [
                  new TextRun({
                    text: safeCompany,
                    bold: true,
                    color: 'FBBF24',
                    size: 20,
                    font: 'Calibri'
                  })
                ]
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: 'WORKFORCE DIGITAL ATTENDANCE PASS',
                    bold: true,
                    color: 'CBD5E1',
                    size: 13,
                    font: 'Calibri'
                  })
                ]
              })
            ]
          })
        ]
      }),
      // Band 2: Worker Photo + Identity
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: 30, type: WidthType.PERCENTAGE },
            borders: noBorder,
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 120, bottom: 80, left: 120, right: 60 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new ImageRun({
                    type: 'png',
                    data: avatarBytes,
                    transformation: { width: 78, height: 78 }
                  })
                ]
              })
            ]
          }),
          new TableCell({
            width: { size: 70, type: WidthType.PERCENTAGE },
            borders: noBorder,
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 110, bottom: 80, left: 40, right: 120 },
            children: [
              new Paragraph({
                spacing: { after: 30 },
                children: [
                  new TextRun({
                    text: safeName,
                    bold: true,
                    color: '0F172A',
                    size: 24,
                    font: 'Calibri'
                  })
                ]
              }),
              new Paragraph({
                spacing: { after: 30 },
                children: [
                  new TextRun({
                    text: safeRole,
                    bold: true,
                    color: '4338CA',
                    size: 18,
                    font: 'Calibri'
                  })
                ]
              }),
              new Paragraph({
                spacing: { after: 20 },
                children: [
                  new TextRun({
                    text: `Site: ${safeSite}`,
                    color: '334155',
                    size: 16,
                    font: 'Calibri'
                  })
                ]
              }),
              new Paragraph({
                children: [
                  new TextRun({
                    text: `ID: ${safeId}`,
                    bold: true,
                    color: '0F172A',
                    size: 15,
                    font: 'Courier New'
                  })
                ]
              })
            ]
          })
        ]
      }),
      // Band 3: Scannable QR Code
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            columnSpan: 2,
            borders: {
              top: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
              left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
              right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
            },
            shading: { fill: 'F8FAFC', type: ShadingType.CLEAR },
            margins: { top: 100, bottom: 100, left: 80, right: 80 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 40 },
                children: [
                  new ImageRun({
                    type: 'png',
                    data: qrBytes,
                    transformation: { width: 175, height: 175 }
                  })
                ]
              }),
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: 'Scan IN / OUT at Site Checkpoint',
                    bold: true,
                    color: '475569',
                    size: 14,
                    font: 'Calibri'
                  })
                ]
              })
            ]
          })
        ]
      }),
      // Band 4: Footer Meta Strip
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            columnSpan: 2,
            borders: noBorder,
            shading: { fill: 'FFFFFF', type: ShadingType.CLEAR },
            margins: { top: 70, bottom: 70, left: 120, right: 120 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `Iqama: ${safeIqama}   •   Role: ${String(worker?.role || 'Labor')}   •   Issued: ${issuedDate}`,
                    color: '64748B',
                    size: 14,
                    font: 'Calibri'
                  })
                ]
              })
            ]
          })
        ]
      })
    ]
  });

  // Outer dashed cut-guide border cell (2 columns per A4 sheet, 2 rows per page = 4 badges/page)
  return new TableCell({
    width: { size: 50, type: WidthType.PERCENTAGE },
    verticalAlign: VerticalAlign.TOP,
    borders: {
      top: { style: BorderStyle.DASHED, size: 6, color: '94A3B8' },
      bottom: { style: BorderStyle.DASHED, size: 6, color: '94A3B8' },
      left: { style: BorderStyle.DASHED, size: 6, color: '94A3B8' },
      right: { style: BorderStyle.DASHED, size: 6, color: '94A3B8' }
    },
    margins: { top: 100, bottom: 100, left: 100, right: 100 },
    children: [cardInnerTable]
  });
}

function buildEmptyBadgeSlotCell(): TableCell {
  return new TableCell({
    width: { size: 50, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
    },
    children: [new Paragraph({ children: [] })]
  });
}

export async function generateBulkDigitalPassesDocx(params: {
  workers: User[];
  sites: Site[];
  companyName?: string;
  onProgress?: (done: number, total: number) => void;
}): Promise<Blob> {
  const { workers, sites, onProgress } = params;
  const safeCompanyName = String(params.companyName || '').trim() || 'Company Workspace';
  const issuedDate = new Date().toISOString().split('T')[0];

  if (!workers.length) {
    throw new Error('No workers selected or available to export.');
  }

  // Pre-build photo + QR PNG bytes for every worker
  const cardDataList: Array<{
    worker: User;
    site?: Site;
    avatarBytes: Uint8Array;
    qrBytes: Uint8Array;
  }> = [];

  for (let i = 0; i < workers.length; i++) {
    const worker = workers[i];
    const site = sites.find((s) => s.id === worker.siteId);
    const [avatarUrl, qrUrl] = await Promise.all([
      resolveWorkerAvatarPngDataUrl(worker.avatar, worker.name || 'Worker', 220),
      generateWorkerQrDataUrl(worker, site, 360)
    ]);
    cardDataList.push({
      worker,
      site,
      avatarBytes: dataUrlToUint8Array(avatarUrl),
      qrBytes: dataUrlToUint8Array(qrUrl)
    });
    if (onProgress) onProgress(i + 1, workers.length);
  }

  // Chunk into A4 pages of 4 cards (2 columns × 2 rows) with page-break safety
  const pageChildren: Array<Paragraph | Table> = [];
  const CARDS_PER_PAGE = 4;

  for (let pageStart = 0; pageStart < cardDataList.length; pageStart += CARDS_PER_PAGE) {
    if (pageStart > 0) {
      pageChildren.push(
        new Paragraph({
          children: [new PageBreak()]
        })
      );
    }

    const pageSlice = cardDataList.slice(pageStart, pageStart + CARDS_PER_PAGE);
    const pageNumber = Math.floor(pageStart / CARDS_PER_PAGE) + 1;
    const totalPages = Math.ceil(cardDataList.length / CARDS_PER_PAGE);

    pageChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 120 },
        children: [
          new TextRun({
            text: `${safeCompanyName} — Digital Attendance Passes (Sheet ${pageNumber} of ${totalPages})`,
            bold: true,
            color: '334155',
            size: 18,
            font: 'Calibri'
          }),
          new TextRun({
            text: '   •   Cut along dashed borders',
            color: '94A3B8',
            size: 15,
            font: 'Calibri'
          })
        ]
      })
    );

    const rows: TableRow[] = [];
    for (let r = 0; r < pageSlice.length; r += 2) {
      const leftItem = pageSlice[r];
      const rightItem = pageSlice[r + 1];

      const leftCell = buildPassBadgeCardCell({
        worker: leftItem.worker,
        site: leftItem.site,
        companyName: safeCompanyName,
        avatarBytes: leftItem.avatarBytes,
        qrBytes: leftItem.qrBytes,
        issuedDate
      });

      const rightCell = rightItem
        ? buildPassBadgeCardCell({
            worker: rightItem.worker,
            site: rightItem.site,
            companyName: safeCompanyName,
            avatarBytes: rightItem.avatarBytes,
            qrBytes: rightItem.qrBytes,
            issuedDate
          })
        : buildEmptyBadgeSlotCell();

      rows.push(
        new TableRow({
          cantSplit: true,
          height: { value: 6400, rule: HeightRule.ATLEAST },
          children: [leftCell, rightCell]
        })
      );
    }

    pageChildren.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        layout: TableLayoutType.FIXED,
        borders: {
          top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
          bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
          left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
          right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
          insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
          insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
        },
        rows
      })
    );
  }

  const doc = new Document({
    creator: safeCompanyName,
    title: `${safeCompanyName} — Worker Digital Passes`,
    description: 'Printable sheet of workforce QR Digital Attendance Passes (4 badges per A4 page).',
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906, // A4 width in twips (210mm)
              height: 16838 // A4 height in twips (297mm)
            },
            margin: {
              top: 420,
              right: 420,
              bottom: 420,
              left: 420
            }
          }
        },
        children: pageChildren
      }
    ]
  });

  return Packer.toBlob(doc);
}

export function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
