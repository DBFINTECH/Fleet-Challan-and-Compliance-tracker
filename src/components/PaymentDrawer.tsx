import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardPaste,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FileCheck2,
  FileUp,
  Globe,
  GripVertical,
  HardDrive,
  Link2,
  Loader2,
  Puzzle,
  QrCode,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Smartphone,
  Terminal,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import type {
  ChallanRecord,
  FleetApiResponse,
  PaymentMode,
  PaymentTransaction,
  PortalInfo,
  Vehicle,
} from '../types/fleet.ts';
import { copyToClipboard, formatInr } from '../utils/format.ts';
import {
  buildAutoFillPortalUrl,
  buildPortalAutoFillScript,
  buildPortalBookmarkletHref,
  extractAutoFillPayload,
  resolveRelevantPaymentPortals,
  stageAutoPayForExtension,
} from '../utils/portalAutoPay.ts';

const EXPECTED_EXT_VERSION = '2.6.0';

function triggerBrowserFileDownload(url: string): void {
  if (typeof document === 'undefined' || !url) return;
  const a = document.createElement('a');
  a.href = url;
  a.setAttribute('download', '');
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    try {
      document.body.removeChild(a);
    } catch {
      // ignore
    }
  }, 500);
}

interface PaymentDrawerProps {
  challans: ChallanRecord[];
  allChallans?: ChallanRecord[];
  payments?: PaymentTransaction[];
  vehicles: Vehicle[];
  portals: PortalInfo[];
  onClose: () => void;
  onConfirmPayment: (payload: {
    challanIds: string[];
    mode: PaymentMode;
    referenceNo: string;
    remarks: string;
    paidAmountOverride?: number;
    originalReceiptDataUrl?: string;
  }) => Promise<PaymentTransaction>;
  onStateSync?: (payload: Partial<FleetApiResponse>, message?: string) => void;
  onCheckVehicleLive?: (regNo: string) => Promise<string | void>;
}

const PAYMENT_MODES: PaymentMode[] = [
  'Parivahan e-Challan Gateway',
  'Virtual Court e-Pay',
  'State Traffic Portal Gateway',
  'Vahan RTO Portal',
  'UPI Direct QR / Link',
  'UPI / Bharat BillPay',
  'NEFT / RTGS Treasury',
  'Lok Adalat Settlement',
  'RTO Counter Cash/DD',
];

function resolveNetPrice(ch: ChallanRecord): number {
  if (typeof ch.echallanPrice === 'number' && Number.isFinite(ch.echallanPrice)) {
    return ch.echallanPrice;
  }
  return ch.amount;
}

export function PaymentDrawer({
  challans,
  allChallans,
  payments,
  vehicles,
  portals,
  onClose,
  onConfirmPayment,
  onStateSync,
  onCheckVehicleLive,
}: PaymentDrawerProps) {
  const portalOptions = useMemo(
    () => resolveRelevantPaymentPortals(challans, portals, vehicles),
    [challans, portals, vehicles],
  );
  const primaryPortal = portalOptions[0] || null;
  const defaultMode: PaymentMode = primaryPortal?.paymentMode || 'Parivahan e-Challan Gateway';
  const defaultTotal = challans.reduce((sum, c) => sum + resolveNetPrice(c), 0);

  const [mode, setMode] = useState<PaymentMode>(defaultMode);
  const [settledAmount, setSettledAmount] = useState<string>(String(defaultTotal));
  const [upiVpa, setUpiVpa] = useState<string>('echallan@sbi');
  const [showUpiDirect, setShowUpiDirect] = useState<boolean>(false);
  const [portalLaunched, setPortalLaunched] = useState<boolean>(false);
  const [launchFeedback, setLaunchFeedback] = useState<string | null>(null);
  const [launchingDesktop, setLaunchingDesktop] = useState<boolean>(false);
  const [extVersion, setExtVersion] = useState<string | null>(null);
  const [referenceNo, setReferenceNo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [scanningReceipt, setScanningReceipt] = useState(false);
  const [checkingLiveStatus, setCheckingLiveStatus] = useState(false);
  const [autoVerifyEnabled, setAutoVerifyEnabled] = useState<boolean>(true);
  const [autoVerifyNote, setAutoVerifyNote] = useState<string | null>(null);
  const [receiptScanNote, setReceiptScanNote] = useState<string | null>(null);
  const [autoSyncedNote, setAutoSyncedNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [completedTx, setCompletedTx] = useState<PaymentTransaction | null>(null);
  const [autoDownloadReceipt, setAutoDownloadReceipt] = useState<boolean>(true);
  const [autoDownloadedTxId, setAutoDownloadedTxId] = useState<string | null>(null);
  const [pendingReceiptDataUrl, setPendingReceiptDataUrl] = useState<string | null>(null);
  const [readingCaptcha, setReadingCaptcha] = useState<boolean>(false);
  const [solvedCaptcha, setSolvedCaptcha] = useState<string | null>(null);
  const [captchaNote, setCaptchaNote] = useState<string | null>(null);
  const [pasteMode, setPasteMode] = useState<'receipt' | 'captcha'>('receipt');
  const [autoFillMode, setAutoFillMode] = useState<'challan' | 'vehicle'>('challan');
  const [isDraggingReceipt, setIsDraggingReceipt] = useState<boolean>(false);
  const [manualOpen, setManualOpen] = useState<boolean>(false);

  const fallbackAnchorRef = useRef<HTMLAnchorElement | null>(null);
  const receiptFileInputRef = useRef<HTMLInputElement | null>(null);
  const captchaFileInputRef = useRef<HTMLInputElement | null>(null);
  const downloadedTxRef = useRef<string | null>(null);
  const portalLaunchedAtRef = useRef<number>(0);
  const lastAutoVerifyAtRef = useRef<number>(0);

  const extInstalled = Boolean(extVersion);
  const extNeedsUpdate = Boolean(extVersion && extVersion !== EXPECTED_EXT_VERSION);

  const isLocalDesktop =
    typeof window !== 'undefined' &&
    (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');

  const challanIds = useMemo(() => challans.map((c) => c.id), [challans]);

  // Listen for instant receipt capture via zero-extension window.opener bridge OR optional extension
  useEffect(() => {
    const checkExt = () => {
      if (typeof document !== 'undefined') {
        const ver = document.documentElement.getAttribute('data-fc-autofill-ext');
        if (ver) setExtVersion(ver);
      }
      if (typeof window !== 'undefined') {
        try {
          window.postMessage({ type: 'FLEETCHALLAN_PING_EXT' }, '*');
        } catch {
          // ignore
        }
      }
    };
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== window || !ev.data || typeof ev.data !== 'object') return;
      if (ev.data.type === 'FLEETCHALLAN_EXT_READY' && typeof ev.data.version === 'string') {
        setExtVersion(ev.data.version);
      }
      if (ev.data.type === 'FLEETCHALLAN_RECEIPT_CAPTURED' && ev.data.receipt) {
        const rec = ev.data.receipt as {
          challanId?: string;
          challanNo?: string;
          referenceNo?: string;
          portalName?: string;
          transaction?: PaymentTransaction | null;
        };
        const matchesOpen = challans.some(
          (c) =>
            (rec.challanId && c.id === rec.challanId) ||
            (rec.challanNo &&
              c.challanNo.replace(/[^A-Za-z0-9]/g, '').toUpperCase() ===
                rec.challanNo.replace(/[^A-Za-z0-9]/g, '').toUpperCase()),
        );
        if (matchesOpen && rec.transaction) {
          setCompletedTx(rec.transaction);
          setAutoSyncedNote(
            `Receipt automatically captured & saved from ${rec.portalName || 'official government portal'}!`,
          );
        } else if (matchesOpen && rec.referenceNo) {
          setReferenceNo(rec.referenceNo);
          setReceiptScanNote(
            `Detected portal receipt reference ${rec.referenceNo} — syncing status...`,
          );
        }
      }
    };
    window.addEventListener('message', onMessage);
    checkExt();
    const t1 = window.setTimeout(checkExt, 450);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(t1);
    };
  }, [challans]);

  // Automatic verification API call (runs automatically when user returns from portal tab or clicks Check Live Status)
  const runAutoVerify = useCallback(
    async (liveCheck: boolean, silentIfPending: boolean) => {
      if (completedTx || challanIds.length === 0 || checkingLiveStatus) return;
      setCheckingLiveStatus(true);
      if (!silentIfPending) {
        setError(null);
      }
      try {
        const res = await fetch('/api/payments/auto-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challanIds, liveCheck }),
        });
        const payload = await res.json();
        if (res.ok && payload.ok && payload.paid && payload.transaction) {
          onStateSync?.(
            payload,
            `Payment verified & Receipt PDF archived for ${payload.transaction.challanNumbers.join(', ')}!`,
          );
          setCompletedTx(payload.transaction);
          setAutoSyncedNote(
            payload.message || 'Payment automatically verified & Receipt PDF saved in system!',
          );
          return;
        }
        if (payload && typeof payload.message === 'string') {
          setAutoVerifyNote(payload.message);
        }
      } catch {
        if (!silentIfPending) {
          setAutoVerifyNote(
            'Could not reach live check right now — drop/paste your receipt or click Payment Done below.',
          );
        }
      } finally {
        setCheckingLiveStatus(false);
      }
    },
    [challanIds, checkingLiveStatus, completedTx, onStateSync],
  );

  // Zero-extension Focus-Return Auto-Detector: when user returns after paying on portal tab (>= 10s), auto-verify payment
  useEffect(() => {
    if (!portalLaunched || !autoVerifyEnabled || completedTx || challanIds.length === 0) return;
    const handleReturnFocus = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      const elapsedSinceLaunch = now - portalLaunchedAtRef.current;
      const elapsedSinceLastVerify = now - lastAutoVerifyAtRef.current;
      if (elapsedSinceLaunch < 10_000 || elapsedSinceLastVerify < 15_000) return;
      lastAutoVerifyAtRef.current = now;
      void runAutoVerify(true, true);
    };
    window.addEventListener('focus', handleReturnFocus);
    document.addEventListener('visibilitychange', handleReturnFocus);
    return () => {
      window.removeEventListener('focus', handleReturnFocus);
      document.removeEventListener('visibilitychange', handleReturnFocus);
    };
  }, [portalLaunched, autoVerifyEnabled, completedTx, challanIds.length, runAutoVerify]);

  // Auto-transition to Paid Receipt view if live SSE sync marks the open challan(s) as Paid
  useEffect(() => {
    if (completedTx || !allChallans || challans.length === 0) return;
    const openIds = new Set(challans.map((c) => c.id));
    const latestRows = allChallans.filter((c) => openIds.has(c.id));
    if (latestRows.length === 0 || !latestRows.every((c) => c.status === 'paid')) return;

    const matchedTx =
      payments?.find(
        (p) =>
          p.challanIds.some((id) => openIds.has(id)) ||
          p.challanNumbers.some((no) => challans.some((c) => c.challanNo === no)),
      ) || null;

    if (matchedTx) {
      setCompletedTx(matchedTx);
      setAutoSyncedNote('Receipt automatically updated in real time after payment!');
    }
  }, [allChallans, payments, challans, completedTx]);

  // Automatically download the saved Receipt PDF as soon as payment completes (works in all browsers, zero extension)
  useEffect(() => {
    if (!completedTx || !autoDownloadReceipt) return;
    if (downloadedTxRef.current === completedTx.id) return;
    downloadedTxRef.current = completedTx.id;
    const downloadUrl = `/api/payments/${encodeURIComponent(completedTx.id)}/receipt`;
    const timer = window.setTimeout(() => {
      triggerBrowserFileDownload(downloadUrl);
      setAutoDownloadedTxId(completedTx.id);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [completedTx, autoDownloadReceipt]);

  useEffect(() => {
    setMode(defaultMode);
    setSettledAmount(String(defaultTotal));
    setReferenceNo('');
    setRemarks('');
    setError(null);
    setCompletedTx(null);
    setAutoSyncedNote(null);
    setAutoVerifyNote(null);
    setReceiptScanNote(null);
    setShowUpiDirect(false);
    setPortalLaunched(false);
    setLaunchFeedback(null);
    setSolvedCaptcha(null);
    setCaptchaNote(null);
    setPendingReceiptDataUrl(null);
    setPasteMode('receipt');
    setAutoDownloadedTxId(null);
    setManualOpen(false);
    setIsDraggingReceipt(false);
    downloadedTxRef.current = null;
    portalLaunchedAtRef.current = 0;
    lastAutoVerifyAtRef.current = 0;
    if (challans[0]) {
      const pv = vehicles.find((v) => v.regNo === challans[0].vehicleRegNo);
      const initial = extractAutoFillPayload(challans[0], pv);
      setAutoFillMode(initial.parivahanMode);
    }
  }, [challans, vehicles, defaultMode, defaultTotal]);

  useEffect(() => {
    if (challans.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [challans.length, onClose]);

  if (challans.length === 0) return null;

  const originalFineTotal = challans.reduce((sum, c) => sum + c.amount, 0);
  const parsedSettled = Number(settledAmount);
  const payableAmount =
    Number.isFinite(parsedSettled) && parsedSettled >= 0 ? Math.round(parsedSettled) : defaultTotal;

  const uniqueVehicles = Array.from(new Set(challans.map((c) => c.vehicleRegNo)))
    .map((reg) => vehicles.find((v) => v.regNo === reg))
    .filter((v): v is Vehicle => Boolean(v));

  const primaryChallan = challans[0];
  const primaryVehicle = vehicles.find((v) => v.regNo === primaryChallan.vehicleRegNo);
  const baseAutoFillData = extractAutoFillPayload(primaryChallan, primaryVehicle);
  const autoFillData = { ...baseAutoFillData, parivahanMode: autoFillMode };
  const autoFillScript = buildPortalAutoFillScript(autoFillData);
  const bookmarkletHref = buildPortalBookmarkletHref(autoFillData);
  const primaryAutoUrl = primaryPortal
    ? buildAutoFillPortalUrl(primaryPortal.url, autoFillData)
    : '';
  const secondaryPortal = portalOptions[1] || null;
  const secondaryAutoUrl = secondaryPortal
    ? buildAutoFillPortalUrl(secondaryPortal.url, autoFillData)
    : '';

  const cleanVpa = upiVpa.trim() || 'echallan@sbi';
  const upiNote = `Challan ${autoFillData.challanNo} ${autoFillData.vehicleRegNo}`.slice(0, 50);
  const upiIntentUrl = `upi://pay?pa=${encodeURIComponent(cleanVpa)}&pn=${encodeURIComponent('Official Challan Treasury')}&am=${encodeURIComponent(String(payableAmount))}&cu=INR&tn=${encodeURIComponent(upiNote)}`;

  const currentStage: 1 | 2 | 3 = completedTx ? 3 : portalLaunched ? 2 : 1;

  const handleCopy = async (key: string, value: string) => {
    if (!value) return;
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopiedId(key);
      window.setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const handleLaunchPortal = (portalMode: PaymentMode, portalTitle: string, key: string) => {
    stageAutoPayForExtension(autoFillData);
    setMode(portalMode);
    setPortalLaunched(true);
    setPasteMode('receipt');
    portalLaunchedAtRef.current = Date.now();
    const primaryCopyVal =
      autoFillMode === 'vehicle' && autoFillData.vehicleRegNo
        ? autoFillData.vehicleRegNo
        : autoFillData.challanNo;
    handleCopy(key, primaryCopyVal);
    setLaunchFeedback(
      extInstalled && !extNeedsUpdate
        ? `Opened ${portalTitle} — Auto-Pilot v${extVersion} filling fields & Captcha automatically. Keep this tab open for instant receipt save.`
        : `Opened ${portalTitle} (${primaryCopyVal} copied). Click "FleetChallan Auto-Pay" in your Bookmarks bar to auto-fill, solve Captcha, click Pay Now & auto-save receipt!`,
    );
  };

  const handleDesktopAutoOpen = async (portalUrl: string, portalTitle: string, portalMode: PaymentMode) => {
    stageAutoPayForExtension(autoFillData);
    setMode(portalMode);
    setLaunchingDesktop(true);
    setError(null);
    setPasteMode('receipt');
    portalLaunchedAtRef.current = Date.now();
    handleCopy('auto-desktop', autoFillData.challanNo);
    try {
      const res = await fetch('/api/payments/auto-open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challanId: primaryChallan.id,
          portalUrl,
          portalName: portalTitle,
          challanNo: autoFillData.challanNo,
          vehicleRegNo: autoFillData.vehicleRegNo,
          chassisLast5: autoFillData.chassisLast5,
          engineLast5: autoFillData.engineLast5,
          stateCode: autoFillData.stateCode,
          stateName: autoFillData.stateName,
          parivahanMode: autoFillData.parivahanMode,
          appOrigin: typeof window !== 'undefined' ? window.location.origin : '',
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok && data.launchedLocally) {
        setPortalLaunched(true);
        const browserLabel = data.browser === 'edge' ? 'Microsoft Edge' : 'Google Chrome';
        setLaunchFeedback(
          `Launched ${portalTitle} in ${browserLabel} — complete Bank Payment; Receipt PDF auto-saves & downloads on return.`,
        );
        return;
      }
      if (fallbackAnchorRef.current) {
        fallbackAnchorRef.current.href = data.launchUrl || buildAutoFillPortalUrl(portalUrl, autoFillData);
        fallbackAnchorRef.current.click();
      }
      setPortalLaunched(true);
      setLaunchFeedback(
        `Opened ${portalTitle} — click "FleetChallan Auto-Pay" bookmark to auto-fill & reach Bank Payment Gateway.`,
      );
    } catch {
      if (fallbackAnchorRef.current) {
        fallbackAnchorRef.current.href = buildAutoFillPortalUrl(portalUrl, autoFillData);
        fallbackAnchorRef.current.click();
      }
      setPortalLaunched(true);
    } finally {
      setLaunchingDesktop(false);
    }
  };

  const readFileAsDataUrl = (file: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read the selected file.'));
      reader.readAsDataURL(file);
    });

  const solveCaptchaFromFile = async (file: Blob, label: string) => {
    if (file.size > 5 * 1024 * 1024) {
      setCaptchaNote('Captcha image must be 5 MB or smaller.');
      return;
    }
    setReadingCaptcha(true);
    setCaptchaNote(null);
    setError(null);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await fetch('/api/payments/read-captcha', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageDataUrl: dataUrl }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok || !payload.text) {
        throw new Error(payload.error || 'Could not read Captcha clearly — try a closer snip.');
      }
      const code = String(payload.text).trim();
      setSolvedCaptcha(code);
      const copied = await copyToClipboard(code);
      setCaptchaNote(
        copied
          ? `Solved "${code}" from ${label} & copied to clipboard! Paste into portal -> GET DETAIL -> Pay Now.`
          : `Solved "${code}" from ${label}. Click Copy and paste into portal.`,
      );
      setPasteMode('receipt');
    } catch (err) {
      setCaptchaNote(err instanceof Error ? err.message : 'Unable to read Captcha image.');
    } finally {
      setReadingCaptcha(false);
    }
  };

  const handleCaptchaFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await solveCaptchaFromFile(file, file.name);
  };

  const processReceiptFile = async (file: Blob, label: string) => {
    if (file.size > 5 * 1024 * 1024) {
      setError('Receipt file must be 5 MB or smaller (PNG, JPG, WebP, or PDF).');
      return;
    }
    setError(null);
    setReceiptScanNote(null);
    setScanningReceipt(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setPendingReceiptDataUrl(dataUrl);
      const res = await fetch('/api/payments/parse-receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileDataUrl: dataUrl,
          challanIds,
          autoRecord: true,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'Unable to scan payment receipt.');
      }
      if (payload.autoRecorded && payload.transaction) {
        onStateSync?.(
          payload,
          `Receipt ${payload.transaction.referenceNo} saved in system & auto-downloaded for ${payload.transaction.challanNumbers.join(', ')}!`,
        );
        setCompletedTx(payload.transaction);
        setAutoSyncedNote(
          `Receipt auto-scanned from "${label}", saved permanently in system, and payment updated (Ref: ${payload.transaction.referenceNo}).`,
        );
        return;
      }
      if (payload.extracted) {
        const ex = payload.extracted;
        if (ex.referenceNo) setReferenceNo(ex.referenceNo);
        if (typeof ex.paidAmount === 'number' && ex.paidAmount > 0) {
          setSettledAmount(String(ex.paidAmount));
        }
        if (ex.mode && PAYMENT_MODES.includes(ex.mode)) {
          setMode(ex.mode);
        }
        if (ex.remarks) setRemarks(ex.remarks);
        setManualOpen(true);
        setReceiptScanNote(
          ex.referenceNo
            ? `Scanned "${label}" (Ref: ${ex.referenceNo}). Click "Payment Done — Auto-Save & Download PDF" below.`
            : `Attached "${label}" — click "Payment Done — Auto-Save & Download PDF" to archive immediately.`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to scan receipt file.');
    } finally {
      setScanningReceipt(false);
    }
  };

  const handleReceiptFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processReceiptFile(file, file.name);
  };

  const handleReceiptDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingReceipt(false);
    if (completedTx || scanningReceipt) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      void processReceiptFile(file, file.name);
    }
  };

  // Universal Ctrl+V image paste handler (all browsers — zero extension)
  const handleDrawerPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (completedTx) return;
    const items = e.clipboardData?.items;
    if (!items || items.length === 0) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (!blob) continue;
        e.preventDefault();
        if (pasteMode === 'captcha') {
          void solveCaptchaFromFile(blob, 'pasted captcha');
        } else {
          void processReceiptFile(blob, 'pasted receipt screenshot');
        }
        return;
      }
    }
  };

  const handleCheckLiveStatusClick = async () => {
    if (checkingLiveStatus) return;
    if (onCheckVehicleLive) {
      setCheckingLiveStatus(true);
      setError(null);
      try {
        const resultNote = await onCheckVehicleLive(primaryChallan.vehicleRegNo);
        if (typeof resultNote === 'string' && resultNote.trim()) {
          setAutoVerifyNote(resultNote);
        }
      } catch {
        // fallback to auto-verify
      } finally {
        setCheckingLiveStatus(false);
      }
    }
    await runAutoVerify(true, false);
  };

  const handleExpressSavePaid = async () => {
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(2, 14);
      const effectiveRef = referenceNo.trim().length >= 3 ? referenceNo.trim() : `GOVPAY-${stamp}`;
      const tx = await onConfirmPayment({
        challanIds,
        mode,
        referenceNo: effectiveRef,
        remarks:
          remarks.trim() ||
          'Paid via official government portal & auto-archived in FleetChallan (locked against cached API overwrites)',
        paidAmountOverride: payableAmount,
        originalReceiptDataUrl: pendingReceiptDataUrl || undefined,
      });
      setCompletedTx(tx);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save paid challan.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (referenceNo.trim().length < 3) {
      setError('Enter the Official Portal UTR, GRN, or Treasury Receipt Reference (or click Express Save above).');
      return;
    }
    setSubmitting(true);
    try {
      const tx = await onConfirmPayment({
        challanIds,
        mode,
        referenceNo: referenceNo.trim(),
        remarks: remarks.trim(),
        paidAmountOverride: payableAmount,
        originalReceiptDataUrl: pendingReceiptDataUrl || undefined,
      });
      setCompletedTx(tx);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6 bg-slate-950/60"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Hidden native anchor used if desktop server falls back to browser tab */}
      <a
        ref={fallbackAnchorRef}
        href={primaryAutoUrl || '#'}
        target="_blank"
        rel="opener"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      >
        Open Portal
      </a>

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-window-title"
        onPaste={handleDrawerPaste}
        className="relative w-full max-w-2xl max-h-[92vh] bg-white rounded-xl border-2 border-slate-900 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-3.5 bg-slate-900 text-white border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-emerald-700 border border-emerald-500 flex items-center justify-center shrink-0">
              <CreditCard className="h-4 w-4 text-white" />
            </div>
            <div className="min-w-0">
              <h2
                id="payment-window-title"
                className="font-display text-base font-semibold text-white truncate"
              >
                {completedTx
                  ? 'Paid & Receipt PDF Saved'
                  : challans.length === 1
                    ? `Auto-Pay Challan — ${primaryChallan.challanNo}`
                    : `Batch Auto-Pay (${challans.length} Challans)`}
              </h2>
              <p className="text-xs text-slate-300 mt-0.5 tabular-nums">
                Fine: <span className="font-mono">{formatInr(originalFineTotal)}</span>
                <span className="mx-1.5 text-slate-500" aria-hidden="true">·</span>
                Payable:{' '}
                <strong className="font-mono text-emerald-300">{formatInr(payableAmount)}</strong>
                <span className="mx-1.5 text-slate-500" aria-hidden="true">·</span>
                <span>{uniqueVehicles.map((v) => v.regNo).join(', ') || primaryChallan.vehicleRegNo}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close payment window"
            className="p-2 text-slate-300 hover:text-white border border-slate-700 rounded-md cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live 3-Stage Auto-Payment Progress Bar */}
        <div className="px-5 sm:px-6 py-2.5 bg-slate-50 border-b border-slate-200 grid grid-cols-3 gap-2 text-[11px]">
          {[
            { num: 1 as const, label: 'Auto-Fill to Gateway' },
            { num: 2 as const, label: 'Bank Pay & Auto-Detect' },
            { num: 3 as const, label: 'Saved & PDF Downloaded' },
          ].map((step) => {
            const done = currentStage > step.num || (step.num === 3 && Boolean(completedTx));
            const active = currentStage === step.num && !done;
            return (
              <div
                key={step.num}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md border ${
                  done
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900 font-semibold'
                    : active
                      ? 'bg-blue-50 border-blue-300 text-blue-950 font-semibold'
                      : 'bg-white border-slate-200 text-slate-500'
                }`}
              >
                <span
                  className={`h-4 w-4 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
                    done
                      ? 'bg-emerald-700 text-white'
                      : active
                        ? 'bg-blue-900 text-white'
                        : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {done ? <Check className="h-2.5 w-2.5" /> : step.num}
                </span>
                <span className="truncate">{step.label}</span>
              </div>
            );
          })}
        </div>

        {/* Body */}
        {completedTx ? (
          <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-6 space-y-5">
            <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-lg flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-1.5 text-xs text-emerald-950">
                <p className="text-sm font-semibold text-emerald-900">
                  Payment Saved — Receipt {completedTx.receiptNo}
                </p>
                {autoSyncedNote && (
                  <p className="text-xs font-medium text-emerald-800">{autoSyncedNote}</p>
                )}
                <p>
                  {completedTx.challanNumbers.length} challan
                  {completedTx.challanNumbers.length > 1 ? 's' : ''} marked <strong>Paid</strong>{' '}
                  for <strong className="font-mono">{formatInr(completedTx.totalAmount)}</strong>{' '}
                  via {completedTx.mode}.
                </p>
                <p className="font-mono text-emerald-900">Ref / UTR: {completedTx.referenceNo}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-start gap-2.5">
                <Download className="h-4 w-4 text-blue-900 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-slate-900">
                    {autoDownloadedTxId === completedTx.id
                      ? 'Receipt PDF Auto-Downloaded'
                      : 'Receipt PDF Ready'}
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    {autoDownloadedTxId === completedTx.id
                      ? 'Downloaded to your browser automatically (all browsers).'
                      : 'Click below to download the PDF receipt to your device.'}
                  </p>
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-start gap-2.5">
                <HardDrive className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">Saved Permanently in System</p>
                  <p
                    className="text-[11px] font-mono text-slate-600 mt-0.5 truncate"
                    title={completedTx.savedReceiptPath || 'data/receipts/'}
                  >
                    {completedTx.savedReceiptPath || `data/receipts/Receipt-${completedTx.receiptNo}.pdf`}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href={`/api/payments/${encodeURIComponent(completedTx.id)}/receipt`}
                download
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download Payment Receipt PDF</span>
              </a>

              {completedTx.originalReceiptFile && (
                <a
                  href={`/api/payments/${encodeURIComponent(completedTx.id)}/original-receipt`}
                  download
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-emerald-950 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-lg whitespace-nowrap shrink-0"
                >
                  <FileCheck2 className="h-3.5 w-3.5 text-emerald-700" />
                  <span>Download Original Govt Receipt</span>
                </a>
              )}

              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
            {/* STAGE 1: Zero-Extension Full Auto-Pilot Launcher */}
            {primaryPortal && (
              <section className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Globe className="h-4 w-4 text-blue-900 shrink-0" />
                    <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide truncate">
                      1. Launch {primaryPortal.title} ({autoFillData.stateName})
                    </h3>
                  </div>

                  {/* Challan vs Vehicle Mode Toggle */}
                  <div className="inline-flex rounded-md border border-slate-300 overflow-hidden shrink-0">
                    <button
                      type="button"
                      onClick={() => setAutoFillMode('challan')}
                      className={`px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                        autoFillMode === 'challan'
                          ? 'bg-blue-900 text-white'
                          : 'bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Challan No.
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoFillMode('vehicle')}
                      className={`px-2.5 py-1 text-[11px] font-semibold border-l border-slate-300 cursor-pointer ${
                        autoFillMode === 'vehicle'
                          ? 'bg-emerald-700 text-white'
                          : 'bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Vehicle + Chassis
                    </button>
                  </div>
                </div>

                {/* Compact 1-Click Copy Credentials Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-white border border-blue-200/80 rounded-lg p-2 text-xs">
                  <div>
                    <span className="block text-[10px] font-medium text-slate-500 uppercase">Challan No.</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('stage-chl', autoFillData.challanNo)}
                      className="mt-0.5 inline-flex items-center gap-1 font-mono font-semibold text-slate-900 hover:text-blue-900 cursor-pointer truncate max-w-full"
                    >
                      <span className="truncate">{autoFillData.challanNo}</span>
                      {copiedId === 'stage-chl' ? (
                        <Check className="h-3 w-3 text-emerald-700 shrink-0" />
                      ) : (
                        <Copy className="h-3 w-3 text-slate-400 shrink-0" />
                      )}
                    </button>
                  </div>
                  <div>
                    <span className="block text-[10px] font-medium text-slate-500 uppercase">Vehicle No.</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('stage-reg', autoFillData.vehicleRegNo)}
                      className="mt-0.5 inline-flex items-center gap-1 font-mono font-semibold text-slate-900 hover:text-blue-900 cursor-pointer"
                    >
                      <span>{autoFillData.vehicleRegNo}</span>
                      {copiedId === 'stage-reg' ? (
                        <Check className="h-3 w-3 text-emerald-700 shrink-0" />
                      ) : (
                        <Copy className="h-3 w-3 text-slate-400 shrink-0" />
                      )}
                    </button>
                  </div>
                  <div>
                    <span className="block text-[10px] font-medium text-slate-500 uppercase">Chassis -5</span>
                    <button
                      type="button"
                      disabled={!autoFillData.chassisLast5}
                      onClick={() => handleCopy('stage-chs', autoFillData.chassisLast5)}
                      className="mt-0.5 inline-flex items-center gap-1 font-mono font-semibold text-slate-900 hover:text-blue-900 cursor-pointer disabled:opacity-50"
                    >
                      <span>{autoFillData.chassisLast5 || '—'}</span>
                      {autoFillData.chassisLast5 &&
                        (copiedId === 'stage-chs' ? (
                          <Check className="h-3 w-3 text-emerald-700 shrink-0" />
                        ) : (
                          <Copy className="h-3 w-3 text-slate-400 shrink-0" />
                        ))}
                    </button>
                  </div>
                  <div>
                    <span className="block text-[10px] font-medium text-slate-500 uppercase">Engine -5</span>
                    <button
                      type="button"
                      disabled={!autoFillData.engineLast5}
                      onClick={() => handleCopy('stage-eng', autoFillData.engineLast5)}
                      className="mt-0.5 inline-flex items-center gap-1 font-mono font-semibold text-slate-900 hover:text-blue-900 cursor-pointer disabled:opacity-50"
                    >
                      <span>{autoFillData.engineLast5 || '—'}</span>
                      {autoFillData.engineLast5 &&
                        (copiedId === 'stage-eng' ? (
                          <Check className="h-3 w-3 text-emerald-700 shrink-0" />
                        ) : (
                          <Copy className="h-3 w-3 text-slate-400 shrink-0" />
                        ))}
                    </button>
                  </div>
                </div>

                {/* Primary Launch Button */}
                <div className="flex flex-wrap items-center gap-2">
                  {isLocalDesktop && !extInstalled ? (
                    <button
                      type="button"
                      disabled={launchingDesktop}
                      onClick={() =>
                        handleDesktopAutoOpen(
                          primaryPortal.url,
                          primaryPortal.title,
                          primaryPortal.paymentMode,
                        )
                      }
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    >
                      {launchingDesktop ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Zap className="h-3.5 w-3.5 text-amber-300" />
                      )}
                      <span>
                        {launchingDesktop
                          ? 'Opening Portal...'
                          : 'Start Full Auto-Pay -> Bank Payment Gateway'}
                      </span>
                    </button>
                  ) : (
                    <a
                      href={primaryAutoUrl}
                      target="_blank"
                      rel="opener"
                      onMouseDown={() => stageAutoPayForExtension(autoFillData)}
                      onClick={() =>
                        handleLaunchPortal(
                          primaryPortal.paymentMode,
                          primaryPortal.title,
                          'auto-primary',
                        )
                      }
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                    >
                      <Zap className="h-3.5 w-3.5 text-amber-300" />
                      <span>Start Full Auto-Pay &rarr; Bank Payment Gateway</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}

                  {secondaryPortal && (
                    <a
                      href={secondaryAutoUrl}
                      target="_blank"
                      rel="opener"
                      onMouseDown={() => stageAutoPayForExtension(autoFillData)}
                      onClick={() =>
                        handleLaunchPortal(
                          secondaryPortal.paymentMode,
                          secondaryPortal.title,
                          'auto-secondary',
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-blue-950 bg-white border border-blue-300 hover:bg-blue-50 rounded-lg whitespace-nowrap"
                    >
                      <span>Try {secondaryPortal.title.split('(')[0].trim()}</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}

                  <a
                    href={
                      challans.length === 1
                        ? `/api/challans/${encodeURIComponent(primaryChallan.id)}/download`
                        : `/api/challans/download-bundle?ids=${encodeURIComponent(challanIds.join(','))}`
                    }
                    download
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    <span>{challans.length === 1 ? 'Challan PDF' : 'All PDFs'}</span>
                  </a>
                </div>

                {/* Zero-Extension 1-Click All-Browser Auto-Pilot Bookmarklet */}
                <div className="p-3 bg-white border border-amber-300 rounded-lg space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                      <Bookmark className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                      <span>Zero-Extension Auto-Pilot (All Browsers — One-Time Drag)</span>
                    </div>
                    <span className="text-[10px] font-medium text-emerald-800 inline-flex items-center gap-1">
                      <ShieldCheck className="h-3 w-3" />
                      Chrome · Edge · Firefox · Safari
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      ref={(el) => {
                        if (el) el.setAttribute('href', bookmarkletHref);
                      }}
                      onClick={(e) => {
                        e.preventDefault();
                        handleCopy('autofill-bm', bookmarkletHref);
                      }}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/uri-list', bookmarkletHref);
                        e.dataTransfer.setData('text/plain', bookmarkletHref);
                      }}
                      draggable
                      className="fc-bookmarklet-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 border-2 border-dashed border-amber-300 rounded-md shadow-xs cursor-grab active:cursor-grabbing whitespace-nowrap select-none"
                      title="Drag this orange button up to your browser Bookmarks bar once. On the opened government portal, 1 click auto-fills Challan/Vehicle, solves Captcha, clicks GET DETAIL & Pay Now, and auto-saves the paid receipt!"
                    >
                      <GripVertical className="h-3.5 w-3.5 opacity-90" />
                      <Bookmark className="h-3.5 w-3.5" />
                      <span>FleetChallan Auto-Pay</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => handleCopy('autofill-bm-url', bookmarkletHref)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                      title="Copy javascript:... URL to manually add as a bookmark (Right-click Bookmarks bar -> Add Page -> Paste into URL)"
                    >
                      {copiedId === 'autofill-bm-url' ? (
                        <Check className="h-3 w-3 text-emerald-700" />
                      ) : (
                        <Copy className="h-3 w-3 text-slate-600" />
                      )}
                      <span>{copiedId === 'autofill-bm-url' ? 'Bookmark URL Copied!' : 'Copy Bookmark URL'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy('autofill-script', autoFillScript)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      {copiedId === 'autofill-script' ? (
                        <Check className="h-3 w-3 text-emerald-700" />
                      ) : (
                        <Terminal className="h-3 w-3 text-slate-600" />
                      )}
                      <span>{copiedId === 'autofill-script' ? 'Copied' : 'Copy Script'}</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Press <kbd className="px-1 py-0.5 font-mono text-[10px] bg-slate-100 border border-slate-300 rounded">Ctrl+Shift+B</kbd> to show Bookmarks bar, then drag the orange dashed <strong className="text-amber-800">FleetChallan Auto-Pay</strong> button above to your Bookmarks bar once (or click <strong>Copy Bookmark URL</strong> &rarr; Right-click Bookmarks bar &rarr; <strong>Add page</strong> &rarr; Paste into URL). On the opened portal, click that bookmark <strong>once</strong> to auto-fill, solve Captcha, reach Bank Payment Gateway &amp; auto-save receipt.
                  </p>
                </div>

                {portalLaunched && launchFeedback && (
                  <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] font-medium text-emerald-950">
                    {launchFeedback}
                  </div>
                )}

                {/* Collapsible Ctrl+V Captcha Backup (if operator prefers snipping Captcha without bookmarklet) */}
                <details className="pt-1 border-t border-blue-200/70 text-xs">
                  <summary className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer select-none">
                    <ChevronDown className="h-3.5 w-3.5" />
                    <span>Backup: Snip &amp; Paste Captcha Image Here (Ctrl+V)</span>
                  </summary>
                  <div className="mt-2 p-2.5 bg-white border border-slate-200 rounded-lg space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-700">
                        <ScanLine className="h-3.5 w-3.5 text-blue-900 shrink-0" />
                        <span>Snip Captcha &amp; press Ctrl+V (or upload) to read &amp; copy code</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          ref={captchaFileInputRef}
                          type="file"
                          accept="image/*"
                          onChange={handleCaptchaFileSelected}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => setPasteMode(pasteMode === 'captcha' ? 'receipt' : 'captcha')}
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                            pasteMode === 'captcha'
                              ? 'bg-blue-900 text-white border-blue-900'
                              : 'bg-slate-50 text-slate-700 border-slate-300'
                          }`}
                        >
                          <ClipboardPaste className="h-3 w-3" />
                          <span>{pasteMode === 'captcha' ? 'Ctrl+V: Captcha ON' : 'Switch Ctrl+V to Captcha'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={readingCaptcha}
                          onClick={() => captchaFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-950 bg-blue-50 border border-blue-300 rounded cursor-pointer disabled:opacity-60"
                        >
                          {readingCaptcha ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <FileUp className="h-3 w-3" />
                          )}
                          <span>{readingCaptcha ? 'Reading...' : 'Upload'}</span>
                        </button>
                      </div>
                    </div>
                    {solvedCaptcha && (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-emerald-50 border border-emerald-300 rounded">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-emerald-900 font-medium">Solved:</span>
                          <code className="px-2 py-0.5 bg-white border border-emerald-300 rounded font-mono font-bold text-slate-900">
                            {solvedCaptcha}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy('solved-captcha', solvedCaptcha)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer"
                        >
                          {copiedId === 'solved-captcha' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          <span>{copiedId === 'solved-captcha' ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    )}
                    {captchaNote && <p className="text-[11px] font-medium text-blue-900">{captchaNote}</p>}
                  </div>
                </details>
              </section>
            )}

            {/* STAGE 2: Zero-Typing Automatic Post-Payment Detection & Receipt Auto-Save */}
            <section className="p-4 bg-emerald-50/60 border border-emerald-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                    2. Auto-Save Paid Challan &amp; Download Receipt PDF
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoVerifyEnabled}
                      onChange={(e) => setAutoVerifyEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                    />
                    <span>Auto-detect on tab return</span>
                  </label>
                  <button
                    type="button"
                    disabled={checkingLiveStatus}
                    onClick={handleCheckLiveStatusClick}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-950 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-md cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    {checkingLiveStatus ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    <span>{checkingLiveStatus ? 'Checking...' : 'Auto-Verify Now'}</span>
                  </button>
                </div>
              </div>

              {autoVerifyNote && (
                <div className="px-3 py-2 bg-white border border-emerald-200 rounded-lg text-[11px] text-slate-700">
                  {autoVerifyNote}
                </div>
              )}

              {/* Drag-and-Drop OR Ctrl+V Receipt Auto-Save Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingReceipt(true);
                }}
                onDragLeave={() => setIsDraggingReceipt(false)}
                onDrop={handleReceiptDrop}
                onClick={() => {
                  setPasteMode('receipt');
                  receiptFileInputRef.current?.click();
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    receiptFileInputRef.current?.click();
                  }
                }}
                className={`p-3.5 rounded-lg border-2 border-dashed transition-colors cursor-pointer flex flex-wrap items-center justify-between gap-3 ${
                  isDraggingReceipt
                    ? 'bg-emerald-100/80 border-emerald-600'
                    : 'bg-white border-emerald-300 hover:border-emerald-500 hover:bg-emerald-50/40'
                }`}
              >
                <input
                  ref={receiptFileInputRef}
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={handleReceiptFileSelected}
                  className="hidden"
                />
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-8 w-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                    {scanningReceipt ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <UploadCloud className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900">
                      {scanningReceipt
                        ? 'Scanning receipt & auto-saving into system...'
                        : 'Drop Govt Receipt PDF / Screenshot or Press Ctrl+V'}
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Zero typing: auto-reads UTR/GRN, marks Paid, archives in <code className="font-mono">data/receipts/</code> &amp; downloads PDF.
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-1 text-[11px] font-semibold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-md whitespace-nowrap">
                  Choose File
                </span>
              </div>

              {receiptScanNote && (
                <div className="px-3 py-2 bg-blue-50 border border-blue-200 rounded-lg text-[11px] font-medium text-blue-950">
                  {receiptScanNote}
                </div>
              )}

              {/* 1-Click Express Save Paid CTA */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  disabled={submitting || scanningReceipt}
                  onClick={handleExpressSavePaid}
                  className="flex-1 min-w-[240px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 border border-emerald-800 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  {submitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {submitting
                      ? 'Saving Paid Challan & Generating PDF...'
                      : `Payment Done — Auto-Save (${formatInr(payableAmount)}) & Download PDF`}
                  </span>
                </button>

                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={autoDownloadReceipt}
                    onChange={(e) => setAutoDownloadReceipt(e.target.checked)}
                    className="rounded border-slate-300 text-blue-900 focus:ring-blue-800"
                  />
                  <span>Auto-download PDF</span>
                </label>
              </div>

              {error && (
                <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {error}
                </div>
              )}

              {/* Collapsible Manual UTR / Amount / Mode Editor */}
              <details
                open={manualOpen}
                onToggle={(e) => setManualOpen((e.target as HTMLDetailsElement).open)}
                className="pt-2 border-t border-emerald-200/80 text-xs"
              >
                <summary className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 hover:text-slate-900 cursor-pointer select-none">
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>Edit UTR / GRN Reference, Settled Amount, or Payment Mode (Optional)</span>
                </summary>
                <form onSubmit={handleManualSubmit} className="mt-3 space-y-3 bg-white p-3 rounded-lg border border-slate-200">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="pay-ref" className="block text-[11px] font-medium text-slate-700 mb-1">
                        UTR / GRN / Portal Receipt Reference
                      </label>
                      <input
                        id="pay-ref"
                        type="text"
                        value={referenceNo}
                        onChange={(e) => setReferenceNo(e.target.value)}
                        placeholder="e.g. GRN2026120612345 or UTR"
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md text-slate-900"
                      />
                    </div>
                    <div>
                      <label htmlFor="pay-amount" className="block text-[11px] font-medium text-slate-700 mb-1">
                        Settled Amount (INR)
                      </label>
                      <input
                        id="pay-amount"
                        type="number"
                        min={0}
                        step={1}
                        value={settledAmount}
                        onChange={(e) => setSettledAmount(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md text-slate-900"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="pay-mode" className="block text-[11px] font-medium text-slate-700 mb-1">
                        Payment Mode
                      </label>
                      <select
                        id="pay-mode"
                        value={mode}
                        onChange={(e) => setMode(e.target.value as PaymentMode)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md text-slate-900 bg-white"
                      >
                        {PAYMENT_MODES.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="pay-remarks" className="block text-[11px] font-medium text-slate-700 mb-1">
                        Remarks (Optional)
                      </label>
                      <input
                        id="pay-remarks"
                        type="text"
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        placeholder="e.g. Paid via SBI ePay / Lok Adalat"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md text-slate-900"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="submit"
                      disabled={submitting}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-60"
                    >
                      {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>Save With Custom Reference</span>
                    </button>
                  </div>
                </form>
              </details>
            </section>

            {/* Collapsible Secondary Portals, Direct UPI & Optional Extension */}
            <details className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
              <summary className="inline-flex items-center gap-1.5 font-semibold text-slate-700 hover:text-slate-900 cursor-pointer select-none">
                <ChevronDown className="h-3.5 w-3.5" />
                <span>More Official Portals, Direct UPI &amp; Optional Chrome/Edge Extension</span>
              </summary>

              <div className="mt-3 space-y-3">
                {/* Official Government Portal List */}
                <div className="space-y-1.5">
                  {portalOptions.map((ch) => {
                    const chAutoUrl = buildAutoFillPortalUrl(ch.url, autoFillData);
                    return (
                      <div
                        key={ch.id}
                        className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-white border border-slate-200 rounded-lg"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="text-xs font-semibold text-slate-900">{ch.title}</p>
                            <span className="text-[10px] font-medium text-slate-500">· {ch.badge}</span>
                          </div>
                          <p className="text-[11px] text-slate-500">{ch.subtitle}</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCopy(`url-${ch.id}`, ch.url)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded cursor-pointer"
                          >
                            {copiedId === `url-${ch.id}` ? (
                              <Check className="h-3 w-3 text-emerald-700" />
                            ) : (
                              <Link2 className="h-3 w-3 text-slate-500" />
                            )}
                            <span>{copiedId === `url-${ch.id}` ? 'Copied' : 'URL'}</span>
                          </button>
                          <a
                            href={chAutoUrl}
                            target="_blank"
                            rel="opener"
                            onMouseDown={() => stageAutoPayForExtension(autoFillData)}
                            onClick={() =>
                              handleLaunchPortal(ch.paymentMode, ch.title, `auto-chl-${ch.id}`)
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded whitespace-nowrap"
                          >
                            <span>Open</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Direct UPI Link */}
                <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Smartphone className="h-4 w-4 text-blue-900 shrink-0" />
                      <span className="font-semibold text-slate-900">Direct UPI Intent Link</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowUpiDirect((v) => !v);
                        setMode('UPI Direct QR / Link');
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-900 bg-blue-50 border border-blue-200 rounded cursor-pointer"
                    >
                      <QrCode className="h-3 w-3" />
                      <span>{showUpiDirect ? 'Hide' : 'Configure UPI'}</span>
                    </button>
                  </div>
                  {showUpiDirect && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
                      <input
                        type="text"
                        value={upiVpa}
                        onChange={(e) => setUpiVpa(e.target.value)}
                        aria-label="Payee UPI ID"
                        className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded"
                      />
                      <a
                        href={upiIntentUrl}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded whitespace-nowrap"
                      >
                        <span>Pay {formatInr(payableAmount)}</span>
                      </a>
                    </div>
                  )}
                </div>

                {/* Optional Chrome/Edge Extension (not required) */}
                <div className="bg-white border border-slate-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-700">
                    <Puzzle className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                    <span>
                      {extInstalled && !extNeedsUpdate
                        ? `Optional Chrome/Edge Extension v${extVersion} active.`
                        : `Optional (not needed): Chrome/Edge Companion Extension v${EXPECTED_EXT_VERSION}`}
                    </span>
                  </div>
                  <a
                    href="/api/payments/autofill-extension"
                    download
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded whitespace-nowrap"
                  >
                    <Download className="h-3 w-3" />
                    <span>Download ZIP</span>
                  </a>
                </div>
              </div>
            </details>
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(modalContent, document.body);
}
