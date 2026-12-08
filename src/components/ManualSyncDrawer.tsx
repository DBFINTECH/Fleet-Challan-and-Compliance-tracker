import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  ExternalLink,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { getStatePortalUrl } from '../data/initialFleet.ts';
import type {
  ApiSathiStatus,
  ChallanRecord,
  ChallanStatus,
  EchallanAppStatus,
  FetchProviderId,
  FleetApiResponse,
  PortalId,
  PortalInfo,
  Vehicle,
} from '../types/fleet.ts';
import { copyToClipboard, getLast5 } from '../utils/format.ts';
import { EchallanAppPanel } from './EchallanAppPanel.tsx';

interface ManualSyncDrawerProps {
  vehicle: Vehicle | null;
  existingChallans: ChallanRecord[];
  portals: PortalInfo[];
  echallanAppStatus: EchallanAppStatus;
  apiSathiStatus: ApiSathiStatus;
  fetchProvider: FetchProviderId;
  onChangeFetchProvider: (provider: FetchProviderId) => void;
  onClose: () => void;
  onPayChallans: (challans: ChallanRecord[]) => void;
  onOtpSynced: (payload: FleetApiResponse, message: string) => void;
  onFleetStateUpdated: (payload: FleetApiResponse, notice?: { kind: 'success' | 'info' | 'error'; text: string }) => void;
  onSyncSave: (
    regNo: string,
    payload: {
      portalsChecked: PortalId[];
      replaceSeeded: boolean;
      challans: Array<{
        challanNo: string;
        portalId: PortalId;
        category: 'traffic' | 'rto' | 'overload' | 'court';
        offense: string;
        section: string;
        location: string;
        issuedDate: string;
        dueDate: string;
        amount: number;
        status: ChallanStatus;
      }>;
    },
  ) => Promise<void>;
}

interface DraftChallanRow {
  localId: string;
  challanNo: string;
  portalId: PortalId;
  category: 'traffic' | 'rto' | 'overload' | 'court';
  offense: string;
  section: string;
  location: string;
  issuedDate: string;
  amount: string;
  status: ChallanStatus;
}

type OtpStage = 'idle' | 'starting' | 'captcha_ready' | 'sending_otp' | 'otp_sent' | 'verifying' | 'geo_blocked';

function makeEmptyRow(defaultPortal: PortalId = 'parivahan_echallan'): DraftChallanRow {
  return {
    localId: `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    challanNo: '',
    portalId: defaultPortal,
    category: 'traffic',
    offense: '',
    section: 'MV Act',
    location: '',
    issuedDate: new Date().toISOString().slice(0, 10),
    amount: '',
    status: 'unpaid',
  };
}

function normalizeDateToIso(raw: string): string {
  const cleaned = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;
  const dmy = cleaned.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    const yyyy = dmy[3];
    return `${yyyy}-${mm}-${dd}`;
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Deterministic parser for text copied directly from Parivahan e-Challan,
 * Virtual Courts, MahaTraffic, Gujarat e-Challan, Telangana Police, or Excel tables.
 */
function parsePortalText(rawText: string, defaultPortal: PortalId): DraftChallanRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const extracted: DraftChallanRow[] = [];
  const seenNos = new Set<string>();

  const challanRegex = /\b((?:MP|RJ|MH|GJ|DL|UP|HR|PB|KA|TN|TS|TG|AP|KL|WB|BR|CG|OD|OR|JH|UK|HP|AS|GA|JK|CH|PY|NL|VC|NHAI)[A-Z0-9/-]{6,26})\b/i;
  const dateRegex = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4})\b/;
  const amountRegex = /(?:₹|Rs\.?|INR)?\s*(\d{2,3}(?:,\d{2,3})*|\d{3,6})(?:\.\d{1,2})?\b/g;

  for (const line of lines) {
    const chMatch = line.match(challanRegex);
    if (!chMatch) continue;

    const challanNo = chMatch[1].toUpperCase();
    if (/^[A-Z]{2}-\d{2}-[A-Z]{1,3}-\d{3,4}$/.test(challanNo)) continue;
    if (seenNos.has(challanNo)) continue;
    seenNos.add(challanNo);

    const dateMatch = line.match(dateRegex);
    const issuedDate = dateMatch ? normalizeDateToIso(dateMatch[1]) : new Date().toISOString().slice(0, 10);

    const lineWithoutIds = line
      .replace(challanNo, ' ')
      .replace(dateMatch ? dateMatch[0] : '', ' ');
    let detectedAmount = 0;
    let m: RegExpExecArray | null;
    amountRegex.lastIndex = 0;
    while ((m = amountRegex.exec(lineWithoutIds)) !== null) {
      const val = Number(m[1].replace(/,/g, ''));
      if (val >= 100 && val <= 500000 && !(val >= 2010 && val <= 2035)) {
        detectedAmount = val;
        break;
      }
    }

    const lower = line.toLowerCase();
    const status: ChallanStatus =
      lower.includes('paid') || lower.includes('disposed') || lower.includes('settled')
        ? 'paid'
        : lower.includes('court') || challanNo.startsWith('VC')
          ? 'court'
          : 'unpaid';

    const portalId: PortalId =
      status === 'court'
        ? 'virtual_courts'
        : challanNo.startsWith('MH')
          ? 'mh_mahatraffic'
          : challanNo.startsWith('GJ')
            ? 'gj_echallan'
            : challanNo.startsWith('DL')
              ? 'dl_traffic'
              : challanNo.startsWith('TS') || challanNo.startsWith('TG')
                ? 'ts_echallan'
                : defaultPortal;

    const cols = line.includes('\t') ? line.split('\t').map((c) => c.trim()).filter(Boolean) : [];
    const guessedOffense =
      cols.find(
        (c) =>
          c.length > 8 &&
          !c.toUpperCase().includes(challanNo) &&
          !dateRegex.test(c) &&
          !/^\d+$/.test(c.replace(/[,₹Rs.\s]/g, '')),
      ) || 'Traffic / RTO Violation (Synced from Portal)';

    extracted.push({
      localId: `ext-${challanNo}`,
      challanNo,
      portalId,
      category: status === 'court' ? 'court' : 'traffic',
      offense: guessedOffense.slice(0, 200),
      section: 'MV Act',
      location: '',
      issuedDate,
      amount: detectedAmount > 0 ? String(detectedAmount) : '',
      status,
    });
  }

  return extracted;
}

export function ManualSyncDrawer({
  vehicle,
  existingChallans,
  portals,
  echallanAppStatus,
  apiSathiStatus,
  fetchProvider,
  onChangeFetchProvider,
  onClose,
  onPayChallans,
  onOtpSynced,
  onFleetStateUpdated,
  onSyncSave,
}: ManualSyncDrawerProps) {
  const [modeTab, setModeTab] = useState<'echallan_app' | 'otp' | 'form' | 'paste'>('echallan_app');
  const [rows, setRows] = useState<DraftChallanRow[]>([makeEmptyRow()]);
  const [pasteText, setPasteText] = useState('');
  const [replaceSeeded, setReplaceSeeded] = useState(true);
  const [checkedPortals, setCheckedPortals] = useState<PortalId[]>(['parivahan_echallan', 'virtual_courts']);
  const [copied, setCopied] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parseMessage, setParseMessage] = useState<string | null>(null);

  // OTP session state
  const [otpStage, setOtpStage] = useState<OtpStage>('idle');
  const [idType, setIdType] = useState<'chassis' | 'engine'>('chassis');
  const [last5Input, setLast5Input] = useState('');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [captchaDataUrl, setCaptchaDataUrl] = useState<string | null>(null);
  const [requiresCaptcha, setRequiresCaptcha] = useState(false);
  const [captchaInput, setCaptchaInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [otpMessage, setOtpMessage] = useState<string | null>(null);
  const [maskedMobile, setMaskedMobile] = useState<string | null>(null);
  const [geoBlockReason, setGeoBlockReason] = useState<string | null>(null);

  useEffect(() => {
    if (!vehicle) return;
    setModeTab('echallan_app');
    setRows([makeEmptyRow('parivahan_echallan')]);
    setPasteText('');
    setError(null);
    setParseMessage(null);
    setCheckedPortals(['parivahan_echallan', 'virtual_courts']);

    const defaultType: 'chassis' | 'engine' = vehicle.chassisNo ? 'chassis' : 'engine';
    setIdType(defaultType);
    setLast5Input(
      defaultType === 'chassis' ? getLast5(vehicle.chassisNo) : getLast5(vehicle.engineNo),
    );
    setOtpStage('idle');
    setSessionId(null);
    setCaptchaDataUrl(null);
    setRequiresCaptcha(false);
    setCaptchaInput('');
    setOtpInput('');
    setOtpMessage(null);
    setMaskedMobile(null);
    setGeoBlockReason(null);
  }, [vehicle?.regNo]);

  if (!vehicle) return null;

  const statePortalUrl = getStatePortalUrl(vehicle.stateCode);
  const statePortalObj = portals.find(
    (p) => p.stateCode === vehicle.stateCode || p.relevantStates.includes(vehicle.stateCode),
  );

  const handleCopy = async (key: string, value: string) => {
    if (!value) return;
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopied(key);
      window.setTimeout(() => setCopied(null), 1500);
    }
  };

  const handleSwitchIdType = (nextType: 'chassis' | 'engine') => {
    setIdType(nextType);
    const val = nextType === 'chassis' ? getLast5(vehicle.chassisNo) : getLast5(vehicle.engineNo);
    setLast5Input(val);
  };

  const handleStartOtpSession = async () => {
    setError(null);
    setOtpMessage(null);
    setGeoBlockReason(null);
    setOtpStage('starting');

    try {
      const res = await fetch('/api/parivahan/session/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ regNo: vehicle.regNo }),
      });
      const json = (await res.json()) as {
        reachable?: boolean;
        sessionId?: string;
        captchaDataUrl?: string | null;
        requiresCaptcha?: boolean;
        message?: string;
        error?: string;
      };

      if (!res.ok) {
        setError(json.error || 'Could not start Parivahan OTP session.');
        setOtpStage('idle');
        return;
      }

      if (json.reachable && json.sessionId) {
        setSessionId(json.sessionId);
        setCaptchaDataUrl(json.captchaDataUrl || null);
        setRequiresCaptcha(Boolean(json.requiresCaptcha));
        setCaptchaInput('');
        setOtpInput('');
        setOtpStage('captcha_ready');
      } else {
        setGeoBlockReason(
          json.message ||
            'Parivahan e-Challan (NIC) blocks direct server connections from outside India.',
        );
        setOtpStage('geo_blocked');
      }
    } catch {
      setError('Unable to reach server to initialize Parivahan session.');
      setOtpStage('idle');
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setOtpMessage(null);

    const cleanedLast5 = last5Input.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,8}$/.test(cleanedLast5)) {
      setError('Enter the last 5 alphanumeric characters of Chassis or Engine.');
      return;
    }
    if (requiresCaptcha && !captchaInput.trim()) {
      setError('Enter the CAPTCHA characters shown in the image.');
      return;
    }
    if (!sessionId) {
      setError('Session expired. Start a fresh Parivahan OTP session.');
      setOtpStage('idle');
      return;
    }

    setOtpStage('sending_otp');
    try {
      const res = await fetch('/api/parivahan/session/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          regNo: vehicle.regNo,
          last5: cleanedLast5,
          idType,
          captcha: captchaInput.trim() || undefined,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        maskedMobile?: string;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setError(json.message || json.error || 'Could not trigger OTP on Parivahan.');
        setOtpStage('captcha_ready');
        return;
      }

      setMaskedMobile(json.maskedMobile || null);
      setOtpMessage(json.message || 'OTP sent to your Vahan-registered mobile number.');
      setOtpStage('otp_sent');
    } catch {
      setError('Network error while requesting OTP.');
      setOtpStage('captcha_ready');
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanedOtp = otpInput.trim();
    if (!/^\d{4,8}$/.test(cleanedOtp)) {
      setError('Enter the 4 to 8 digit numeric OTP received via SMS.');
      return;
    }
    if (!sessionId) {
      setError('Session expired. Start a fresh OTP session.');
      setOtpStage('idle');
      return;
    }

    setOtpStage('verifying');
    try {
      const res = await fetch('/api/parivahan/session/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          regNo: vehicle.regNo,
          otp: cleanedOtp,
        }),
      });
      const json = (await res.json()) as FleetApiResponse & {
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || 'OTP verification failed. Double-check the SMS code and try again.');
        setOtpStage('otp_sent');
        return;
      }

      onOtpSynced(json, json.message || `Live challans synced for ${vehicle.regNo} via OTP.`);
      onClose();
    } catch {
      setError('Network error while verifying OTP.');
      setOtpStage('otp_sent');
    }
  };

  const updateRow = (localId: string, patch: Partial<DraftChallanRow>) => {
    setRows((prev) => prev.map((r) => (r.localId === localId ? { ...r, ...patch } : r)));
  };

  const removeRow = (localId: string) => {
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.localId !== localId) : prev));
  };

  const handleExtractFromPaste = () => {
    setError(null);
    const extracted = parsePortalText(pasteText, 'parivahan_echallan');
    if (extracted.length === 0) {
      setParseMessage(
        'No standard Challan Numbers detected automatically. You can enter them directly in the Multi-Challan Entry tab.',
      );
      return;
    }
    setRows(extracted);
    setModeTab('form');
    setParseMessage(
      `Extracted ${extracted.length} challan${extracted.length > 1 ? 's' : ''} from pasted portal text. Verify amounts and click Save & Sync.`,
    );
  };

  const handleSaveRows = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const nonEmpty = rows.filter((r) => r.challanNo.trim().length > 0);
    if (nonEmpty.length === 0) {
      setError('Enter at least one Challan Number, or click "Verified Clear (0 Pending)" below.');
      return;
    }

    for (const r of nonEmpty) {
      const amt = Number(r.amount);
      if (!Number.isFinite(amt) || amt <= 0) {
        setError(`Enter a valid fine amount (₹) for challan ${r.challanNo.trim().toUpperCase()}.`);
        return;
      }
    }

    setSubmitting(true);
    try {
      await onSyncSave(vehicle.regNo, {
        portalsChecked: checkedPortals,
        replaceSeeded,
        challans: nonEmpty.map((r) => ({
          challanNo: r.challanNo.trim().toUpperCase(),
          portalId: r.portalId,
          category: r.category,
          offense: r.offense.trim() || 'Traffic / RTO Violation',
          section: r.section.trim() || 'MV Act',
          location: r.location.trim() || vehicle.rtoName,
          issuedDate: r.issuedDate,
          dueDate: r.issuedDate,
          amount: Math.round(Number(r.amount)),
          status: r.status,
        })),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save manual sync.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkVerifiedClear = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await onSyncSave(vehicle.regNo, {
        portalsChecked: checkedPortals,
        replaceSeeded: true,
        challans: [],
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to mark vehicle verified.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/45" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-sync-title"
        className="relative z-10 w-full max-w-2xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 id="manual-sync-title" className="font-display text-base font-semibold text-slate-900">
              Live API &amp; Portal Sync — <span className="font-mono">{vehicle.regNo}</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              #{vehicle.sno} · {vehicle.rtoName} · Currently {existingChallans.filter((c) => c.status !== 'paid').length} pending in app
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close OTP and manual sync drawer"
            className="p-2 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Quick Vehicle Identifiers Strip */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900">
                Vehicle Verification IDs (Parivahan &amp; State Portals)
              </h3>
              <div className="flex flex-wrap gap-1.5">
                <a
                  href="https://echallan.parivahan.gov.in/index/accused-challan"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-900 border border-blue-200 bg-blue-50/50 hover:bg-blue-50 rounded-md whitespace-nowrap shrink-0"
                >
                  <span>Parivahan</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
                <a
                  href="https://vcourts.gov.in/virtualcourt/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
                >
                  <span>Virtual Courts</span>
                  <ExternalLink className="h-3 w-3 text-slate-400" />
                </a>
                <a
                  href={statePortalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
                >
                  <span>{statePortalObj?.shortName || `${vehicle.stateCode} Portal`}</span>
                  <ExternalLink className="h-3 w-3 text-slate-400" />
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500">Reg. No.</p>
                  <p className="font-mono text-xs font-semibold text-slate-900 truncate tabular-nums">
                    {vehicle.regNo.replace(/-/g, '')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('reg', vehicle.regNo.replace(/-/g, ''))}
                  className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-100 cursor-pointer shrink-0 inline-flex items-center gap-1"
                >
                  {copied === 'reg' ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
                  <span>{copied === 'reg' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500">Chassis Last 5</p>
                  <p className="font-mono text-xs font-semibold text-slate-900 truncate tabular-nums">
                    {vehicle.chassisNo ? getLast5(vehicle.chassisNo) : 'Missing'}
                  </p>
                </div>
                {vehicle.chassisNo && (
                  <button
                    type="button"
                    onClick={() => handleCopy('chs', getLast5(vehicle.chassisNo))}
                    className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-100 cursor-pointer shrink-0 inline-flex items-center gap-1"
                  >
                    {copied === 'chs' ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
                    <span>{copied === 'chs' ? 'Copied' : 'Copy'}</span>
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500">Engine Last 5</p>
                  <p className="font-mono text-xs font-semibold text-slate-900 truncate tabular-nums">
                    {vehicle.engineNo ? getLast5(vehicle.engineNo) : 'Missing'}
                  </p>
                </div>
                {vehicle.engineNo && (
                  <button
                    type="button"
                    onClick={() => handleCopy('eng', getLast5(vehicle.engineNo))}
                    className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-100 cursor-pointer shrink-0 inline-flex items-center gap-1"
                  >
                    {copied === 'eng' ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
                    <span>{copied === 'eng' ? 'Copied' : 'Copy'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Sync Method Tabs */}
          <div className="space-y-4 pt-4 border-t border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setModeTab('echallan_app');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                    modeTab === 'echallan_app' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Live API (eChallan / API Sathi)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setModeTab('otp');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                    modeTab === 'otp' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>Fetch via OTP</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setModeTab('form');
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                    modeTab === 'form' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Multi-Challan ({rows.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setModeTab('paste');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                    modeTab === 'paste' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  <span>Paste</span>
                </button>
              </div>
            </div>

            {error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                {error}
              </div>
            )}

            {parseMessage && (
              <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900">
                {parseMessage}
              </div>
            )}

            {modeTab === 'echallan_app' && (
              <EchallanAppPanel
                defaultRcNumber={vehicle.regNo}
                vehicleRegNo={vehicle.regNo}
                echallanAppStatus={echallanAppStatus}
                apiSathiStatus={apiSathiStatus}
                fetchProvider={fetchProvider}
                onChangeFetchProvider={onChangeFetchProvider}
                existingChallans={existingChallans}
                onPayChallans={onPayChallans}
                onFleetStateUpdated={onFleetStateUpdated}
              />
            )}

            {modeTab === 'otp' && (
              <div className="space-y-4">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-900">
                        Parivahan e-Challan Mobile OTP Fetch
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Request a live SMS OTP on the Vahan RC-registered mobile number and pull all pending challans for <span className="font-mono text-slate-700">{vehicle.regNo}</span>.
                      </p>
                    </div>
                  </div>

                  {/* Verification ID Selector */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Verification ID Type
                      </label>
                      <div className="grid grid-cols-2 gap-1 p-1 bg-white border border-slate-200 rounded-md">
                        <button
                          type="button"
                          onClick={() => handleSwitchIdType('chassis')}
                          className={`py-1.5 text-xs font-medium rounded cursor-pointer ${
                            idType === 'chassis' ? 'bg-blue-900 text-white' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Chassis Last 5
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSwitchIdType('engine')}
                          className={`py-1.5 text-xs font-medium rounded cursor-pointer ${
                            idType === 'engine' ? 'bg-blue-900 text-white' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Engine Last 5
                        </button>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="otp-last5-input" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Last 5 Digits ({idType === 'chassis' ? 'Chassis' : 'Engine'})
                      </label>
                      <input
                        id="otp-last5-input"
                        type="text"
                        maxLength={8}
                        value={last5Input}
                        onChange={(e) => setLast5Input(e.target.value.toUpperCase())}
                        placeholder="e.g. 22551"
                        className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                      />
                    </div>
                  </div>

                  {/* Stage: Idle or Starting */}
                  {(otpStage === 'idle' || otpStage === 'starting') && (
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        disabled={otpStage === 'starting'}
                        onClick={handleStartOtpSession}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        <span>
                          {otpStage === 'starting'
                            ? 'Connecting to Parivahan...'
                            : 'Start Live Parivahan OTP Session'}
                        </span>
                      </button>

                      <a
                        href="https://echallan.parivahan.gov.in/index/accused-challan"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-900 hover:underline whitespace-nowrap shrink-0"
                      >
                        <span>Or open Parivahan directly in browser</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  )}

                  {/* Stage: CAPTCHA Ready / Sending OTP */}
                  {(otpStage === 'captcha_ready' || otpStage === 'sending_otp') && (
                    <form onSubmit={handleSendOtp} className="space-y-3 pt-3 border-t border-slate-200">
                      {requiresCaptcha && captchaDataUrl && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <label htmlFor="parivahan-captcha-input" className="text-[11px] font-medium text-slate-700">
                              Parivahan Security CAPTCHA
                            </label>
                            <button
                              type="button"
                              onClick={handleStartOtpSession}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-900 hover:underline cursor-pointer"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Refresh CAPTCHA</span>
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            <img
                              src={captchaDataUrl}
                              alt="Parivahan security CAPTCHA"
                              className="h-11 bg-white border border-slate-300 rounded px-2 py-1 object-contain"
                            />
                            <input
                              id="parivahan-captcha-input"
                              type="text"
                              required
                              value={captchaInput}
                              onChange={(e) => setCaptchaInput(e.target.value)}
                              placeholder="Enter CAPTCHA code"
                              className="flex-1 min-w-[160px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                            />
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="submit"
                          disabled={otpStage === 'sending_otp'}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          <span>
                            {otpStage === 'sending_otp'
                              ? 'Requesting SMS OTP...'
                              : 'Send OTP to Registered Mobile'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setOtpStage('idle')}
                          className="px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                        >
                          Reset
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Stage: OTP Sent / Verifying */}
                  {(otpStage === 'otp_sent' || otpStage === 'verifying') && (
                    <form onSubmit={handleVerifyOtp} className="space-y-3 pt-3 border-t border-slate-200">
                      <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
                        {otpMessage || 'OTP sent to the Vahan-registered mobile number.'}
                        {maskedMobile && (
                          <span className="font-mono font-semibold ml-1">({maskedMobile})</span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                        <div>
                          <label htmlFor="parivahan-sms-otp" className="block text-[11px] font-medium text-slate-700 mb-1">
                            Enter SMS OTP <span className="text-red-600">*</span>
                          </label>
                          <input
                            id="parivahan-sms-otp"
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            required
                            maxLength={8}
                            value={otpInput}
                            onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                            placeholder="6-digit OTP"
                            className="w-full px-3 py-2 text-sm font-mono tracking-[0.2em] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                          />
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="submit"
                            disabled={otpStage === 'verifying'}
                            className="flex-1 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
                          >
                            {otpStage === 'verifying'
                              ? 'Verifying & Fetching...'
                              : 'Verify OTP & Fetch Challans'}
                          </button>
                          <button
                            type="button"
                            onClick={handleStartOtpSession}
                            className="px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                          >
                            Resend
                          </button>
                        </div>
                      </div>
                    </form>
                  )}

                  {/* Stage: NIC Geo-Blocked Honest Fallback */}
                  {otpStage === 'geo_blocked' && (
                    <div className="space-y-4 pt-3 border-t border-slate-200">
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-2.5 text-xs text-amber-950">
                        <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                        <div className="space-y-1 leading-relaxed">
                          <p className="font-semibold text-amber-950">
                            Direct Server Connection Blocked by NIC Geo-Filter
                          </p>
                          <p className="text-amber-900">
                            {geoBlockReason}
                          </p>
                        </div>
                      </div>

                      <div className="p-3.5 bg-white border border-slate-200 rounded-lg space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h5 className="text-xs font-semibold text-slate-900">
                            2-Step Browser OTP Fetch (Works Immediately on Your Indian IP)
                          </h5>
                          <button
                            type="button"
                            onClick={handleStartOtpSession}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            <RefreshCw className="h-3 w-3" />
                            <span>Retry Server OTP</span>
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleCopy('reg-otp', vehicle.regNo.replace(/-/g, ''))}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                          >
                            {copied === 'reg-otp' ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3 text-slate-500" />}
                            <span>1. Copy {vehicle.regNo.replace(/-/g, '')}</span>
                          </button>

                          {last5Input && (
                            <button
                              type="button"
                              onClick={() => handleCopy('last5-otp', last5Input)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                            >
                              {copied === 'last5-otp' ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3 text-slate-500" />}
                              <span>2. Copy Last 5 ({last5Input})</span>
                            </button>
                          )}

                          <a
                            href="https://echallan.parivahan.gov.in/index/accused-challan"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0"
                          >
                            <span>3. Open Parivahan OTP Page</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>

                        <div className="space-y-2 pt-1">
                          <label htmlFor="otp-browser-paste" className="block text-[11px] font-medium text-slate-700">
                            4. After entering your SMS OTP on Parivahan, press <kbd className="font-mono px-1 py-0.5 bg-slate-100 border border-slate-200 rounded">Ctrl+A</kbd>, <kbd className="font-mono px-1 py-0.5 bg-slate-100 border border-slate-200 rounded">Ctrl+C</kbd> and paste the results below:
                          </label>
                          <textarea
                            id="otp-browser-paste"
                            rows={5}
                            value={pasteText}
                            onChange={(e) => setPasteText(e.target.value)}
                            placeholder={
                              'Paste the Parivahan OTP challan table here (all Challan Numbers, Dates, Fine Amounts & Statuses will be extracted automatically)...'
                            }
                            className="w-full p-2.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md focus:bg-white focus:outline-none focus:border-blue-700"
                          />
                          <div className="flex items-center justify-end">
                            <button
                              type="button"
                              disabled={!pasteText.trim()}
                              onClick={handleExtractFromPaste}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-50"
                            >
                              <ClipboardPaste className="h-3.5 w-3.5" />
                              <span>Extract &amp; Review Challans</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {modeTab === 'paste' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-600 leading-relaxed">
                  Select and copy the challan result table directly from Parivahan e-Challan, Virtual Courts, MahaTraffic, or any State Police portal, then paste it below. All detected Challan Numbers, Dates, Amounts, and Statuses will be extracted automatically.
                </p>
                <textarea
                  rows={8}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={
                    'Paste portal rows here, for example:\nMP13904260081421\t14-10-2026\tOverspeeding\t2000\tPending\nMP13904260091844\t02-11-2026\tNo Entry\t5000\tSent to Court\nRJ092600441109\t18-11-2026\tOverload\t12000\tPending'
                  }
                  className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:border-blue-700"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={!pasteText.trim()}
                    onClick={handleExtractFromPaste}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    <span>Extract Challans to Review</span>
                  </button>
                </div>
              </div>
            )}

            {modeTab === 'form' && (
              <form id="manual-sync-form" onSubmit={handleSaveRows} className="space-y-4">
                <div className="space-y-3">
                  {rows.map((row, idx) => (
                    <div
                      key={row.localId}
                      className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-lg space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-700">
                          Challan #{idx + 1}
                        </span>
                        {rows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeRow(row.localId)}
                            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Challan Number <span className="text-red-600">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={row.challanNo}
                            onChange={(e) => updateRow(row.localId, { challanNo: e.target.value })}
                            placeholder="e.g. MP13904260081421"
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Amount (₹) <span className="text-red-600">*</span>
                          </label>
                          <input
                            type="number"
                            required
                            min={1}
                            max={1000000}
                            value={row.amount}
                            onChange={(e) => updateRow(row.localId, { amount: e.target.value })}
                            placeholder="2000"
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Portal
                          </label>
                          <select
                            value={row.portalId}
                            onChange={(e) => updateRow(row.localId, { portalId: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                          >
                            {portals.map((p) => (
                              <option key={p.id} value={p.id}>
                                [{p.stateCode}] {p.shortName}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Issued Date
                          </label>
                          <input
                            type="date"
                            value={row.issuedDate}
                            onChange={(e) => updateRow(row.localId, { issuedDate: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Status
                          </label>
                          <select
                            value={row.status}
                            onChange={(e) =>
                              updateRow(row.localId, { status: e.target.value as ChallanStatus })
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                          >
                            <option value="unpaid">Unpaid</option>
                            <option value="court">Virtual Court</option>
                            <option value="paid">Already Paid</option>
                            <option value="disputed">Disputed</option>
                          </select>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Offense / Violation Details
                          </label>
                          <input
                            type="text"
                            value={row.offense}
                            onChange={(e) => updateRow(row.localId, { offense: e.target.value })}
                            placeholder="e.g. Overspeeding / Overload / No Entry / Tax Due"
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Location / State
                          </label>
                          <input
                            type="text"
                            value={row.location}
                            onChange={(e) => updateRow(row.localId, { location: e.target.value })}
                            placeholder="e.g. Ujjain / NH-52"
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-700"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setRows((prev) => [...prev, makeEmptyRow()])}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-900 border border-blue-200 bg-blue-50/50 hover:bg-blue-50 rounded-md cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Another Challan Row</span>
                  </button>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={replaceSeeded}
                      onChange={(e) => setReplaceSeeded(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-900"
                    />
                    <span>Clear any sample placeholder challans for this truck</span>
                  </label>
                </div>
              </form>
            )}
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={handleMarkVerifiedClear}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-white border border-emerald-300 hover:bg-emerald-50 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Verified Clear (0 Pending)</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            {modeTab === 'form' && (
              <button
                type="submit"
                form="manual-sync-form"
                disabled={submitting}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {submitting ? 'Syncing...' : `Save & Sync (${rows.filter((r) => r.challanNo.trim()).length || rows.length})`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
