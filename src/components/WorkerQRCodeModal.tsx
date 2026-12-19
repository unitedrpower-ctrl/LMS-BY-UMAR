import React, { useEffect, useState, useRef, Component, ErrorInfo, ReactNode } from 'react';
import QRCode from 'qrcode';
import { User, Site } from '../types';
import { UserAvatar } from './UserAvatar';
import { 
  X, 
  Download, 
  Printer, 
  Copy, 
  Check, 
  QrCode, 
  HardHat, 
  Building2, 
  ShieldCheck, 
  Sparkles,
  AlertTriangle
} from 'lucide-react';

interface WorkerQRCodeModalProps {
  worker: User;
  site?: Site;
  companyName?: string;
  onClose: () => void;
}

interface QRBadgeErrorBoundaryProps {
  workerName?: string;
  workerId?: string;
  onClose: () => void;
  children: ReactNode;
}

interface QRBadgeErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class QRBadgeErrorBoundary extends Component<QRBadgeErrorBoundaryProps, QRBadgeErrorBoundaryState> {
  declare props: Readonly<QRBadgeErrorBoundaryProps>;
  declare state: QRBadgeErrorBoundaryState;

  constructor(props: QRBadgeErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): QRBadgeErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected error while rendering QR Badge.'
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[QRBadgeErrorBoundary] Caught rendering error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-rose-200 rounded-3xl w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-rose-600">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="text-base font-black">QR Badge Renderer Fallback</h3>
              </div>
              <button
                type="button"
                onClick={this.props.onClose}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 space-y-1">
              <p className="font-bold">Could not render QR Badge graphics safely.</p>
              <p className="text-[11px] font-mono break-words">{this.state.errorMessage}</p>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 space-y-1">
              <div><strong>Worker:</strong> {this.props.workerName || 'Unknown Worker'}</div>
              <div><strong>Worker ID:</strong> <code className="font-mono">{this.props.workerId || 'N/A'}</code></div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={this.props.onClose}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs cursor-pointer"
              >
                Close Safely
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const WorkerQRCodeModalContent: React.FC<WorkerQRCodeModalProps> = ({
  worker,
  site,
  companyName = 'AL-BAWANI CONTRACTING CO.',
  onClose
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrError, setQrError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<boolean>(false);
  const [copiedToken, setCopiedToken] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(true);
  const badgeCardRef = useRef<HTMLDivElement>(null);

  // Defensive normalized fields to prevent undefined/NaN crashes
  const safeWorkerId = String(worker?.id || 'UNKNOWN-ID');
  const safeWorkerName = String(worker?.name || 'Unnamed Worker');
  const safeWorkerRole = String(worker?.role || 'Labor');
  const safeDesignation = String(worker?.designation || safeWorkerRole);
  const safeDailyRate = Number.isFinite(Number(worker?.dailyRate)) ? Number(worker?.dailyRate) : 0;
  const safeIqamaId = String(worker?.iqamaId || '');
  const safeSiteId = String(worker?.siteId || site?.id || '');
  const safeSiteName = String(site?.name || 'Corporate HQ');
  const safeSiteLocation = String(site?.location || 'Head Office');
  const safeCompanyName = String(companyName || 'LMS ENTERPRISE');

  // Structured QR payload containing worker identity and attendance authentication info
  const qrPayload = React.useMemo(() => JSON.stringify({
    type: 'WORKER_ATTENDANCE_QR',
    version: '1.0',
    userId: safeWorkerId,
    name: safeWorkerName,
    role: safeWorkerRole,
    siteId: safeSiteId,
    iqamaId: safeIqamaId,
    companyId: String(worker?.companyId || ''),
    generatedAt: new Date().toISOString().split('T')[0]
  }), [safeWorkerId, safeWorkerName, safeWorkerRole, safeSiteId, safeIqamaId, worker?.companyId]);

  useEffect(() => {
    let isMounted = true;
    setIsGenerating(true);
    setQrError(null);

    try {
      QRCode.toDataURL(qrPayload, {
        width: 400,
        margin: 2,
        errorCorrectionLevel: 'H',
        color: {
          dark: '#0f172a',
          light: '#ffffff'
        }
      })
        .then((url) => {
          if (isMounted) {
            setQrDataUrl(url);
            setIsGenerating(false);
          }
        })
        .catch((err) => {
          console.error('Failed to generate QR code:', err);
          if (isMounted) {
            setQrError(err?.message || 'Unable to generate QR graphic.');
            setIsGenerating(false);
          }
        });
    } catch (err: any) {
      if (isMounted) {
        setQrError(err?.message || 'Unable to initialize QR encoder.');
        setIsGenerating(false);
      }
    }

    return () => {
      isMounted = false;
    };
  }, [qrPayload]);

  // Close on Escape key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopyId = async () => {
    const ok = await copyTextSafely(safeWorkerId);
    if (ok) {
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2500);
    }
  };

  const handleCopyPayload = async () => {
    const ok = await copyTextSafely(qrPayload);
    if (ok) {
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2500);
    }
  };

  const handleDownloadBadge = () => {
    if (!qrDataUrl) return;

    try {
      const canvas = document.createElement('canvas');
      const width = 600;
      const height = 900;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
      bgGrad.addColorStop(0, '#0f172a');
      bgGrad.addColorStop(0.25, '#1e293b');
      bgGrad.addColorStop(1, '#0f172a');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);

      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(0, 0, width, 12);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(safeCompanyName.toUpperCase(), width / 2, 54);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '14px system-ui, sans-serif';
      ctx.fillText('OFFICIAL WORKFORCE ATTENDANCE BADGE', width / 2, 80);

      ctx.fillStyle = '#ffffff';
      roundRect(ctx, 40, 110, 520, 740, 24);
      ctx.fill();

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.fillText(safeWorkerName, width / 2, 170);

      ctx.fillStyle = '#4f46e5';
      ctx.font = 'bold 16px system-ui, sans-serif';
      ctx.fillText(
        `${safeDesignation.toUpperCase()} • ${safeSiteName}`,
        width / 2,
        200
      );

      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(70, 225);
      ctx.lineTo(530, 225);
      ctx.stroke();

      const qrImage = new Image();
      qrImage.crossOrigin = 'anonymous';
      qrImage.onload = () => {
        try {
          ctx.drawImage(qrImage, 130, 250, 340, 340);

          ctx.fillStyle = '#64748b';
          ctx.font = '13px system-ui, sans-serif';
          ctx.textAlign = 'left';

          const leftX = 80;
          const rightX = 330;
          let y = 630;

          ctx.fillText('WORKER ID:', leftX, y);
          ctx.fillText('IQAMA / ID:', rightX, y);
          y += 22;
          ctx.fillStyle = '#0f172a';
          ctx.font = 'bold 16px system-ui, sans-serif';
          ctx.fillText(safeWorkerId, leftX, y);
          ctx.fillText(safeIqamaId || 'N/A', rightX, y);

          y += 40;
          ctx.fillStyle = '#64748b';
          ctx.font = '13px system-ui, sans-serif';
          ctx.fillText('DAILY WAGE RATE:', leftX, y);
          ctx.fillText('ISSUED DATE:', rightX, y);
          y += 22;
          ctx.fillStyle = '#0f172a';
          ctx.font = 'bold 16px system-ui, sans-serif';
          ctx.fillText(`SAR ${safeDailyRate.toFixed(2)} / Day`, leftX, y);
          ctx.fillText(new Date().toISOString().split('T')[0], rightX, y);

          ctx.fillStyle = '#94a3b8';
          ctx.font = '11px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(
            'Scan this badge at site checkpoints or mobile supervisor camera.',
            width / 2,
            810
          );

          const link = document.createElement('a');
          link.download = `${safeWorkerName.replace(/\s+/g, '_')}_QR_Badge.png`;
          link.href = canvas.toDataURL('image/png');
          link.click();
        } catch (drawErr) {
          console.error('Canvas draw error during badge download:', drawErr);
        }
      };
      qrImage.src = qrDataUrl;
    } catch (err) {
      console.error('Failed to export QR Badge PNG:', err);
    }
  };

  const handlePrint = () => {
    try {
      window.print();
    } catch (err) {
      console.error('Print trigger error:', err);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200 my-auto">
        {/* Modal Header */}
        <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 text-white p-5 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-amber-500/20 text-amber-400 rounded-xl border border-amber-500/30">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold tracking-tight">
                Worker Attendance QR Badge
              </h3>
              <p className="text-xs text-slate-400">
                بطاقة الحضور والإنصراف الذكية للعامل
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body & Printable Badge */}
        <div className="p-6 space-y-5">
          {/* Printable Badge Container */}
          <div
            ref={badgeCardRef}
            className="bg-gradient-to-b from-slate-900 to-slate-950 text-white rounded-2xl p-6 shadow-xl border border-slate-800 relative overflow-hidden"
          >
            <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-amber-400 via-amber-500 to-indigo-500" />

            {/* Badge Top Header */}
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-4">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-amber-500 text-slate-950 rounded-lg">
                  <HardHat className="w-4 h-4 font-bold" />
                </div>
                <div>
                  <div className="text-[11px] font-black tracking-wider text-amber-400 uppercase">
                    {safeCompanyName}
                  </div>
                  <div className="text-[10px] text-slate-400 tracking-wide">
                    WORKFORCE DIGITAL PASS
                  </div>
                </div>
              </div>
              <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded-full text-[10px] font-extrabold uppercase flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                {worker?.status || 'Active'}
              </span>
            </div>

            {/* Worker Identity Row */}
            <div className="mt-4 flex items-center gap-4">
              <UserAvatar
                src={worker?.avatar}
                name={safeWorkerName}
                className="w-16 h-16 rounded-2xl object-cover border-2 border-indigo-500/50 shadow-md flex-shrink-0"
              />
              <div className="min-w-0">
                <h4 className="text-lg font-black text-white truncate">
                  {safeWorkerName}
                </h4>
                <div className="text-xs text-indigo-300 font-semibold flex items-center gap-1.5 mt-0.5">
                  <span>{safeDesignation}</span>
                  <span className="text-slate-500">•</span>
                  <span className="text-slate-300 truncate">
                    {safeSiteName}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-1 flex items-center gap-2 flex-wrap">
                  <span>ID: <strong className="text-slate-200">{safeWorkerId}</strong></span>
                  {safeIqamaId && (
                    <span>Iqama: <strong className="text-slate-200">{safeIqamaId}</strong></span>
                  )}
                </div>
              </div>
            </div>

            {/* QR Code Graphic Frame */}
            <div className="mt-5 bg-white rounded-2xl p-4 shadow-inner flex flex-col items-center justify-center">
              {isGenerating ? (
                <div className="w-56 h-56 flex flex-col items-center justify-center text-slate-400 gap-2">
                  <div className="w-8 h-8 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin" />
                  <span className="text-xs font-semibold">Generating QR Code...</span>
                </div>
              ) : qrDataUrl ? (
                <div className="relative group flex flex-col items-center">
                  <img
                    src={qrDataUrl}
                    alt={`Attendance QR for ${safeWorkerName}`}
                    className="w-56 h-56 object-contain rounded-lg"
                  />
                  <div className="mt-2 text-center text-[11px] font-bold text-slate-700 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Scan In / Scan Out with Mobile Camera</span>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-rose-600 py-8 text-center space-y-1">
                  <div className="font-bold">Failed to generate QR code</div>
                  {qrError && <div className="text-[11px] text-rose-500">{qrError}</div>}
                </div>
              )}
            </div>

            {/* Bottom Meta Badges */}
            <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1 text-slate-400">
                <Building2 className="w-3.5 h-3.5 text-slate-500" />
                {safeSiteLocation}
              </span>
              <span className="font-mono text-emerald-400 font-bold">
                Rate: SAR {safeDailyRate.toFixed(2)}/day
              </span>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            <button
              type="button"
              onClick={handleDownloadBadge}
              disabled={isGenerating || !qrDataUrl}
              className="py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all shadow-sm cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="py-2.5 px-3 bg-slate-900 hover:bg-slate-800 active:bg-slate-950 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all shadow-sm cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Print</span>
            </button>

            <button
              type="button"
              onClick={handleCopyId}
              className="py-2.5 px-3 bg-emerald-50 hover:bg-emerald-100 active:bg-emerald-200 text-emerald-900 border border-emerald-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
            >
              {copiedId ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600" />
                  <span>ID Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-emerald-700" />
                  <span>Copy ID</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleCopyPayload}
              className="py-2.5 px-3 bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-slate-800 border border-slate-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
            >
              {copiedToken ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600" />
                  <span className="text-emerald-700">Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-slate-600" />
                  <span>Copy QR</span>
                </>
              )}
            </button>
          </div>

          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-[11px] text-amber-800 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">Instructions for Supervisor / Worker:</span>
              <p className="text-amber-700 mt-0.5">
                Workers can save this badge on their smartphone or keep a printed copy. Supervisors can scan it from <strong>Dashboard &gt; Scan QR</strong> to log Check-In / Check-Out attendance instantly.
              </p>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const WorkerQRCodeModal: React.FC<WorkerQRCodeModalProps> = (props) => {
  return (
    <QRBadgeErrorBoundary
      workerName={props.worker?.name}
      workerId={props.worker?.id}
      onClose={props.onClose}
    >
      <WorkerQRCodeModalContent {...props} />
    </QRBadgeErrorBoundary>
  );
};

// Canvas helper to draw rounded rectangle
function roundRect(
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
