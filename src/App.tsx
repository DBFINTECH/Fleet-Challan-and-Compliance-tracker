import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AddOrImportModal, type ModalTab } from './components/AddOrImportModal.tsx';
import { AutoCheckView } from './components/AutoCheckView.tsx';
import { ChallanTable } from './components/ChallanTable.tsx';
import { ExpiryAlertsView } from './components/ExpiryAlertsView.tsx';
import { FleetTable } from './components/FleetTable.tsx';
import { ProfileSettingsView } from './components/ProfileSettingsView.tsx';
import { KpiStrip } from './components/KpiStrip.tsx';
import { LegalConsentModal } from './components/LegalConsentModal.tsx';
import { ManualSyncDrawer } from './components/ManualSyncDrawer.tsx';
import { NetworkAccessModal } from './components/NetworkAccessModal.tsx';
import { PaymentDrawer } from './components/PaymentDrawer.tsx';
import { PaymentLedgerView } from './components/PaymentLedgerView.tsx';
import { PortalsView } from './components/PortalsView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { RtoComplianceView } from './components/RtoComplianceView.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { VehicleDrawer } from './components/VehicleDrawer.tsx';
import type {
  ActiveNavSection,
  AlertConfig,
  ChallanRecord,
  ChallanStatus,
  DisplayTheme,
  FetchProviderId,
  FleetApiResponse,
  PaymentMode,
  PaymentTransaction,
  PortalId,
  RtoComplianceDates,
  RtoDocumentKey,
  Vehicle,
  VltdStatusInfo,
} from './types/fleet.ts';
import { countVehicleRtoAlerts, formatDateTime, formatInr } from './utils/format.ts';

async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : 'Request failed.');
  }
  if (data && data.ok === false && typeof data.error === 'string' && !Array.isArray(data.vehicles)) {
    throw new Error(data.error);
  }
  return data as T;
}

const BROWSER_BACKUP_KEY = 'fleetchallan_sync_backup_v1';

interface BrowserSyncSnapshot {
  savedAt: string;
  latestMs: number;
  lastRunAt: string | null;
  vehicles: Array<{
    regNo: string;
    rto: RtoComplianceDates;
    rtoSyncedAt?: string | null;
    liveSyncedAt?: string | null;
    lastCheckedAt?: string | null;
    vltd?: VltdStatusInfo;
  }>;
  challans: ChallanRecord[];
  payments: PaymentTransaction[];
}

function getLatestSyncMsFromPayload(payload: FleetApiResponse): number {
  let maxMs = 0;
  const consider = (iso?: string | null) => {
    if (!iso) return;
    const ms = Date.parse(iso);
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  };
  consider(payload.autoCheck?.lastRunAt);
  for (const v of payload.vehicles || []) {
    consider(v.rtoSyncedAt);
    consider(v.liveSyncedAt);
    consider(v.lastCheckedAt);
    consider(v.vltd?.checkedAt);
  }
  for (const p of payload.payments || []) {
    consider(p.paidAt);
  }
  return maxMs;
}

function readBrowserSyncBackup(): BrowserSyncSnapshot | null {
  try {
    const raw = window.localStorage.getItem(BROWSER_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BrowserSyncSnapshot;
    if (!parsed || typeof parsed.latestMs !== 'number' || !Array.isArray(parsed.vehicles)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeBrowserSyncBackup(payload: FleetApiResponse): void {
  try {
    const latestMs = getLatestSyncMsFromPayload(payload);
    if (latestMs <= 0 || !Array.isArray(payload.vehicles) || payload.vehicles.length === 0) return;
    const existing = readBrowserSyncBackup();
    // Never overwrite a newer browser backup with an older server snapshot after a container restart
    if (existing && existing.latestMs > latestMs + 5_000) return;
    const snapshot: BrowserSyncSnapshot = {
      savedAt: new Date(latestMs).toISOString(),
      latestMs,
      lastRunAt: payload.autoCheck?.lastRunAt || null,
      vehicles: payload.vehicles.map((v) => ({
        regNo: v.regNo,
        rto: v.rto,
        rtoSyncedAt: v.rtoSyncedAt ?? null,
        liveSyncedAt: v.liveSyncedAt ?? null,
        lastCheckedAt: v.lastCheckedAt ?? null,
        vltd: v.vltd,
      })),
      challans: payload.challans || [],
      payments: payload.payments || [],
    };
    window.localStorage.setItem(BROWSER_BACKUP_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export default function App() {
  const [data, setData] = useState<FleetApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeSection, setActiveSection] = useState<ActiveNavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<DisplayTheme>(() => {
    try {
      const saved = window.localStorage.getItem('fleetchallan_theme');
      if (saved === 'dark' || saved === 'fantasy' || saved === 'light') return saved;
    } catch {
      // ignore storage errors
    }
    return 'light';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem('fleetchallan_theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const [isCheckingAll, setIsCheckingAll] = useState(false);
  const [checkingRegNos, setCheckingRegNos] = useState<Set<string>>(new Set());
  const [syncingComplianceRegNo, setSyncingComplianceRegNo] = useState<string | null>(null);
  const [syncingPermitRegNo, setSyncingPermitRegNo] = useState<string | null>(null);
  const [syncingVltdRegNo, setSyncingVltdRegNo] = useState<string | null>(null);
  const [syncingPaymentStatus, setSyncingPaymentStatus] = useState(false);

  const [selectedVehicleReg, setSelectedVehicleReg] = useState<string | null>(null);
  const [manualSyncVehicleReg, setManualSyncVehicleReg] = useState<string | null>(null);
  const [payingChallans, setPayingChallans] = useState<ChallanRecord[]>([]);
  const [modalTab, setModalTab] = useState<ModalTab | null>(null);
  const [showNetworkModal, setShowNetworkModal] = useState(false);
  const [showLegalModal, setShowLegalModal] = useState(false);
  const [clearingSample, setClearingSample] = useState(false);
  const [recoverableBackup, setRecoverableBackup] = useState<BrowserSyncSnapshot | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(
    null,
  );
  const lastRevisionRef = useRef<number>(0);

  const showNotice = useCallback((kind: 'success' | 'error' | 'info', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 6000);
  }, []);

  const syncFleetSilently = useCallback(async () => {
    try {
      const payload = await apiRequest<FleetApiResponse>('/api/fleet');
      if (typeof payload.storeRevision === 'number') {
        lastRevisionRef.current = Math.max(lastRevisionRef.current, payload.storeRevision);
      }
      writeBrowserSyncBackup(payload);
      setData(payload);
    } catch {
      // Keep current state intact on transient network hiccup
    }
  }, []);

  const fetchFleet = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const payload = await apiRequest<FleetApiResponse>('/api/fleet');
      if (typeof payload.storeRevision === 'number') {
        lastRevisionRef.current = Math.max(lastRevisionRef.current, payload.storeRevision);
      }
      const serverMs = getLatestSyncMsFromPayload(payload);
      const localBackup = readBrowserSyncBackup();
      if (localBackup && localBackup.latestMs > serverMs + 5_000) {
        setRecoverableBackup(localBackup);
      } else {
        setRecoverableBackup(null);
        writeBrowserSyncBackup(payload);
      }
      setData(payload);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load fleet data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchFleet();
  }, [fetchFleet]);

  useEffect(() => {
    if (data && !recoverableBackup) {
      writeBrowserSyncBackup(data);
    }
  }, [data, recoverableBackup]);

  const handleRestoreBrowserBackup = async () => {
    if (!recoverableBackup) return;
    setRestoringBackup(true);
    try {
      const res = await apiRequest<
        FleetApiResponse & {
          restoredVehicles?: number;
          restoredChallans?: number;
          restoredPayments?: number;
        }
      >('/api/fleet/restore-snapshot', {
        method: 'POST',
        body: JSON.stringify({
          lastRunAt: recoverableBackup.lastRunAt,
          vehicles: recoverableBackup.vehicles,
          challans: recoverableBackup.challans,
          payments: recoverableBackup.payments,
        }),
      });
      setRecoverableBackup(null);
      applyServerState(res);
      writeBrowserSyncBackup(res);
      showNotice(
        'success',
        `Restored newer sync data (${res.restoredVehicles || 0} vehicles, ${res.restoredChallans || 0} challans, ${res.restoredPayments || 0} payments).`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to restore local backup.');
    } finally {
      setRestoringBackup(false);
    }
  };

  // Real-time multi-system sync across all devices connected to the network
  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    let source: EventSource | null = null;
    let syncTimer: number | null = null;

    const scheduleSync = () => {
      if (syncTimer !== null) window.clearTimeout(syncTimer);
      syncTimer = window.setTimeout(() => {
        syncTimer = null;
        syncFleetSilently();
      }, 250);
    };

    try {
      source = new EventSource('/api/events');
      source.addEventListener('connected', (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as { revision?: number };
          if (typeof parsed.revision === 'number' && parsed.revision > lastRevisionRef.current) {
            scheduleSync();
          }
        } catch {
          // ignore malformed event
        }
      });
      source.addEventListener('store:updated', (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as { revision?: number };
          if (typeof parsed.revision === 'number' && parsed.revision > lastRevisionRef.current) {
            scheduleSync();
          }
        } catch {
          scheduleSync();
        }
      });
    } catch {
      // EventSource not available
    }

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'hidden') return;
      scheduleSync();
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        syncFleetSilently();
      }
    }, 30_000);

    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.clearInterval(pollTimer);
      if (syncTimer !== null) window.clearTimeout(syncTimer);
      if (source) source.close();
    };
  }, [syncFleetSilently]);

  // Listen for instant receipt auto-capture, extension main-world API proxy, AND zero-extension window.opener portal bridge
  useEffect(() => {
    const isAllowedPortalOrigin = (origin: string): boolean => {
      try {
        const u = new URL(origin);
        if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
        const h = u.hostname.toLowerCase();
        return (
          h.endsWith('.gov.in') ||
          h.endsWith('.nic.in') ||
          h.endsWith('.mahait.org') ||
          h.endsWith('.sbiepay.sbi') ||
          h.endsWith('.onlinesbi.sbi') ||
          h.endsWith('.onlinesbi.com') ||
          h.endsWith('.sbi.co.in') ||
          h.endsWith('.billdesk.com') ||
          h.endsWith('.paygov.org.in') ||
          h.endsWith('.razorpay.com') ||
          h.endsWith('.payu.in') ||
          h.endsWith('.ccavenue.com') ||
          h.endsWith('.npci.org.in')
        );
      } catch {
        return false;
      }
    };

    const onMessage = (ev: MessageEvent) => {
      if (!ev.data || typeof ev.data !== 'object') return;

      // Cross-window bridge from an official government portal tab opened via FleetChallan (rel="opener")
      // Works across ALL browsers (Chrome, Edge, Firefox, Safari) with ZERO CORS / IAP cookie errors!
      if (
        ev.data.type === 'FLEETCHALLAN_PORTAL_API_REQ' &&
        typeof ev.data.reqId === 'string' &&
        ev.source &&
        ev.source !== window &&
        isAllowedPortalOrigin(ev.origin)
      ) {
        const targetWin = ev.source as Window;
        const targetOrigin = ev.origin;
        const reqId = ev.data.reqId;
        const path = String(ev.data.path || '');
        if (path !== '/api/payments/read-captcha' && path !== '/api/payments/auto-receipt') {
          try {
            targetWin.postMessage(
              { type: 'FLEETCHALLAN_PORTAL_API_RES', reqId, data: { ok: false, error: 'Disallowed path' } },
              targetOrigin,
            );
          } catch {
            // ignore
          }
          return;
        }
        try {
          targetWin.postMessage({ type: 'FLEETCHALLAN_PORTAL_API_ACK', reqId }, targetOrigin);
        } catch {
          // ignore
        }
        fetch(path, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ev.data.body || {}),
        })
          .then(async (r) => {
            const parsed = await r.json().catch(() => ({ ok: false, error: `Server HTTP ${r.status}` }));
            if (path === '/api/payments/auto-receipt' && parsed && parsed.ok) {
              syncFleetSilently();
              const reqBody = (ev.data.body && typeof ev.data.body === 'object' ? ev.data.body : {}) as {
                challanId?: string;
                challanNo?: string;
                referenceNo?: string;
                portalName?: string;
              };
              const tx = parsed.transaction as { referenceNo?: string; challanNumbers?: string[] } | undefined;
              window.postMessage(
                {
                  type: 'FLEETCHALLAN_RECEIPT_CAPTURED',
                  receipt: {
                    challanId: reqBody.challanId,
                    challanNo: reqBody.challanNo || tx?.challanNumbers?.[0],
                    referenceNo: reqBody.referenceNo || tx?.referenceNo,
                    portalName: reqBody.portalName,
                    transaction: parsed.transaction || null,
                  },
                },
                '*',
              );
              showNotice(
                'success',
                `Receipt auto-saved & downloading${tx?.challanNumbers?.length ? ` for ${tx.challanNumbers.join(', ')}` : ''}${tx?.referenceNo ? ` (Ref: ${tx.referenceNo})` : ''}.`,
              );
            }
            try {
              targetWin.postMessage({ type: 'FLEETCHALLAN_PORTAL_API_RES', reqId, data: parsed }, targetOrigin);
            } catch {
              // ignore
            }
          })
          .catch((err) => {
            try {
              targetWin.postMessage(
                {
                  type: 'FLEETCHALLAN_PORTAL_API_RES',
                  reqId,
                  data: { ok: false, error: err instanceof Error ? err.message : 'App API call failed' },
                },
                targetOrigin,
              );
            } catch {
              // ignore
            }
          });
        return;
      }

      // Same-window messages from optional Chrome/Edge Companion Extension
      if (ev.source !== window) return;
      if (ev.data.type === 'FLEETCHALLAN_RECEIPT_CAPTURED' && ev.data.receipt) {
        const rec = ev.data.receipt as { challanNo?: string; referenceNo?: string };
        syncFleetSilently();
        showNotice(
          'success',
          `Receipt auto-updated after payment${rec.challanNo ? ` for ${rec.challanNo}` : ''}${rec.referenceNo ? ` (Ref: ${rec.referenceNo})` : ''}.`,
        );
        return;
      }
      if (ev.data.type === 'FLEETCHALLAN_EXT_API_REQ' && typeof ev.data.reqId === 'string') {
        const reqId = ev.data.reqId;
        const path = String(ev.data.path || '');
        if (path !== '/api/payments/read-captcha' && path !== '/api/payments/auto-receipt') {
          window.postMessage(
            { type: 'FLEETCHALLAN_EXT_API_RES', reqId, data: { ok: false, error: 'Disallowed path' } },
            '*',
          );
          return;
        }
        window.postMessage({ type: 'FLEETCHALLAN_EXT_API_ACK', reqId }, '*');
        fetch(path, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ev.data.body || {}),
        })
          .then(async (r) => {
            const parsed = await r.json().catch(() => ({ ok: false, error: `Server HTTP ${r.status}` }));
            if (path === '/api/payments/auto-receipt' && parsed && parsed.ok) {
              syncFleetSilently();
            }
            window.postMessage({ type: 'FLEETCHALLAN_EXT_API_RES', reqId, data: parsed }, '*');
          })
          .catch((err) => {
            window.postMessage(
              {
                type: 'FLEETCHALLAN_EXT_API_RES',
                reqId,
                data: { ok: false, error: err instanceof Error ? err.message : 'App API call failed' },
              },
              '*',
            );
          });
      }
    };
    window.addEventListener('message', onMessage);
    const pingTimer = window.setTimeout(() => {
      try {
        window.postMessage({ type: 'FLEETCHALLAN_PING_EXT' }, '*');
      } catch {
        // ignore
      }
    }, 300);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(pingTimer);
    };
  }, [syncFleetSilently, showNotice]);

  const applyServerState = (payload: Partial<FleetApiResponse>) => {
    if (typeof payload.storeRevision === 'number') {
      lastRevisionRef.current = Math.max(lastRevisionRef.current, payload.storeRevision);
    }
    setData((prev) => {
      const vehicles = Array.isArray(payload.vehicles) ? payload.vehicles : prev?.vehicles || [];
      const challans = Array.isArray(payload.challans) ? payload.challans : prev?.challans || [];
      const payments = Array.isArray(payload.payments) ? payload.payments : prev?.payments || [];
      const portals = Array.isArray(payload.portals) ? payload.portals : prev?.portals || [];
      const autoCheck = payload.autoCheck || prev?.autoCheck || {
        enabled: true,
        intervalHours: 12,
        portalsEnabled: portals.map((p) => p.id),
        lastRunAt: null,
        nextRunAt: null,
      };
      return {
        vehicles,
        challans,
        payments,
        portals,
        autoCheck,
        scanLogs: Array.isArray(payload.scanLogs) ? payload.scanLogs : prev?.scanLogs || [],
        echallanAppStatus: payload.echallanAppStatus || prev?.echallanAppStatus || {
          configured: false,
          baseUrlHost: 'api.echallan.app',
        },
        apiSathiStatus: payload.apiSathiStatus || prev?.apiSathiStatus || {
          configured: false,
          baseUrlHost: 'apisathi.in',
        },
        fetchProvider: payload.fetchProvider || prev?.fetchProvider || 'echallan_app',
        syncProgress: payload.syncProgress || {
          totalVehicles: vehicles.length,
          syncedCount: 0,
          pendingCount: vehicles.length,
          failedCount: 0,
          pendingRegNos: vehicles.map((v) => v.regNo),
        },
        alertConfig: payload.alertConfig || prev?.alertConfig || {
          enabled: true,
          leadDays: 30,
          repeatEveryDays: 7,
          whatsappEnabled: true,
          emailEnabled: true,
          whatsappNumbers: [],
          emails: [],
          documentTypes: [
            'fitnessValidUpto',
            'taxValidUpto',
            'permitValidUpto',
            'insuranceValidUpto',
            'pucValidUpto',
          ],
          lastEvaluatedAt: null,
        },
        alertActiveItems: Array.isArray(payload.alertActiveItems)
          ? payload.alertActiveItems
          : prev?.alertActiveItems || [],
        alertLogs: Array.isArray(payload.alertLogs) ? payload.alertLogs : prev?.alertLogs || [],
        alertProviders: payload.alertProviders || prev?.alertProviders || {
          whatsappConfigured: false,
          whatsappProvider: 'manual_link',
          emailConfigured: false,
          emailProvider: 'manual_link',
        },
        registeredProfile: payload.registeredProfile || prev?.registeredProfile || {
          companyName: 'SBT Logistics Service',
          contactName: 'SBT Logistics Service',
          email: 'harjeetgs.hs@gmail.com',
          phone: '8318032033',
          cityState: 'India',
          updatedAt: new Date().toISOString(),
        },
        legalConsent:
          payload.legalConsent !== undefined ? payload.legalConsent : prev?.legalConsent ?? null,
        apiMode: payload.apiMode || prev?.apiMode || 'sandbox',
      };
    });
  };

  const handleChangeFetchProvider = async (provider: FetchProviderId) => {
    try {
      const res = await apiRequest<FleetApiResponse>('/api/providers/select', {
        method: 'POST',
        body: JSON.stringify({ provider }),
      });
      applyServerState(res);
      showNotice(
        'success',
        `Active fetch provider switched to ${provider === 'api_sathi' ? 'API Sathi' : 'eChallan.app'}.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to switch fetch provider.');
    }
  };

  const handleSyncCompliance = async (regNos?: string[]) => {
    const scopeKey = regNos && regNos.length === 1 ? regNos[0] : '__ALL__';
    setSyncingComplianceRegNo(scopeKey);
    try {
      const res = await apiRequest<
        FleetApiResponse & {
          updatedCount?: number;
          failedCount?: number;
          permitFoundCount?: number;
          permitMissingFromProviderCount?: number;
          providerUsed?: FetchProviderId;
          stoppedReason?: string | null;
          stoppedMessage?: string | null;
          requiresLiveApi?: boolean;
        }
      >('/api/compliance/sync', {
        method: 'POST',
        body: JSON.stringify({
          regNos,
          provider: data?.fetchProvider,
          refresh: true,
        }),
      });
      applyServerState(res);
      const providerLabel = (res.providerUsed || data?.fetchProvider) === 'api_sathi' ? 'API Sathi' : 'eChallan.app';
      if (res.requiresLiveApi) {
        showNotice(
          'info',
          `Live key not configured for ${providerLabel}. Add ECHALLAN_API_KEY or APISATHI_API_KEY in Settings -> Secrets, or switch provider.`,
        );
      } else if (res.stoppedReason) {
        showNotice(
          'error',
          `Synced ${res.updatedCount || 0} vehicle(s) via ${providerLabel} before pausing (${res.stoppedReason}): ${res.stoppedMessage || 'Check API balance/key.'}`,
        );
      } else if ((res.updatedCount || 0) > 0) {
        const npFound = res.permitFoundCount || 0;
        const npOmitted = res.permitMissingFromProviderCount || 0;
        if (npOmitted > 0 && npFound === 0) {
          showNotice(
            'success',
            `Synced Road Tax, Fitness, Insurance & PUC for ${res.updatedCount} vehicle${res.updatedCount === 1 ? '' : 's'} via ${providerLabel}. Note: ${providerLabel}'s RC API omits National Permit — click Fetch National Permit or verify on Parivahan NP.`,
          );
        } else {
          showNotice(
            'success',
            `Synced live RTO compliance (Road Tax, Fitness, Insurance, PUC${npFound > 0 ? ', National Permit' : ''}) for ${res.updatedCount} vehicle${res.updatedCount === 1 ? '' : 's'} via ${providerLabel}.`,
          );
        }
      } else {
        showNotice(
          'info',
          res.stoppedMessage || `No RTO compliance updates returned from ${providerLabel}.`,
        );
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to sync vehicle compliance.');
    } finally {
      setSyncingComplianceRegNo(null);
    }
  };

  const handleSyncNationalPermit = async (regNos?: string[]) => {
    const scopeKey = regNos && regNos.length === 1 ? regNos[0] : '__ALL__';
    setSyncingPermitRegNo(scopeKey);
    try {
      const res = await apiRequest<
        FleetApiResponse & {
          updatedCount?: number;
          foundCount?: number;
          notAvailableCount?: number;
          failedCount?: number;
          providerUsed?: string;
          stoppedReason?: string | null;
          stoppedMessage?: string | null;
        }
      >('/api/permit/sync', {
        method: 'POST',
        body: JSON.stringify({
          regNos,
          provider: data?.fetchProvider,
        }),
      });
      applyServerState(res);
      const providerLabel =
        res.providerUsed === 'dedicated_np_api'
          ? 'National Permit API'
          : res.providerUsed === 'api_sathi'
            ? 'API Sathi (vehicle-rc-v1)'
            : 'eChallan.app RC';
      if (res.stoppedReason) {
        showNotice(
          'error',
          `National Permit fetch paused (${res.stoppedReason}): ${res.stoppedMessage || `${providerLabel} is temporarily unavailable. Verify directly on Parivahan NP.`}`,
        );
      } else if ((res.foundCount || 0) > 0) {
        showNotice(
          'success',
          `Fetched live National Permit validity for ${res.foundCount} vehicle${res.foundCount === 1 ? '' : 's'} via ${providerLabel}.`,
        );
      } else {
        showNotice(
          'info',
          `Checked ${res.updatedCount || 0} vehicle(s) via ${providerLabel} — National Permit date was not returned by the RC API. Use the Parivahan NP link or Edit to record it.`,
        );
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to fetch National Permit status.');
    } finally {
      setSyncingPermitRegNo(null);
    }
  };

  const handleSyncVltd = async (regNos?: string[]) => {
    const scopeKey = regNos && regNos.length === 1 ? regNos[0] : '__ALL__';
    setSyncingVltdRegNo(scopeKey);
    try {
      const res = await apiRequest<
        FleetApiResponse & {
          updatedCount?: number;
          foundCount?: number;
          notAvailableCount?: number;
          failedCount?: number;
          providerUsed?: FetchProviderId;
          dedicatedVltdConfigured?: boolean;
          stoppedReason?: string | null;
          stoppedMessage?: string | null;
        }
      >('/api/vltd/sync', {
        method: 'POST',
        body: JSON.stringify({
          regNos,
          provider: data?.fetchProvider,
          refresh: false,
        }),
      });
      applyServerState(res);
      const providerLabel = res.dedicatedVltdConfigured
        ? 'VLTD Portal API'
        : (res.providerUsed || data?.fetchProvider) === 'api_sathi'
          ? 'API Sathi'
          : 'Vahan / eChallan.app';

      if (res.stoppedReason) {
        showNotice(
          'error',
          `VLTD fetch paused (${res.stoppedReason}): ${res.stoppedMessage || 'Check portal API credentials.'}`,
        );
      } else if ((res.foundCount || 0) > 0) {
        showNotice(
          'success',
          `Fetched live AIS-140 VLTD status for ${res.foundCount} vehicle${res.foundCount === 1 ? '' : 's'} via ${providerLabel}.`,
        );
      } else if ((res.updatedCount || 0) > 0) {
        showNotice(
          'info',
          `Checked ${res.updatedCount} vehicle${res.updatedCount === 1 ? '' : 's'} via ${providerLabel} — VLTD device fields are not exposed in this RC API response. Add VLTD_API_URL in Settings -> Secrets for automated AIS-140 feed, or click "Vahan VLTD" on any row to verify and save.`,
        );
      } else {
        showNotice(
          'info',
          res.stoppedMessage || `No VLTD records updated from ${providerLabel}.`,
        );
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to fetch VLTD status.');
    } finally {
      setSyncingVltdRegNo(null);
    }
  };

  const handleRunAutoCheck = async (portals?: PortalId[]) => {
    setIsCheckingAll(true);
    try {
      const res = await apiRequest<
        FleetApiResponse & {
          scanLog: { vehiclesScanned: number; newChallansFound: number };
          requiresLiveApi?: boolean;
          completedInRun?: number;
          paidUpdatedCount?: number;
          cachedSourceCount?: number;
          complianceUpdatedCount?: number;
          providerUsed?: FetchProviderId;
          providerUnavailableCount?: number;
          providerMessage?: string | null;
          providerLastRefreshedAt?: string | null;
          stoppedReason?: string | null;
          stoppedMessage?: string | null;
        }
      >('/api/check/run', {
        method: 'POST',
        body: JSON.stringify({ portals, provider: data?.fetchProvider, forceRefresh: true }),
      });
      applyServerState(res);
      const paidUpdated = res.paidUpdatedCount || 0;
      const cachedCount = res.cachedSourceCount || 0;
      const providerLabel = (res.providerUsed || data?.fetchProvider) === 'api_sathi' ? 'API Sathi' : 'eChallan.app';
      if (res.requiresLiveApi) {
        showNotice(
          'info',
          `No live API key configured for ${providerLabel} yet. Add ECHALLAN_API_KEY or APISATHI_API_KEY in Settings -> Secrets, or switch provider.`,
        );
      } else if (res.stoppedReason) {
        showNotice(
          'error',
          `Synced ${res.completedInRun || 0} vehicle(s) via ${providerLabel} before pausing (${res.stoppedReason}): ${res.stoppedMessage || 'Check API balance/key.'} ${res.syncProgress.pendingCount} vehicle(s) still pending — click "Resume Pending" once resolved.`,
        );
      } else if ((res.providerUnavailableCount || 0) > 0 && res.scanLog.newChallansFound === 0 && paidUpdated === 0) {
        showNotice(
          'info',
          `${providerLabel} reported upstream portal unavailable (${res.providerMessage || 'State RTO / Parivahan temporarily down'}). You can switch to ${providerLabel === 'API Sathi' ? 'eChallan.app' : 'API Sathi'} in the top bar and retry.`,
        );
      } else if (paidUpdated > 0 || res.scanLog.newChallansFound > 0) {
        const parts: string[] = [];
        if (paidUpdated > 0) {
          parts.push(`${paidUpdated} challan${paidUpdated > 1 ? 's' : ''} updated to Paid`);
        }
        if (res.scanLog.newChallansFound > 0) {
          parts.push(
            `${res.scanLog.newChallansFound} new challan${res.scanLog.newChallansFound > 1 ? 's' : ''}`,
          );
        }
        showNotice(
          'success',
          `${providerLabel} synced ${res.completedInRun ?? res.scanLog.vehiclesScanned} vehicles — ${parts.join(', ')}.`,
        );
      } else if (cachedCount > 0) {
        const refreshedLabel = res.providerLastRefreshedAt
          ? ` (last refreshed ${formatDateTime(res.providerLastRefreshedAt)})`
          : '';
        showNotice(
          'info',
          `Checked ${res.completedInRun ?? res.scanLog.vehiclesScanned} vehicles via ${providerLabel} (cached snapshot${refreshedLabel}). For recently paid challans, click "Mark Paid" or upload your receipt to update immediately.`,
        );
      } else {
        showNotice(
          'success',
          `${providerLabel} synced ${res.completedInRun ?? res.scanLog.vehiclesScanned} vehicles — no new pending challans.`,
        );
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Portal sync failed.');
    } finally {
      setIsCheckingAll(false);
    }
  };

  const handleResumePending = async () => {
    setIsCheckingAll(true);
    try {
      const res = await apiRequest<
        FleetApiResponse & {
          scanLog: { vehiclesScanned: number; newChallansFound: number };
          requiresLiveApi?: boolean;
          completedInRun?: number;
          paidUpdatedCount?: number;
          providerUsed?: FetchProviderId;
          stoppedReason?: string | null;
          stoppedMessage?: string | null;
        }
      >('/api/check/resume-pending', {
        method: 'POST',
        body: JSON.stringify({ provider: data?.fetchProvider }),
      });
      applyServerState(res);
      const paidUpdated = res.paidUpdatedCount || 0;
      const providerLabel = (res.providerUsed || data?.fetchProvider) === 'api_sathi' ? 'API Sathi' : 'eChallan.app';
      if (res.requiresLiveApi) {
        showNotice(
          'info',
          `Add ${providerLabel === 'API Sathi' ? 'APISATHI_API_KEY' : 'ECHALLAN_API_KEY'} in Settings -> Secrets to run automated pending sync.`,
        );
      } else if (res.stoppedReason) {
        showNotice(
          'error',
          `Completed ${res.completedInRun || 0} pending vehicle(s) via ${providerLabel}, paused on ${res.stoppedReason} (${res.stoppedMessage || 'insufficient balance or key error'}). ${res.syncProgress.pendingCount} of ${res.syncProgress.totalVehicles} still pending.`,
        );
      } else {
        const paidPart = paidUpdated > 0 ? `, ${paidUpdated} updated to Paid` : '';
        showNotice(
          'success',
          res.syncProgress.pendingCount === 0
            ? `All ${res.syncProgress.totalVehicles} fleet vehicles are now synced via ${providerLabel} (${res.completedInRun || 0} checked in this run, ${res.scanLog.newChallansFound} new challan${res.scanLog.newChallansFound === 1 ? '' : 's'}${paidPart}).`
            : `Synced ${res.completedInRun || 0} pending vehicle(s) via ${providerLabel}${paidPart}. ${res.syncProgress.pendingCount} remaining.`,
        );
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to resume pending checks.');
    } finally {
      setIsCheckingAll(false);
    }
  };

  const handleCheckSingleVehicle = async (
    regNo: string,
    portalId?: PortalId,
  ): Promise<string | void> => {
    if (data?.apiMode !== 'live') {
      setManualSyncVehicleReg(regNo);
      return;
    }
    setCheckingRegNos((prev) => new Set(prev).add(regNo));
    try {
      const res = await apiRequest<
        FleetApiResponse & {
          scanLog: { newChallansFound: number };
          paidUpdatedCount?: number;
          cachedSourceCount?: number;
          complianceUpdatedCount?: number;
          providerUsed?: FetchProviderId;
          providerUnavailableCount?: number;
          providerMessage?: string | null;
          providerLastRefreshedAt?: string | null;
        }
      >('/api/check/run', {
        method: 'POST',
        body: JSON.stringify({
          regNos: [regNo],
          portals: portalId ? [portalId] : undefined,
          provider: data?.fetchProvider,
          forceRefresh: true,
        }),
      });
      applyServerState(res);
      const paidUpdated = res.paidUpdatedCount || 0;
      const isCached = (res.cachedSourceCount || 0) > 0;
      const providerLabel = (res.providerUsed || data?.fetchProvider) === 'api_sathi' ? 'API Sathi' : 'eChallan.app';
      let msg: string;
      if ((res.providerUnavailableCount || 0) > 0 && res.scanLog.newChallansFound === 0 && paidUpdated === 0) {
        msg = `${regNo}: ${providerLabel} reported upstream portal unavailable (${res.providerMessage || 'Parivahan/RTO busy'}). Switch to ${providerLabel === 'API Sathi' ? 'eChallan.app' : 'API Sathi'} or retry shortly.`;
        showNotice('info', msg);
      } else if (paidUpdated > 0) {
        msg = `${regNo}: updated ${paidUpdated} paid challan${paidUpdated > 1 ? 's' : ''} via ${providerLabel}!`;
        showNotice('success', msg);
      } else if (res.scanLog.newChallansFound > 0) {
        msg = `${regNo}: found ${res.scanLog.newChallansFound} new challan via ${providerLabel}.`;
        showNotice('success', msg);
      } else if (isCached) {
        const refreshedLabel = res.providerLastRefreshedAt
          ? ` (last refreshed ${formatDateTime(res.providerLastRefreshedAt)})`
          : '';
        msg = `${regNo}: ${providerLabel} returned cached snapshot${refreshedLabel} — recent portal payments may not appear there yet. Click "Mark Paid" or upload your receipt to update immediately.`;
        showNotice('info', msg);
      } else {
        msg = `${regNo}: checked via ${providerLabel} — status up to date.`;
        showNotice('success', msg);
      }
      return msg;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : `Check failed for ${regNo}.`;
      showNotice('error', errMsg);
      return errMsg;
    } finally {
      setCheckingRegNos((prev) => {
        const next = new Set(prev);
        next.delete(regNo);
        return next;
      });
    }
  };

  const handleManualSyncSave = async (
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
  ) => {
    const res = await apiRequest<
      FleetApiResponse & { addedCount: number; updatedCount: number }
    >(`/api/vehicles/${encodeURIComponent(regNo)}/manual-sync`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res);
    if (payload.challans.length === 0) {
      showNotice('success', `${regNo} marked verified clear (0 pending challans).`);
    } else {
      showNotice(
        'success',
        `${regNo} synced: ${res.addedCount} added, ${res.updatedCount} updated.`,
      );
    }
  };

  const handleDeleteChallan = async (id: string) => {
    try {
      const res = await apiRequest<FleetApiResponse>(
        `/api/challans/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      );
      applyServerState(res);
      showNotice('success', 'Challan record removed from ledger.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to delete challan.');
    }
  };

  const handleClearSampleData = async () => {
    setClearingSample(true);
    try {
      const res = await apiRequest<FleetApiResponse & { removedCount: number }>(
        '/api/fleet/clear-sample',
        { method: 'POST' },
      );
      applyServerState(res);
      showNotice(
        'success',
        `Cleared ${res.removedCount} sample placeholder challan${res.removedCount === 1 ? '' : 's'}. All 52 vehicles and your real synced records are preserved.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to clear sample records.');
    } finally {
      setClearingSample(false);
    }
  };

  const triggerReceiptDownload = (url?: string | null) => {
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
  };

  const handleConfirmPayment = async (payload: {
    challanIds: string[];
    mode: PaymentMode;
    referenceNo: string;
    remarks: string;
    paidAmountOverride?: number;
    originalReceiptDataUrl?: string;
  }): Promise<PaymentTransaction> => {
    const res = await apiRequest<
      FleetApiResponse & { transaction: PaymentTransaction; receiptPdfUrl?: string }
    >('/api/payments/pay', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res);
    showNotice(
      'success',
      `Payment ${res.transaction.receiptNo} recorded (${formatInr(res.transaction.totalAmount)}) — receipt PDF saved in system.`,
    );
    return res.transaction;
  };

  const handleUpdateChallanStatus = async (id: string, status: ChallanStatus) => {
    try {
      const res = await apiRequest<
        FleetApiResponse & { transaction?: PaymentTransaction | null; receiptPdfUrl?: string | null }
      >(
        `/api/challans/${encodeURIComponent(id)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        },
      );
      applyServerState(res);
      if (status === 'paid' && res.receiptPdfUrl) {
        triggerReceiptDownload(res.receiptPdfUrl);
      }
      showNotice(
        'success',
        status === 'paid'
          ? 'Challan marked Paid — Receipt PDF auto-downloaded & permanently saved in system.'
          : `Challan status updated to ${status}.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to update status.');
    }
  };

  const handleMarkBatchPaid = async (selected: ChallanRecord[]) => {
    const unpaid = selected.filter((c) => c.status !== 'paid');
    if (unpaid.length === 0) return;
    try {
      const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(2, 14);
      const total = unpaid.reduce(
        (s, c) => s + (typeof c.echallanPrice === 'number' ? c.echallanPrice : c.amount),
        0,
      );
      const tx = await handleConfirmPayment({
        challanIds: unpaid.map((c) => c.id),
        mode: 'Parivahan e-Challan Gateway',
        referenceNo: `PAID-${stamp}`,
        remarks: `Batch marked Paid (${unpaid.length} challans)`,
        paidAmountOverride: total,
      });
      if (tx?.id) {
        triggerReceiptDownload(`/api/payments/${encodeURIComponent(tx.id)}/receipt`);
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to mark selected challans paid.');
    }
  };

  const handleSaveVehicle = async (
    regNo: string,
    patch: {
      newRegNo?: string;
      yearMfg: number;
      make: string;
      rtoName: string;
      chassisNo: string;
      engineNo: string;
      regDate: string;
      rto: RtoComplianceDates;
      vltd?: Partial<VltdStatusInfo>;
    },
  ) => {
    const res = await apiRequest<FleetApiResponse & { vehicle?: Vehicle; renamedFrom?: string }>(
      `/api/vehicles/${encodeURIComponent(regNo)}`,
      {
        method: 'PUT',
        body: JSON.stringify(patch),
      },
    );
    applyServerState(res);
    if (res.vehicle && res.vehicle.regNo !== regNo && selectedVehicleReg === regNo) {
      setSelectedVehicleReg(res.vehicle.regNo);
    }
    showNotice(
      'success',
      res.renamedFrom && res.vehicle
        ? `Updated vehicle ${res.renamedFrom} → ${res.vehicle.regNo} and synced related records.`
        : `Updated RC & RTO details for ${res.vehicle?.regNo || regNo}.`,
    );
  };

  const handleDeleteVehicle = async (regNo: string) => {
    try {
      const res = await apiRequest<
        FleetApiResponse & { deletedRegNo?: string; removedChallans?: number }
      >(`/api/vehicles/${encodeURIComponent(regNo)}`, {
        method: 'DELETE',
      });
      applyServerState(res);
      if (selectedVehicleReg === regNo) {
        setSelectedVehicleReg(null);
      }
      if (manualSyncVehicleReg === regNo) {
        setManualSyncVehicleReg(null);
      }
      const chRemoved = res.removedChallans || 0;
      showNotice(
        'success',
        chRemoved > 0
          ? `Deleted vehicle ${regNo} and ${chRemoved} associated challan record${chRemoved === 1 ? '' : 's'}.`
          : `Deleted vehicle ${regNo} from fleet register.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : `Unable to delete vehicle ${regNo}.`);
    }
  };

  const handleAcceptConsent = async (payload: {
    acceptedByName: string;
    organization: string;
    email: string;
    phone: string;
    place: string;
    dependencyConsent: boolean;
    indemnificationConsent: boolean;
  }) => {
    const res = await apiRequest<FleetApiResponse>('/api/consent/accept', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res);
    setShowLegalModal(false);
    showNotice(
      'success',
      `Legal Terms, Dependency Consent & Indemnification Agreement executed by ${payload.acceptedByName}.`,
    );
  };

  const handleAddVehicle = async (payload: {
    regNo: string;
    yearMfg: number;
    chassisNo: string;
    engineNo: string;
    regDate: string;
  }) => {
    const res = await apiRequest<FleetApiResponse & { created: boolean }>('/api/vehicles', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res);
    showNotice(
      'success',
      res.created
        ? `Added ${payload.regNo.toUpperCase()} to fleet register.`
        : `Updated existing vehicle ${payload.regNo.toUpperCase()}.`,
    );
  };

  const handleImportRows = async (
    rows: Array<{
      regNo: string;
      yearMfg: number;
      chassisNo: string;
      engineNo: string;
      regDate: string;
    }>,
  ) => {
    const res = await apiRequest<
      FleetApiResponse & { createdCount: number; updatedCount: number }
    >('/api/vehicles/import', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    });
    applyServerState(res);
    showNotice(
      'success',
      `Imported sheet: ${res.createdCount} added, ${res.updatedCount} updated.`,
    );
  };

  const handleAddChallan = async (payload: {
    challanNo: string;
    vehicleRegNo: string;
    portalId: PortalId;
    category: 'traffic' | 'rto' | 'overload' | 'court';
    offense: string;
    section: string;
    location: string;
    issuedDate: string;
    dueDate: string;
    amount: number;
    status: ChallanStatus;
  }) => {
    const res = await apiRequest<FleetApiResponse>('/api/challans', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res);
    showNotice(
      'success',
      `Logged challan ${payload.challanNo.toUpperCase()} for ${payload.vehicleRegNo}.`,
    );
  };

  const handleSyncPaymentStatus = async (opts?: {
    vehicleRegNos?: string[];
    challanIds?: string[];
  }) => {
    setSyncingPaymentStatus(true);
    try {
      const res = await apiRequest<
        FleetApiResponse & {
          vehiclesChecked: number;
          newlyPaidCount: number;
          providerUsed?: FetchProviderId;
          portalSyncedAt?: string | null;
          cachedSnapshotCount?: number;
          stoppedReason?: string | null;
          stoppedMessage?: string | null;
        }
      >('/api/payments/sync-status', {
        method: 'POST',
        body: JSON.stringify({
          vehicleRegNos: opts?.vehicleRegNos,
          challanIds: opts?.challanIds,
          provider: data?.fetchProvider,
        }),
      });
      applyServerState(res);
      const providerLabel = res.providerUsed === 'api_sathi' ? 'API Sathi' : 'eChallan.app';
      const portalTimeLabel = res.portalSyncedAt ? formatDateTime(res.portalSyncedAt) : '';
      if (res.stoppedMessage && res.vehiclesChecked === 0) {
        showNotice('error', res.stoppedMessage);
      } else if (res.newlyPaidCount > 0) {
        showNotice(
          'success',
          `Auto-updated ${res.newlyPaidCount} newly paid challan${res.newlyPaidCount === 1 ? '' : 's'} from ${providerLabel}${portalTimeLabel ? ` (portal data ${portalTimeLabel})` : ''} and recorded in Payment History.`,
        );
      } else if (res.vehiclesChecked === 0) {
        showNotice('info', 'No pending unpaid challans to verify right now.');
      } else if ((res.cachedSnapshotCount || 0) > 0 && portalTimeLabel) {
        showNotice(
          'info',
          `Checked ${res.vehiclesChecked} vehicle${res.vehiclesChecked === 1 ? '' : 's'} via ${providerLabel} (portal snapshot from ${portalTimeLabel}) — no newer paid status yet. Payments made after ${portalTimeLabel} appear as soon as ${providerLabel} refreshes from Parivahan, or use Mark Paid / Receipt Upload for instant update.`,
        );
      } else {
        showNotice(
          'info',
          `Verified ${res.vehiclesChecked} vehicle${res.vehiclesChecked === 1 ? '' : 's'} via ${providerLabel} — no newly paid challans detected yet.`,
        );
      }
    } catch (err) {
      showNotice(
        'error',
        err instanceof Error ? err.message : 'Unable to sync newly paid challan status from portal.',
      );
    } finally {
      setSyncingPaymentStatus(false);
    }
  };

  const handleSaveAutoCheck = async (next: {
    enabled: boolean;
    intervalHours: number;
    portalsEnabled: PortalId[];
    fetchProvider?: FetchProviderId;
    autoPaymentSyncEnabled?: boolean;
    paymentSyncIntervalMinutes?: number;
  }) => {
    try {
      const res = await apiRequest<FleetApiResponse>('/api/autocheck/config', {
        method: 'PUT',
        body: JSON.stringify(next),
      });
      applyServerState(res);
      showNotice(
        'success',
        next.enabled
          ? `Auto-check enabled every ${next.intervalHours}h across ${next.portalsEnabled.length} portals (${(next.fetchProvider || data?.fetchProvider) === 'api_sathi' ? 'API Sathi' : 'eChallan.app'}).`
          : 'Auto-check settings saved.',
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to save schedule.');
    }
  };

  const handleSaveAlertConfig = async (next: Partial<AlertConfig>) => {
    const res = await apiRequest<FleetApiResponse>('/api/alerts/config', {
      method: 'PUT',
      body: JSON.stringify(next),
    });
    applyServerState(res);
    showNotice('success', 'Expiry alert recipients & reminder schedule saved.');
  };

  const handleDispatchAlerts = async (options: {
    forceResend?: boolean;
    itemKeys?: string[];
    markManualSent?: boolean;
  }) => {
    try {
      const res = await apiRequest<
        FleetApiResponse & {
          sentCount: number;
          failedCount: number;
          manualReadyCount: number;
          dueItemsCount: number;
          deliveries?: Array<{
            channel: 'whatsapp' | 'email';
            destination: string;
            status: 'sent' | 'manual_ready' | 'failed';
            provider: string;
            messageId?: string;
            response?: string;
            error?: string;
          }>;
          smtpResponses?: Array<{ to: string; provider: string; messageId?: string; response: string }>;
          errors?: Array<{ channel: 'whatsapp' | 'email'; to: string; provider: string; error: string }>;
          summary?: string;
          whatsappMessage: string;
          emailSubject: string;
          emailText: string;
        }
      >('/api/alerts/dispatch', {
        method: 'POST',
        body: JSON.stringify(options),
      });
      applyServerState(res);
      if (options.markManualSent) {
        showNotice(
          'success',
          `Logged reminder sent for ${res.dueItemsCount} document(s). Next follow-up scheduled in ${res.alertConfig.repeatEveryDays} days.`,
        );
      } else if (res.sentCount > 0 && res.failedCount === 0) {
        const smtpDetail =
          res.smtpResponses && res.smtpResponses.length > 0
            ? ` · SMTP: ${res.smtpResponses.map((r) => `${r.to} (${r.response})`).join(', ')}`
            : '';
        showNotice(
          'success',
          `Sent ${res.sentCount} notification(s) for ${res.dueItemsCount} expiring document(s)${smtpDetail}`,
        );
      } else if (res.failedCount > 0) {
        const errDetail =
          res.errors && res.errors.length > 0
            ? res.errors.map((e) => `${e.to}: ${e.error}`).join(' | ')
            : res.summary || `Delivery failed for ${res.failedCount} recipient(s).`;
        showNotice(
          'error',
          res.sentCount > 0
            ? `Delivered ${res.sentCount}, failed ${res.failedCount}: ${errDetail}`
            : errDetail,
        );
      } else if (res.dueItemsCount === 0) {
        showNotice('info', 'No expiry reminders are due right now.');
      } else {
        showNotice(
          'info',
          res.summary || `WhatsApp manual link ready for ${res.dueItemsCount} document(s).`,
        );
      }
      return res;
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to dispatch expiry alerts.');
      return null;
    }
  };

  const handleSendTestAlert = async () => {
    try {
      const res = await apiRequest<
        FleetApiResponse & {
          sentCount: number;
          failedCount: number;
          manualReadyCount: number;
          deliveries?: Array<{
            channel: 'whatsapp' | 'email';
            destination: string;
            status: 'sent' | 'manual_ready' | 'failed';
            provider: string;
            messageId?: string;
            response?: string;
            error?: string;
          }>;
          smtpResponses?: Array<{ to: string; provider: string; messageId?: string; response: string }>;
          errors?: Array<{ channel: 'whatsapp' | 'email'; to: string; provider: string; error: string }>;
          summary?: string;
          whatsappMessage: string;
          emailSubject: string;
          emailText: string;
        }
      >('/api/alerts/test', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      applyServerState(res);
      if (res.sentCount > 0 && res.failedCount === 0) {
        const smtpDetail =
          res.smtpResponses && res.smtpResponses.length > 0
            ? ` · SMTP: ${res.smtpResponses.map((r) => `${r.to} (${r.response})`).join(', ')}`
            : '';
        showNotice('success', `Test alert delivered to ${res.sentCount} recipient(s)${smtpDetail}`);
      } else if (res.failedCount > 0) {
        const errDetail =
          res.errors && res.errors.length > 0
            ? res.errors.map((e) => `${e.to}: ${e.error}`).join(' | ')
            : res.summary || `Test alert failed for ${res.failedCount} recipient(s).`;
        showNotice(
          'error',
          res.sentCount > 0
            ? `Test alert delivered to ${res.sentCount}, failed ${res.failedCount}: ${errDetail}`
            : errDetail,
        );
      } else {
        showNotice(
          'info',
          res.summary || 'WhatsApp test link ready (add an enabled Email Recipient for SMTP delivery).',
        );
      }
      return res;
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to send test alert.');
      return null;
    }
  };

  const handleMarkDocumentRenewed = async (payload: {
    regNo: string;
    docKey: RtoDocumentKey;
    newValidUpto: string;
  }) => {
    try {
      const res = await apiRequest<FleetApiResponse>('/api/alerts/mark-renewed', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      applyServerState(res);
      showNotice(
        'success',
        `Updated renewed validity date for ${payload.regNo} to ${payload.newValidUpto}. 7-day reminders cleared.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to update renewal date.');
    }
  };

  const handleSaveProfile = async (next: {
    companyName: string;
    contactName: string;
    email: string;
    phone: string;
    cityState: string;
  }) => {
    const res = await apiRequest<FleetApiResponse>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(next),
    });
    applyServerState(res);
    showNotice('success', `Updated registered profile for ${next.companyName}.`);
  };

  const sidebarCounts = useMemo(() => {
    if (!data) {
      return { vehicles: 0, pendingChallans: 0, rtoAlerts: 0, dueAlerts: 0, portals: 42, payments: 0 };
    }
    const pendingChallans = data.challans.filter((c) => c.status !== 'paid').length;
    const rtoAlerts = data.vehicles.filter((v) => {
      const a = countVehicleRtoAlerts(v);
      return a.expired > 0 || a.dueSoon > 0;
    }).length;
    const dueAlerts = (data.alertActiveItems || []).filter((i) => i.reminderDueNow).length;
    const paidInLedger = new Set<string>();
    for (const tx of data.payments) {
      tx.challanIds.forEach((id) => paidInLedger.add(id));
    }
    const extraPortalPaid = data.challans.filter(
      (c) => c.status === 'paid' && !paidInLedger.has(c.id),
    ).length;
    return {
      vehicles: data.vehicles.length,
      pendingChallans,
      rtoAlerts,
      dueAlerts,
      portals: data.portals.length,
      payments: data.payments.length + extraPortalPaid,
    };
  }, [data]);

  const sampleChallanCount = useMemo(() => {
    if (!data) return 0;
    return data.challans.filter(
      (c) => c.id.startsWith('chl-seed-') || c.id.startsWith('chl-sync-'),
    ).length;
  }, [data]);

  const selectedVehicle: Vehicle | null = useMemo(() => {
    if (!data || !selectedVehicleReg) return null;
    return data.vehicles.find((v) => v.regNo === selectedVehicleReg) || null;
  }, [data, selectedVehicleReg]);

  const manualSyncVehicle: Vehicle | null = useMemo(() => {
    if (!data || !manualSyncVehicleReg) return null;
    return data.vehicles.find((v) => v.regNo === manualSyncVehicleReg) || null;
  }, [data, manualSyncVehicleReg]);

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        counts={sidebarCounts}
        registeredProfile={data?.registeredProfile}
        legalAccepted={Boolean(data?.legalConsent?.accepted)}
        onOpenLegalTerms={() => setShowLegalModal(true)}
        apiMode={data?.apiMode || 'sandbox'}
        autoCheckEnabled={data?.autoCheck.enabled ?? true}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeSection={activeSection}
          isChecking={isCheckingAll}
          theme={theme}
          fetchProvider={data?.fetchProvider || 'echallan_app'}
          echallanConfigured={Boolean(data?.echallanAppStatus?.configured)}
          apiSathiConfigured={Boolean(data?.apiSathiStatus?.configured)}
          onChangeFetchProvider={handleChangeFetchProvider}
          onChangeTheme={setTheme}
          onRunAutoCheck={() => handleRunAutoCheck()}
          onOpenAddModal={() => setModalTab('vehicle')}
          onOpenNetworkModal={() => setShowNetworkModal(true)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {recoverableBackup && (
            <div className="px-4 py-3 rounded-lg border bg-amber-50 border-amber-300 text-amber-950 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <strong>Newer Sync Backup Found ({formatDateTime(recoverableBackup.savedAt)})</strong>
                <span className="block text-[11px] text-amber-900 mt-0.5">
                  The server restarted with an older snapshot. Click Restore to merge your latest synced compliance, VLTD, and challan records back immediately.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={restoringBackup}
                  onClick={handleRestoreBrowserBackup}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-amber-800 hover:bg-amber-900 rounded-md cursor-pointer disabled:opacity-60"
                >
                  {restoringBackup ? 'Restoring...' : 'Restore Latest Sync'}
                </button>
                <button
                  type="button"
                  onClick={() => setRecoverableBackup(null)}
                  className="px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between gap-3 ${
                notice.kind === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : notice.kind === 'info'
                    ? 'bg-blue-50 border-blue-200 text-blue-950'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-xs font-medium underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {loading ? (
            <div className="space-y-6" aria-label="Loading fleet data">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
                ))}
              </div>
              <div className="h-[460px] bg-white border border-slate-200 rounded-xl animate-pulse" />
            </div>
          ) : loadError || !data ? (
            <div className="p-8 bg-white border border-slate-200 rounded-xl text-center">
              <p className="text-sm font-semibold text-slate-900">Unable to load fleet register</p>
              <p className="text-xs text-slate-500 mt-1">{loadError}</p>
              <button
                type="button"
                onClick={fetchFleet}
                className="mt-4 px-4 py-2 text-xs font-medium text-white bg-blue-900 rounded-lg cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              {(data.syncProgress.pendingCount > 0 || sampleChallanCount > 0) && (
                <div className="px-4 py-3 bg-white border border-slate-200 rounded-xl flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 text-xs text-slate-600">
                  <div className="leading-relaxed tabular-nums">
                    <strong className="text-slate-900">
                      Fleet Live Sync Progress: {data.syncProgress.syncedCount} of {data.syncProgress.totalVehicles} synced
                    </strong>
                    <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
                    <strong className={data.syncProgress.pendingCount > 0 ? 'text-blue-900' : 'text-emerald-700'}>
                      {data.syncProgress.pendingCount} pending
                    </strong>
                    {data.syncProgress.failedCount > 0 && (
                      <>
                        <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
                        <span className="text-red-700 font-medium">
                          {data.syncProgress.failedCount} errored (e.g. balance/key)
                        </span>
                      </>
                    )}
                    {!data.echallanAppStatus?.configured && !data.apiSathiStatus?.configured && data.apiMode === 'sandbox' && (
                      <span className="block text-[11px] text-slate-500 mt-0.5">
                        Configure <code className="font-mono text-slate-700">ECHALLAN_API_KEY</code> or{' '}
                        <code className="font-mono text-slate-700">APISATHI_API_KEY</code> in Settings → Secrets to complete all pending trucks automatically.
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {data.syncProgress.pendingCount > 0 && (
                      <button
                        type="button"
                        disabled={isCheckingAll}
                        onClick={handleResumePending}
                        className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-900 border border-blue-900 rounded-lg hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        {isCheckingAll
                          ? 'Syncing Pending...'
                          : `Resume Pending (${data.syncProgress.pendingCount})`}
                      </button>
                    )}
                    {sampleChallanCount > 0 && (
                      <button
                        type="button"
                        disabled={clearingSample}
                        onClick={handleClearSampleData}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        {clearingSample
                          ? 'Clearing...'
                          : `Clear ${sampleChallanCount} Sample Challans`}
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500">
                <div className="tabular-nums">
                  Last sync activity: <strong className="text-slate-700">{formatDateTime(data.autoCheck.lastRunAt)}</strong>
                  <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
                  Next scheduled check:{' '}
                  <strong className="text-slate-700">
                    {data.autoCheck.enabled ? formatDateTime(data.autoCheck.nextRunAt) : 'Paused'}
                  </strong>
                </div>
                <div>
                  Portals configured: <strong className="text-slate-700">{data.autoCheck.portalsEnabled.length} of {data.portals.length} All-India</strong>
                </div>
              </div>

              <KpiStrip
                vehicles={data.vehicles}
                challans={data.challans}
                onNavigate={setActiveSection}
              />

              {activeSection === 'overview' && (
                <FleetTable
                  vehicles={data.vehicles}
                  challans={data.challans}
                  checkingRegNos={checkingRegNos}
                  apiMode={data.apiMode}
                  onSelectVehicle={(v) => setSelectedVehicleReg(v.regNo)}
                  onEditVehicle={(v) => setSelectedVehicleReg(v.regNo)}
                  onDeleteVehicle={handleDeleteVehicle}
                  onCheckVehicle={(reg) => handleCheckSingleVehicle(reg)}
                  onManualSyncVehicle={(v) => setManualSyncVehicleReg(v.regNo)}
                  onPayVehicleChallans={(list) => setPayingChallans(list)}
                />
              )}

              {activeSection === 'challans' && (
                <ChallanTable
                  challans={data.challans}
                  vehicles={data.vehicles}
                  portals={data.portals}
                  isRefreshing={isCheckingAll}
                  checkingRegNos={checkingRegNos}
                  onPayChallans={(list) => setPayingChallans(list)}
                  onMarkBatchPaid={handleMarkBatchPaid}
                  onUpdateStatus={handleUpdateChallanStatus}
                  onDeleteChallan={handleDeleteChallan}
                  onOpenLogChallan={() => setModalTab('challan')}
                  onRefreshAll={() => handleRunAutoCheck()}
                  onRefreshVehicle={(regNo) => handleCheckSingleVehicle(regNo)}
                  isSyncingPaymentStatus={syncingPaymentStatus}
                  onSyncPaymentStatus={handleSyncPaymentStatus}
                />
              )}

              {activeSection === 'rto' && (
                <RtoComplianceView
                  vehicles={data.vehicles}
                  fetchProvider={data.fetchProvider || 'echallan_app'}
                  echallanConfigured={Boolean(data.echallanAppStatus?.configured)}
                  apiSathiConfigured={Boolean(data.apiSathiStatus?.configured)}
                  syncingComplianceRegNo={syncingComplianceRegNo}
                  syncingPermitRegNo={syncingPermitRegNo}
                  syncingVltdRegNo={syncingVltdRegNo}
                  onChangeFetchProvider={handleChangeFetchProvider}
                  onSyncCompliance={handleSyncCompliance}
                  onSyncNationalPermit={handleSyncNationalPermit}
                  onSyncVltd={handleSyncVltd}
                  onSelectVehicle={(v) => setSelectedVehicleReg(v.regNo)}
                  onOpenAlerts={() => setActiveSection('alerts')}
                />
              )}

              {activeSection === 'alerts' && (
                <ExpiryAlertsView
                  vehicles={data.vehicles}
                  config={data.alertConfig}
                  activeItems={data.alertActiveItems || []}
                  logs={data.alertLogs || []}
                  providers={data.alertProviders}
                  onSaveConfig={handleSaveAlertConfig}
                  onDispatchAlerts={handleDispatchAlerts}
                  onSendTest={handleSendTestAlert}
                  onMarkRenewed={handleMarkDocumentRenewed}
                  onSelectVehicle={(v) => setSelectedVehicleReg(v.regNo)}
                />
              )}

              {activeSection === 'portals' && (
                <PortalsView
                  portals={data.portals}
                  vehicles={data.vehicles}
                  isChecking={isCheckingAll || checkingRegNos.size > 0}
                  onSyncPortal={(portalId, regNo) => {
                    if (regNo) handleCheckSingleVehicle(regNo, portalId);
                    else handleRunAutoCheck([portalId]);
                  }}
                  onOpenManualSync={(v) => setManualSyncVehicleReg(v.regNo)}
                />
              )}

              {activeSection === 'payments' && (
                <PaymentLedgerView
                  payments={data.payments}
                  challans={data.challans}
                  isSyncingPaymentStatus={syncingPaymentStatus}
                  lastPaymentSyncAt={data.autoCheck.lastPaymentSyncAt}
                  onSyncPaymentStatus={() => handleSyncPaymentStatus()}
                />
              )}

              {activeSection === 'reports' && (
                <ReportsView
                  vehicles={data.vehicles}
                  challans={data.challans}
                  payments={data.payments}
                  profile={data.registeredProfile}
                />
              )}

              {activeSection === 'autocheck' && (
                <AutoCheckView
                  config={data.autoCheck}
                  portals={data.portals}
                  scanLogs={data.scanLogs}
                  echallanAppStatus={data.echallanAppStatus}
                  apiSathiStatus={
                    data.apiSathiStatus || { configured: false, baseUrlHost: 'apisathi.in' }
                  }
                  fetchProvider={data.fetchProvider || 'echallan_app'}
                  onChangeFetchProvider={handleChangeFetchProvider}
                  apiMode={data.apiMode}
                  isChecking={isCheckingAll}
                  isSyncingPaymentStatus={syncingPaymentStatus}
                  onSaveConfig={handleSaveAutoCheck}
                  onRunNow={(portals) => handleRunAutoCheck(portals)}
                  onSyncPaymentStatus={() => handleSyncPaymentStatus()}
                />
              )}

              {activeSection === 'settings' && (
                <ProfileSettingsView
                  profile={data.registeredProfile}
                  theme={theme}
                  onChangeTheme={setTheme}
                  onSaveProfile={handleSaveProfile}
                  onNotify={showNotice}
                />
              )}
            </>
          )}
        </main>
      </div>

      <VehicleDrawer
        vehicle={selectedVehicle}
        challans={data?.challans || []}
        isChecking={selectedVehicle ? checkingRegNos.has(selectedVehicle.regNo) : false}
        isSyncingCompliance={
          selectedVehicle
            ? syncingComplianceRegNo === selectedVehicle.regNo || syncingComplianceRegNo === '__ALL__'
            : false
        }
        isSyncingVltd={
          selectedVehicle
            ? syncingVltdRegNo === selectedVehicle.regNo || syncingVltdRegNo === '__ALL__'
            : false
        }
        onClose={() => setSelectedVehicleReg(null)}
        onCheckSingle={(reg) => handleCheckSingleVehicle(reg)}
        onSyncCompliance={(regNos) => handleSyncCompliance(regNos)}
        onSyncVltd={(regNos) => handleSyncVltd(regNos)}
        onOpenManualSync={(v) => setManualSyncVehicleReg(v.regNo)}
        onDeleteChallan={handleDeleteChallan}
        onUpdateStatus={handleUpdateChallanStatus}
        onPayChallans={(list) => setPayingChallans(list)}
        onSaveVehicle={handleSaveVehicle}
        onDeleteVehicle={handleDeleteVehicle}
      />

      {manualSyncVehicle && data && (
        <ManualSyncDrawer
          vehicle={manualSyncVehicle}
          existingChallans={data.challans.filter(
            (c) => c.vehicleRegNo === manualSyncVehicle.regNo,
          )}
          portals={data.portals}
          echallanAppStatus={data.echallanAppStatus}
          apiSathiStatus={
            data.apiSathiStatus || { configured: false, baseUrlHost: 'apisathi.in' }
          }
          fetchProvider={data.fetchProvider || 'echallan_app'}
          onChangeFetchProvider={handleChangeFetchProvider}
          onClose={() => setManualSyncVehicleReg(null)}
          onPayChallans={(list) => setPayingChallans(list)}
          onOtpSynced={(payload, message) => {
            applyServerState(payload);
            showNotice('success', message);
          }}
          onFleetStateUpdated={(payload, nextNotice) => {
            applyServerState(payload);
            if (nextNotice) showNotice(nextNotice.kind, nextNotice.text);
          }}
          onSyncSave={handleManualSyncSave}
        />
      )}

      {payingChallans.length > 0 && data && (
        <PaymentDrawer
          challans={payingChallans}
          allChallans={data.challans}
          payments={data.payments}
          vehicles={data.vehicles}
          portals={data.portals}
          onClose={() => setPayingChallans([])}
          onConfirmPayment={handleConfirmPayment}
          onStateSync={(payload, message) => {
            applyServerState(payload);
            if (message) showNotice('success', message);
          }}
          onCheckVehicleLive={handleCheckSingleVehicle}
        />
      )}

      {modalTab && data && (
        <AddOrImportModal
          initialTab={modalTab}
          vehicles={data.vehicles}
          portals={data.portals}
          onClose={() => setModalTab(null)}
          onAddVehicle={handleAddVehicle}
          onImportRows={handleImportRows}
          onAddChallan={handleAddChallan}
        />
      )}

      {showNetworkModal && (
        <NetworkAccessModal onClose={() => setShowNetworkModal(false)} />
      )}

      {data && (!data.legalConsent?.accepted || showLegalModal) && (
        <LegalConsentModal
          profile={data.registeredProfile}
          consent={data.legalConsent || null}
          blocking={!data.legalConsent?.accepted}
          onAccept={handleAcceptConsent}
          onClose={() => setShowLegalModal(false)}
        />
      )}
    </div>
  );
}
