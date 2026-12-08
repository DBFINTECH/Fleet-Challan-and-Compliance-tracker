import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Save, Search } from 'lucide-react';
import type {
  ApiSathiStatus,
  AutoCheckConfig,
  EchallanAppStatus,
  FetchProviderId,
  PortalId,
  PortalInfo,
  ScanLogEntry,
} from '../types/fleet.ts';
import { formatDateTime } from '../utils/format.ts';

interface AutoCheckViewProps {
  config: AutoCheckConfig;
  portals: PortalInfo[];
  scanLogs: ScanLogEntry[];
  echallanAppStatus: EchallanAppStatus;
  apiSathiStatus: ApiSathiStatus;
  fetchProvider: FetchProviderId;
  onChangeFetchProvider: (provider: FetchProviderId) => void;
  apiMode: 'live' | 'sandbox';
  isChecking: boolean;
  isSyncingPaymentStatus?: boolean;
  onSaveConfig: (next: {
    enabled: boolean;
    intervalHours: number;
    portalsEnabled: PortalId[];
    fetchProvider: FetchProviderId;
    autoPaymentSyncEnabled: boolean;
    paymentSyncIntervalMinutes: number;
  }) => Promise<void>;
  onRunNow: (portals: PortalId[]) => void;
  onSyncPaymentStatus?: () => void;
}

const MAJOR_CORRIDOR_IDS = new Set([
  'parivahan_echallan',
  'vahan_rto',
  'virtual_courts',
  'nhai_highway',
  'national_permit',
  'mp_transport',
  'rj_transport',
  'mh_mahatraffic',
  'gj_echallan',
  'up_transport',
  'dl_traffic',
  'hr_transport',
  'ka_traffic',
  'ts_echallan',
]);

export function AutoCheckView({
  config,
  portals,
  scanLogs,
  echallanAppStatus,
  apiSathiStatus,
  fetchProvider,
  onChangeFetchProvider,
  apiMode,
  isChecking,
  isSyncingPaymentStatus = false,
  onSaveConfig,
  onRunNow,
  onSyncPaymentStatus,
}: AutoCheckViewProps) {
  const [enabled, setEnabled] = useState(config.enabled);
  const [intervalHours, setIntervalHours] = useState(config.intervalHours);
  const [selectedPortals, setSelectedPortals] = useState<PortalId[]>(config.portalsEnabled);
  const [autoPaymentSyncEnabled, setAutoPaymentSyncEnabled] = useState(
    config.autoPaymentSyncEnabled ?? true,
  );
  const [paymentSyncIntervalMinutes, setPaymentSyncIntervalMinutes] = useState(
    config.paymentSyncIntervalMinutes ?? 60,
  );

  useEffect(() => {
    setEnabled(config.enabled);
    setIntervalHours(config.intervalHours);
    setSelectedPortals(config.portalsEnabled);
    setAutoPaymentSyncEnabled(config.autoPaymentSyncEnabled ?? true);
    setPaymentSyncIntervalMinutes(config.paymentSyncIntervalMinutes ?? 60);
  }, [
    config.enabled,
    config.intervalHours,
    config.portalsEnabled,
    config.autoPaymentSyncEnabled,
    config.paymentSyncIntervalMinutes,
  ]);
  const [portalQuery, setPortalQuery] = useState('');
  const [saving, setSaving] = useState(false);

  const togglePortal = (id: PortalId) => {
    setSelectedPortals((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );
  };

  const filteredPortals = useMemo(() => {
    const q = portalQuery.trim().toLowerCase();
    if (!q) return portals;
    return portals.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.stateCode.toLowerCase().includes(q) ||
        p.region.toLowerCase().includes(q),
    );
  }, [portals, portalQuery]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveConfig({
        enabled,
        intervalHours,
        portalsEnabled: selectedPortals.length > 0 ? selectedPortals : ['parivahan_echallan'],
        fetchProvider,
        autoPaymentSyncEnabled,
        paymentSyncIntervalMinutes,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              All-India Automated Multi-Portal Sync Schedule
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
              Automatically scan your fleet across National MoRTH hubs and any combination of the 28 State &amp; 8 UT RTO and Traffic Police portals on a recurring schedule.
            </p>
          </div>
          <div className="text-xs text-slate-600 sm:text-right shrink-0 space-y-1">
            <div>
              Sync mode:{' '}
              <strong className="text-slate-900">
                {apiMode === 'live' ? 'Live Aggregator API' : 'Hybrid Portal Sync'}
              </strong>
            </div>
            <div className="tabular-nums text-slate-500">
              Last run: {formatDateTime(config.lastRunAt)}
            </div>
            <div className="tabular-nums text-slate-500">
              Next run: {config.enabled ? formatDateTime(config.nextRunAt) : 'Paused'}
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <div className="flex items-center justify-between gap-4 py-2">
              <div>
                <p className="text-sm font-medium text-slate-900">Enable Scheduled Auto-Check</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Runs automatically in the background while the server is active.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                onClick={() => setEnabled((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
                  enabled ? 'bg-blue-900' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform mt-0.5 ${
                    enabled ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <div>
              <label htmlFor="interval-select" className="block text-sm font-medium text-slate-900 mb-1.5">
                Check Frequency
              </label>
              <select
                id="interval-select"
                value={intervalHours}
                onChange={(e) => setIntervalHours(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
              >
                <option value={6}>Every 6 hours</option>
                <option value={12}>Every 12 hours (Recommended)</option>
                <option value={24}>Daily (Every 24 hours)</option>
                <option value={48}>Every 2 days</option>
                <option value={168}>Weekly (Every 7 days)</option>
              </select>
            </div>

            <div className="p-3.5 bg-emerald-50/60 border border-emerald-200 rounded-lg space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-slate-900">
                    Auto-Update Newly Paid Challans
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Polls live portals for unpaid challans and automatically marks newly paid/disposed ones as Paid in Payment History.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoPaymentSyncEnabled}
                  onClick={() => setAutoPaymentSyncEnabled((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
                    autoPaymentSyncEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform mt-0.5 ${
                      autoPaymentSyncEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  aria-label="Payment status sync interval"
                  value={paymentSyncIntervalMinutes}
                  onChange={(e) => setPaymentSyncIntervalMinutes(Number(e.target.value))}
                  className="px-2.5 py-1.5 text-xs bg-white border border-emerald-300 rounded-lg text-slate-900 focus:outline-none focus:border-emerald-700"
                >
                  <option value={15}>Every 15 minutes</option>
                  <option value={30}>Every 30 minutes</option>
                  <option value={60}>Every 1 hour (Recommended)</option>
                  <option value={180}>Every 3 hours</option>
                  <option value={360}>Every 6 hours</option>
                </select>

                {onSyncPaymentStatus && (
                  <button
                    type="button"
                    onClick={onSyncPaymentStatus}
                    disabled={isSyncingPaymentStatus || isChecking}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-950 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 text-emerald-700 ${isSyncingPaymentStatus ? 'animate-spin' : ''}`}
                    />
                    <span>{isSyncingPaymentStatus ? 'Checking Portal...' : 'Sync Paid Now'}</span>
                  </button>
                )}
              </div>

              {config.lastPaymentSyncAt && (
                <p className="text-[11px] text-emerald-900/80 tabular-nums">
                  Last payment status sync: {formatDateTime(config.lastPaymentSyncAt)}
                  {typeof config.lastNewlyPaidCount === 'number'
                    ? ` · ${config.lastNewlyPaidCount} newly paid detected`
                    : ''}
                </p>
              )}
            </div>

            <div>
              <span className="block text-sm font-medium text-slate-900 mb-1.5">
                Active Fetch Provider
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onChangeFetchProvider('echallan_app')}
                  className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                    fetchProvider === 'echallan_app'
                      ? 'bg-blue-50 border-blue-700 text-blue-950'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        echallanAppStatus.configured ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                    />
                    <span>eChallan.app</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                    {echallanAppStatus.baseUrlHost}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeFetchProvider('api_sathi')}
                  className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                    fetchProvider === 'api_sathi'
                      ? 'bg-blue-50 border-blue-700 text-blue-950'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        apiSathiStatus.configured ? 'bg-emerald-500' : 'bg-amber-400'
                      }`}
                    />
                    <span>API Sathi</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                    {apiSathiStatus.baseUrlHost}
                  </div>
                </button>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 leading-relaxed space-y-2">
              <div>
                <strong className="text-slate-900">eChallan.app (VahanFin):</strong>{' '}
                {echallanAppStatus.configured
                  ? `Connected to ${echallanAppStatus.baseUrlHost}.`
                  : `Add ECHALLAN_API_KEY in Settings → Secrets to enable.`}
              </div>
              <div>
                <strong className="text-slate-900">API Sathi:</strong>{' '}
                {apiSathiStatus.configured
                  ? `Connected to ${apiSathiStatus.baseUrlHost}.`
                  : `Add APISATHI_API_KEY (and optional APISATHI_BASE_URL) in Settings → Secrets to enable.`}
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-slate-900 tabular-nums">
                Portals Included ({selectedPortals.length} of {portals.length})
              </p>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedPortals(portals.filter((p) => p.region === 'National').map((p) => p.id))
                  }
                  className="px-2.5 py-1 text-slate-700 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                >
                  National Only (6)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedPortals(portals.filter((p) => MAJOR_CORRIDOR_IDS.has(p.id)).map((p) => p.id))
                  }
                  className="px-2.5 py-1 text-slate-700 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                >
                  Major Corridors (14)
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPortals(portals.map((p) => p.id))}
                  className="px-2.5 py-1 text-blue-900 font-medium border border-blue-200 rounded hover:bg-blue-50 cursor-pointer"
                >
                  All India ({portals.length})
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={portalQuery}
                onChange={(e) => setPortalQuery(e.target.value)}
                placeholder="Filter portals by state or code (MH, GJ, UP, DL, TN...)"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:border-blue-700"
              />
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-[320px] overflow-y-auto">
              {filteredPortals.map((portal) => {
                const checked = selectedPortals.includes(portal.id);
                return (
                  <label
                    key={portal.id}
                    className="flex items-start gap-3 px-3.5 py-2.5 hover:bg-slate-50 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePortal(portal.id)}
                      className="h-4 w-4 mt-0.5 rounded border-slate-300 text-blue-900 focus:ring-blue-700"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900">
                        <span className="font-mono text-blue-900 mr-1.5">{portal.stateCode}</span>
                        {portal.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {portal.region} · {portal.coverage}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        <div className="mt-6 pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            disabled={isChecking || selectedPortals.length === 0}
            onClick={() => onRunNow(selectedPortals)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
            <span>Run Full-Fleet Scan ({selectedPortals.length} Portals)</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving...' : 'Save Schedule'}</span>
          </button>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Recent Auto-Check Runs
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 pl-5 pr-3">Timestamp</th>
                <th className="py-2.5 px-3">Trigger</th>
                <th className="py-2.5 px-3">Vehicles Scanned</th>
                <th className="py-2.5 px-3">Portals Checked</th>
                <th className="py-2.5 pl-3 pr-5 text-right">New Challans</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {scanLogs.map((entry) => (
                <tr key={entry.id} className="hover:bg-slate-50/70">
                  <td className="py-3 pl-5 pr-3 text-xs font-mono text-slate-800 tabular-nums whitespace-nowrap">
                    {formatDateTime(entry.ranAt)}
                  </td>
                  <td className="py-3 px-3 text-xs text-slate-600 capitalize whitespace-nowrap">
                    {entry.trigger}
                  </td>
                  <td className="py-3 px-3 text-xs font-mono text-slate-800 tabular-nums whitespace-nowrap">
                    {entry.vehiclesScanned} vehicles
                  </td>
                  <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap tabular-nums">
                    {entry.portalsChecked.length} portals
                  </td>
                  <td className="py-3 pl-3 pr-5 text-right text-xs font-mono font-semibold tabular-nums whitespace-nowrap">
                    <span className={entry.newChallansFound > 0 ? 'text-red-700' : 'text-emerald-700'}>
                      {entry.newChallansFound > 0 ? `+${entry.newChallansFound} found` : 'No new dues'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
