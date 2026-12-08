import { useMemo, useState } from 'react';
import { BellRing, ExternalLink, FileCheck2, Radio, RefreshCw, Search } from 'lucide-react';
import { getStatePortalUrl, getStateVltdPortalUrl } from '../data/initialFleet.ts';
import type { FetchProviderId, Vehicle, VltdStatusInfo } from '../types/fleet.ts';
import {
  countVehicleRtoAlerts,
  daysUntil,
  formatDateTime,
  formatShortDate,
  isLifetimeValue,
} from '../utils/format.ts';

const PARIVAHAN_NATIONAL_PERMIT_URL = 'https://vahan.parivahan.gov.in/npermit/';

interface RtoComplianceViewProps {
  vehicles: Vehicle[];
  fetchProvider: FetchProviderId;
  echallanConfigured: boolean;
  apiSathiConfigured: boolean;
  syncingComplianceRegNo: string | null;
  syncingPermitRegNo: string | null;
  syncingVltdRegNo: string | null;
  onChangeFetchProvider: (provider: FetchProviderId) => void;
  onSyncCompliance: (regNos?: string[]) => void;
  onSyncNationalPermit: (regNos?: string[]) => void;
  onSyncVltd: (regNos?: string[]) => void;
  onSelectVehicle: (vehicle: Vehicle) => void;
  onOpenAlerts?: () => void;
}

type RtoFilter = 'all' | 'expired' | 'due_soon' | 'vltd_attention' | 'valid';

function renderExpiryCell(dateStr: string) {
  if (isLifetimeValue(dateStr)) {
    return (
      <div>
        <div className="font-mono text-xs font-semibold text-emerald-700">Lifetime</div>
        <div className="text-[11px] text-emerald-600">One-Time Tax</div>
      </div>
    );
  }
  if (!dateStr || !dateStr.trim()) {
    return (
      <div>
        <div className="font-mono text-xs text-slate-400">Not Available</div>
        <div className="text-[11px] text-slate-400">—</div>
      </div>
    );
  }
  const diff = daysUntil(dateStr);
  const label = formatShortDate(dateStr);
  if (!Number.isFinite(diff)) {
    return (
      <div>
        <div className="font-mono text-xs text-slate-500">{label}</div>
        <div className="text-[11px] text-slate-400">—</div>
      </div>
    );
  }
  if (diff < 0) {
    return (
      <div>
        <div className="font-mono text-xs font-semibold text-red-700 tabular-nums">{label}</div>
        <div className="text-[11px] text-red-600 tabular-nums">Expired {Math.abs(diff)}d ago</div>
      </div>
    );
  }
  if (diff <= 30) {
    return (
      <div>
        <div className="font-mono text-xs font-semibold text-amber-700 tabular-nums">{label}</div>
        <div className="text-[11px] text-amber-700 tabular-nums">Due in {diff}d</div>
      </div>
    );
  }
  return (
    <div>
      <div className="font-mono text-xs text-slate-800 tabular-nums">{label}</div>
      <div className="text-[11px] text-emerald-700 tabular-nums">{diff}d left</div>
    </div>
  );
}

function renderVltdCell(vltd: VltdStatusInfo | undefined, stateCode: string) {
  const portalUrl = getStateVltdPortalUrl(stateCode);
  const status = vltd?.status || 'not_available';
  const validUpto = vltd?.validUpto || '';
  const diff = validUpto ? daysUntil(validUpto) : Number.NaN;
  const hasFiniteDiff = Number.isFinite(diff);

  if (status === 'active') {
    const expiredByDate = hasFiniteDiff && diff < 0;
    const dueSoon = hasFiniteDiff && diff >= 0 && diff <= 30;
    return (
      <div>
        <div
          className={`inline-flex items-center gap-1 font-mono text-xs font-semibold ${
            expiredByDate ? 'text-red-700' : dueSoon ? 'text-amber-700' : 'text-emerald-700'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              expiredByDate ? 'bg-red-500' : dueSoon ? 'bg-amber-500' : 'bg-emerald-500'
            }`}
          />
          <span>{expiredByDate ? 'VLTD Expired' : 'Active'}</span>
        </div>
        <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
          {validUpto
            ? `${formatShortDate(validUpto)}${hasFiniteDiff ? (diff < 0 ? ` · Exp ${Math.abs(diff)}d` : ` · ${diff}d`) : ''}`
            : vltd?.deviceImei
              ? `IMEI ···${vltd.deviceImei.slice(-6)}`
              : vltd?.manufacturer || 'AIS-140 Mapped'}
        </div>
      </div>
    );
  }

  if (status === 'expired') {
    return (
      <div>
        <div className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-red-700">
          <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
          <span>Expired</span>
        </div>
        <div className="text-[11px] text-red-600 tabular-nums mt-0.5">
          {validUpto ? formatShortDate(validUpto) : 'Renewal required'}
        </div>
      </div>
    );
  }

  if (status === 'inactive') {
    return (
      <div>
        <div className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-amber-700">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
          <span>Inactive</span>
        </div>
        <div className="text-[11px] text-amber-700 mt-0.5">
          {vltd?.deviceImei ? `IMEI ···${vltd.deviceImei.slice(-6)}` : 'Check AIS-140 ping'}
        </div>
      </div>
    );
  }

  if (status === 'not_fitted') {
    return (
      <div>
        <div className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-red-700">
          <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
          <span>Not Fitted</span>
        </div>
        <div className="text-[11px] text-red-600 mt-0.5">AIS-140 required</div>
      </div>
    );
  }

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <div className="font-mono text-xs text-slate-400">
        {vltd?.checkedAt ? 'Not Available' : 'Not Checked'}
      </div>
      <a
        href={portalUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-0.5 text-[11px] text-blue-800 hover:underline mt-0.5"
      >
        <span>Vahan VLTD</span>
        <ExternalLink className="h-2.5 w-2.5" />
      </a>
    </div>
  );
}

function renderPermitCell(v: Vehicle) {
  const dateStr = v.rto.permitValidUpto;
  if (dateStr && dateStr.trim()) {
    const diff = daysUntil(dateStr);
    const label = formatShortDate(dateStr);
    const isExpired = Number.isFinite(diff) && diff < 0;
    const isDueSoon = Number.isFinite(diff) && diff >= 0 && diff <= 30;
    return (
      <div>
        <div
          className={`font-mono text-xs tabular-nums ${
            isExpired
              ? 'font-semibold text-red-700'
              : isDueSoon
                ? 'font-semibold text-amber-700'
                : 'text-slate-800'
          }`}
        >
          {label}
        </div>
        <div
          className={`text-[11px] tabular-nums ${
            isExpired ? 'text-red-600' : isDueSoon ? 'text-amber-700' : 'text-emerald-700'
          }`}
        >
          {Number.isFinite(diff)
            ? isExpired
              ? `Expired ${Math.abs(diff)}d ago`
              : isDueSoon
                ? `Due in ${diff}d`
                : `${diff}d left`
            : 'Valid'}
        </div>
        {v.permitMeta?.permitNumber && (
          <div className="text-[10px] font-mono text-slate-500 truncate max-w-[130px]" title={v.permitMeta.permitNumber}>
            {v.permitMeta.permitNumber}
          </div>
        )}
      </div>
    );
  }

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <div className="font-mono text-xs text-slate-400">
        {v.rtoSyncedAt ? 'Not in RC API' : 'Not Checked'}
      </div>
      <a
        href={PARIVAHAN_NATIONAL_PERMIT_URL}
        target="_blank"
        rel="noopener noreferrer"
        title="Verify National Permit directly on MoRTH Parivahan NP Portal"
        className="inline-flex items-center gap-0.5 text-[11px] text-blue-800 hover:underline mt-0.5"
      >
        <span>Parivahan NP</span>
        <ExternalLink className="h-2.5 w-2.5" />
      </a>
    </div>
  );
}

export function RtoComplianceView({
  vehicles,
  fetchProvider,
  echallanConfigured,
  apiSathiConfigured,
  syncingComplianceRegNo,
  syncingPermitRegNo,
  syncingVltdRegNo,
  onChangeFetchProvider,
  onSyncCompliance,
  onSyncNationalPermit,
  onSyncVltd,
  onSelectVehicle,
  onOpenAlerts,
}: RtoComplianceViewProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<RtoFilter>('all');

  const isBulkSyncing = syncingComplianceRegNo === '__ALL__';
  const isBulkPermitSyncing = syncingPermitRegNo === '__ALL__';
  const isBulkVltdSyncing = syncingVltdRegNo === '__ALL__';
  const anySyncing = Boolean(syncingComplianceRegNo || syncingPermitRegNo || syncingVltdRegNo);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicles.filter((v) => {
      const counts = countVehicleRtoAlerts(v);
      const vltdState = v.vltd?.status || 'not_available';
      const vltdNeedsAttention =
        vltdState === 'expired' ||
        vltdState === 'inactive' ||
        vltdState === 'not_fitted' ||
        vltdState === 'not_available';
      if (filter === 'expired' && counts.expired === 0) return false;
      if (filter === 'due_soon' && counts.dueSoon === 0) return false;
      if (filter === 'vltd_attention' && !vltdNeedsAttention) return false;
      if (filter === 'valid' && (counts.expired > 0 || counts.dueSoon > 0)) return false;
      if (!q) return true;
      return (
        v.regNo.toLowerCase().includes(q) ||
        v.rtoName.toLowerCase().includes(q) ||
        v.make.toLowerCase().includes(q) ||
        (v.vltd?.deviceImei || '').toLowerCase().includes(q) ||
        (v.vltd?.manufacturer || '').toLowerCase().includes(q)
      );
    });
  }, [vehicles, search, filter]);

  const syncedPortalCount = useMemo(
    () => vehicles.filter((v) => Boolean(v.rtoSyncedAt)).length,
    [vehicles],
  );

  const vltdActiveCount = useMemo(
    () => vehicles.filter((v) => v.vltd?.status === 'active').length,
    [vehicles],
  );

  const permitSyncedCount = useMemo(
    () => vehicles.filter((v) => Boolean(v.rto.permitValidUpto && v.rto.permitValidUpto.trim())).length,
    [vehicles],
  );

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-slate-200 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              All-India RTO Document, Road Tax &amp; VLTD Compliance
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Tracking Fitness, Road Tax, National Permit, Insurance, PUC &amp; AIS-140 VLTD across {vehicles.length} vehicles · {syncedPortalCount} portal-synced · {permitSyncedCount} NP recorded · {vltdActiveCount} VLTD active
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Fetch Provider Toggle */}
            <div
              role="group"
              aria-label="Compliance fetch provider"
              className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg"
            >
              <button
                type="button"
                onClick={() => onChangeFetchProvider('echallan_app')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  fetchProvider === 'echallan_app'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    echallanConfigured ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                <span>eChallan.app</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeFetchProvider('api_sathi')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  fetchProvider === 'api_sathi'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    apiSathiConfigured ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                />
                <span>API Sathi</span>
              </button>
            </div>

            <button
              type="button"
              disabled={anySyncing}
              onClick={() => onSyncCompliance()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isBulkSyncing ? 'animate-spin' : ''}`} />
              <span>
                {isBulkSyncing
                  ? 'Syncing Portal...'
                  : `Sync All from ${fetchProvider === 'api_sathi' ? 'API Sathi' : 'Vahan Portal'}`}
              </span>
            </button>

            <button
              type="button"
              disabled={anySyncing}
              onClick={() => onSyncNationalPermit()}
              title="Fetch National Permit dates via API Sathi Goods Vehicle RC / National Permit API"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileCheck2 className={`h-3.5 w-3.5 ${isBulkPermitSyncing ? 'animate-spin' : ''}`} />
              <span>{isBulkPermitSyncing ? 'Fetching NP...' : 'Fetch National Permit'}</span>
            </button>

            <button
              type="button"
              disabled={anySyncing}
              onClick={() => onSyncVltd()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-indigo-900 bg-indigo-50 border border-indigo-300 hover:bg-indigo-100 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Radio className={`h-3.5 w-3.5 ${isBulkVltdSyncing ? 'animate-spin' : ''}`} />
              <span>{isBulkVltdSyncing ? 'Fetching VLTD...' : 'Auto-Fetch All VLTD'}</span>
            </button>

            <div className="relative min-w-[210px]">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by reg. no. or RTO..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-700"
              />
            </div>

            {onOpenAlerts && (
              <button
                type="button"
                onClick={onOpenAlerts}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-300 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <BellRing className="h-3.5 w-3.5" />
                <span>WhatsApp / Email Alerts</span>
              </button>
            )}

            <a
              href="https://vahan.parivahan.gov.in/vahanservice/vahan/ui/statevalidation/homepage.xhtml"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <span>Pay RTO Tax on Vahan 4.0</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit overflow-x-auto max-w-full">
          {(
            [
              { id: 'all', label: 'All Vehicles' },
              { id: 'expired', label: 'Expired Docs' },
              { id: 'due_soon', label: 'Due Within 30 Days' },
              { id: 'vltd_attention', label: 'VLTD Attention' },
              { id: 'valid', label: 'Fully Valid' },
            ] as Array<{ id: RtoFilter; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === item.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
              <th className="py-2.5 pl-5 pr-3">Vehicle &amp; RTO</th>
              <th className="py-2.5 px-3">Fitness Valid Upto</th>
              <th className="py-2.5 px-3">Road Tax Upto</th>
              <th className="py-2.5 px-3">National Permit</th>
              <th className="py-2.5 px-3">Insurance</th>
              <th className="py-2.5 px-3">PUC</th>
              <th className="py-2.5 px-3">VLTD (AIS-140)</th>
              <th className="py-2.5 pl-3 pr-5 text-right">Sync / Update</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {filtered.map((v) => {
              const statePortalUrl = getStatePortalUrl(v.stateCode);
              const isRowSyncing = syncingComplianceRegNo === v.regNo;
              const isRowPermitSyncing = syncingPermitRegNo === v.regNo;
              const isRowVltdSyncing = syncingVltdRegNo === v.regNo;
              return (
                <tr
                  key={v.regNo}
                  onClick={() => onSelectVehicle(v)}
                  className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                >
                  <td className="py-3 pl-5 pr-3 whitespace-nowrap">
                    <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {v.regNo}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">{v.rtoName}</div>
                    {v.rtoSyncedAt && (
                      <div className="text-[10px] text-emerald-700 mt-0.5 tabular-nums">
                        Portal synced {formatDateTime(v.rtoSyncedAt)}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {renderExpiryCell(v.rto.fitnessValidUpto)}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {renderExpiryCell(v.rto.taxValidUpto)}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {renderPermitCell(v)}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {renderExpiryCell(v.rto.insuranceValidUpto)}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {renderExpiryCell(v.rto.pucValidUpto)}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {renderVltdCell(v.vltd, v.stateCode)}
                  </td>
                  <td
                    className="py-3 pl-3 pr-5 text-right whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={anySyncing}
                        onClick={() => onSyncCompliance([v.regNo])}
                        title={`Fetch live Fitness, Tax, Insurance, PUC, Permit & VLTD for ${v.regNo} via ${fetchProvider === 'api_sathi' ? 'API Sathi' : 'eChallan.app'}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 disabled:opacity-60 cursor-pointer"
                      >
                        <RefreshCw className={`h-3 w-3 ${isRowSyncing ? 'animate-spin' : ''}`} />
                        <span>{isRowSyncing ? 'Syncing...' : 'Sync Portal'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={anySyncing}
                        onClick={() => onSyncNationalPermit([v.regNo])}
                        title={`Fetch National Permit validity for ${v.regNo} via Goods Vehicle RC / NP API`}
                        className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 disabled:opacity-60 cursor-pointer"
                      >
                        <FileCheck2 className={`h-3 w-3 ${isRowPermitSyncing ? 'animate-spin' : ''}`} />
                        <span>{isRowPermitSyncing ? 'NP...' : 'NP'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={anySyncing}
                        onClick={() => onSyncVltd([v.regNo])}
                        title={`Auto-fetch AIS-140 VLTD status from portal for ${v.regNo}`}
                        className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 disabled:opacity-60 cursor-pointer"
                      >
                        <Radio className={`h-3 w-3 ${isRowVltdSyncing ? 'animate-spin' : ''}`} />
                        <span>{isRowVltdSyncing ? 'VLTD...' : 'VLTD'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectVehicle(v)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                      >
                        Edit
                      </button>
                      <a
                        href={statePortalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-blue-900 border border-blue-200 rounded-md hover:bg-blue-50"
                      >
                        <span>{v.stateCode} RTO</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
