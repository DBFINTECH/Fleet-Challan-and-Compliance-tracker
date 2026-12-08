import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type {
  ApiSathiStatus,
  ChallanRecord,
  ChallanStatus,
  EchallanAppStatus,
  FetchProviderId,
  FleetApiResponse,
  RtoComplianceDates,
  VltdStatusInfo,
} from '../types/fleet.ts';
import { formatInr, formatShortDate, isLifetimeValue } from '../utils/format.ts';

interface EchallanAppPanelProps {
  defaultRcNumber: string;
  vehicleRegNo?: string;
  echallanAppStatus: EchallanAppStatus;
  apiSathiStatus: ApiSathiStatus;
  fetchProvider: FetchProviderId;
  onChangeFetchProvider: (provider: FetchProviderId) => void;
  existingChallans: ChallanRecord[];
  onPayChallans: (challans: ChallanRecord[]) => void;
  onFleetStateUpdated: (
    payload: FleetApiResponse,
    notice?: { kind: 'success' | 'info' | 'error'; text: string },
  ) => void;
}

interface EchallanItemDto {
  challanNo: string;
  issuedDate: string;
  dueDate: string;
  amount: number;
  rawStatus: string;
  status: ChallanStatus;
  offense: string;
  section: string;
  location: string;
  state: string;
}

interface VahanVehicleDto {
  rcNo: string;
  chassisNo?: string;
  engineNo?: string;
  regDate?: string;
  make?: string;
  rtoName?: string;
  ownerName?: string;
  rtoPatch: Partial<RtoComplianceDates>;
  vltd?: VltdStatusInfo;
}

interface EchallanErrorDto {
  code: string;
  message: string;
  httpStatus: number;
  isAdminAlert?: boolean;
}

function normalizeClientRc(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

function renderRtoValue(val?: string): string {
  if (val === undefined) return '—';
  if (isLifetimeValue(val)) return 'Lifetime';
  if (!val.trim()) return 'Not Available';
  return formatShortDate(val);
}

export function EchallanAppPanel({
  defaultRcNumber,
  vehicleRegNo,
  echallanAppStatus,
  apiSathiStatus,
  fetchProvider,
  onChangeFetchProvider,
  existingChallans,
  onPayChallans,
  onFleetStateUpdated,
}: EchallanAppPanelProps) {
  const [rcInput, setRcInput] = useState(defaultRcNumber);
  const [checkingChallans, setCheckingChallans] = useState(false);
  const [checkingVehicle, setCheckingVehicle] = useState(false);
  const [error, setError] = useState<EchallanErrorDto | null>(null);
  const [challanResult, setChallanResult] = useState<{
    rcNo: string;
    providerUsed: FetchProviderId;
    challans: EchallanItemDto[];
    persistedToLedger: boolean;
    addedCount: number;
    updatedCount: number;
    providerUnavailable?: boolean;
    providerMessage?: string | null;
  } | null>(null);
  const [vehicleResult, setVehicleResult] = useState<{
    providerUsed: FetchProviderId;
    vehicle: VahanVehicleDto;
    matchedVehicleRegNo: string | null;
  } | null>(null);

  useEffect(() => {
    setRcInput(defaultRcNumber);
    setError(null);
    setChallanResult(null);
    setVehicleResult(null);
  }, [defaultRcNumber]);

  const normalizedPreview = normalizeClientRc(rcInput);
  const isApiSathi = fetchProvider === 'api_sathi';
  const activeStatus = isApiSathi ? apiSathiStatus : echallanAppStatus;
  const activeLabel = isApiSathi ? 'API Sathi' : 'eChallan.app (VahanFin)';

  const parseJsonResponse = async <T,>(res: Response): Promise<T | null> => {
    const raw = await res.text();
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  };

  const handleCheckChallans = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    if (!normalizedPreview) {
      setError({
        code: 'INVALID_INPUT',
        message: 'Enter a valid Indian RC number (e.g. MP13H7199 or HR26BX1334).',
        httpStatus: 422,
      });
      return;
    }

    setCheckingChallans(true);
    try {
      const qs = new URLSearchParams({
        rc_no: rcInput,
        provider: fetchProvider,
        refresh: 'true',
      });
      if (vehicleRegNo) qs.set('vehicleRegNo', vehicleRegNo);

      const res = await fetch(`/api/echallan/check?${qs.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      const json = await parseJsonResponse<
        {
          ok?: boolean;
          providerUsed?: FetchProviderId;
          rc_no?: string;
          fetchedChallans?: EchallanItemDto[];
          persistedToLedger?: boolean;
          addedCount?: number;
          updatedCount?: number;
          providerUnavailable?: boolean;
          providerMessage?: string | null;
          error?: EchallanErrorDto;
        } & Partial<FleetApiResponse>
      >(res);

      if (!json) {
        setError({
          code: 'SERVER_ERROR',
          message: `Backend returned HTTP ${res.status} without JSON.`,
          httpStatus: res.status || 502,
        });
        return;
      }

      if (json.vehicles && json.challans && json.portals && json.autoCheck) {
        onFleetStateUpdated(json as FleetApiResponse);
      }

      if (!json.ok || json.error) {
        setError(
          json.error || {
            code: 'API_ERROR',
            message: `${activeLabel} lookup failed.`,
            httpStatus: res.status || 502,
          },
        );
        return;
      }

      const usedProvider: FetchProviderId = json.providerUsed || fetchProvider;
      const usedLabel = usedProvider === 'api_sathi' ? 'API Sathi' : 'eChallan.app';
      const list = Array.isArray(json.fetchedChallans) ? json.fetchedChallans : [];
      setChallanResult({
        rcNo: json.rc_no || normalizedPreview,
        providerUsed: usedProvider,
        challans: list,
        persistedToLedger: Boolean(json.persistedToLedger),
        addedCount: json.addedCount || 0,
        updatedCount: json.updatedCount || 0,
        providerUnavailable: Boolean(json.providerUnavailable),
        providerMessage: json.providerMessage || null,
      });

      if (json.vehicles && json.challans && json.portals && json.autoCheck) {
        onFleetStateUpdated(json as FleetApiResponse, {
          kind: json.providerUnavailable ? 'info' : 'success',
          text: json.providerUnavailable
            ? `${usedLabel}: ${json.providerMessage || 'Upstream records service temporarily pending refresh.'}`
            : list.length > 0
              ? `${usedLabel} synced ${json.rc_no || normalizedPreview}: ${list.length} challan${list.length > 1 ? 's' : ''} (${json.addedCount || 0} new).`
              : `${usedLabel} verified ${json.rc_no || normalizedPreview}: 0 pending challans.`,
        });
      }
    } catch {
      setError({
        code: 'NETWORK_ERROR',
        message: 'Could not reach the backend server for /api/echallan/check.',
        httpStatus: 0,
      });
    } finally {
      setCheckingChallans(false);
    }
  };

  const handleFetchVehicle = async (refresh = true) => {
    setError(null);
    if (!normalizedPreview) {
      setError({
        code: 'INVALID_INPUT',
        message: 'Enter a valid Indian RC number (e.g. MP13H8799).',
        httpStatus: 422,
      });
      return;
    }

    setCheckingVehicle(true);
    try {
      const qs = new URLSearchParams({
        rc_no: rcInput,
        provider: fetchProvider,
        refresh: refresh ? 'true' : 'false',
      });
      const res = await fetch(`/api/echallan/vehicle?${qs.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      const json = await parseJsonResponse<
        {
          ok?: boolean;
          providerUsed?: FetchProviderId;
          rc_no?: string;
          vehicle?: VahanVehicleDto;
          matchedVehicleRegNo?: string | null;
          error?: EchallanErrorDto;
        } & Partial<FleetApiResponse>
      >(res);

      if (!json) {
        setError({
          code: 'SERVER_ERROR',
          message: `Backend returned HTTP ${res.status} without JSON.`,
          httpStatus: res.status || 502,
        });
        return;
      }

      if (!json.ok || !json.vehicle || json.error) {
        setError(
          json.error || {
            code: 'API_ERROR',
            message: `Unable to fetch vehicle compliance details from ${activeLabel}.`,
            httpStatus: res.status || 502,
          },
        );
        return;
      }

      const usedProvider: FetchProviderId = json.providerUsed || fetchProvider;
      const usedLabel = usedProvider === 'api_sathi' ? 'API Sathi' : 'Vahan / eChallan.app';
      setVehicleResult({
        providerUsed: usedProvider,
        vehicle: json.vehicle,
        matchedVehicleRegNo: json.matchedVehicleRegNo || null,
      });

      if (json.vehicles && json.challans && json.portals && json.autoCheck) {
        onFleetStateUpdated(json as FleetApiResponse, {
          kind: 'success',
          text: json.matchedVehicleRegNo
            ? `Updated live RC & RTO compliance dates for ${json.matchedVehicleRegNo} from ${usedLabel}.`
            : `Fetched vehicle compliance profile for ${json.vehicle.rcNo} from ${usedLabel}.`,
        });
      }
    } catch {
      setError({
        code: 'NETWORK_ERROR',
        message: 'Could not reach the backend server for /api/echallan/vehicle.',
        httpStatus: 0,
      });
    } finally {
      setCheckingVehicle(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-slate-900">
              Live API Fetch Provider ({activeLabel})
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Choose between <strong>eChallan.app</strong> or <strong>API Sathi</strong> to fetch live challans and Vahan RTO compliance dates via{' '}
              <span className="font-mono text-slate-700">{activeStatus.baseUrlHost}</span>.
            </p>
          </div>
          <span
            className={`text-[11px] font-medium px-2 py-0.5 border rounded ${
              activeStatus.configured
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-amber-50 text-amber-900 border-amber-200'
            }`}
          >
            {activeStatus.configured
              ? 'Secret Configured'
              : isApiSathi
                ? 'Needs APISATHI_API_KEY'
                : 'Needs ECHALLAN_API_KEY'}
          </span>
        </div>

        {/* Provider Selection Switcher */}
        <div className="grid grid-cols-2 gap-2 p-1 bg-white border border-slate-200 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setError(null);
              onChangeFetchProvider('echallan_app');
            }}
            className={`flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              !isApiSathi
                ? 'bg-blue-900 text-white'
                : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                echallanAppStatus.configured ? 'bg-emerald-400' : 'bg-slate-400'
              }`}
            />
            <span>eChallan.app (VahanFin)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              onChangeFetchProvider('api_sathi');
            }}
            className={`flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              isApiSathi
                ? 'bg-blue-900 text-white'
                : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                apiSathiStatus.configured ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            <span>API Sathi</span>
          </button>
        </div>

        {!activeStatus.configured && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-950 leading-relaxed">
            <strong>Server Secret Required:</strong>{' '}
            {isApiSathi ? (
              <>
                Add <code className="font-mono">APISATHI_API_KEY</code> (and optional{' '}
                <code className="font-mono">APISATHI_BASE_URL</code>) in AI Studio{' '}
                <strong>Settings → Secrets</strong>. Keys stay strictly server-side.
              </>
            ) : (
              <>
                Add <code className="font-mono">ECHALLAN_API_KEY</code> and{' '}
                <code className="font-mono">ECHALLAN_BASE_URL=https://api.echallan.app</code> in AI
                Studio <strong>Settings → Secrets</strong>. Keys stay strictly server-side.
              </>
            )}
          </div>
        )}

        <form onSubmit={handleCheckChallans} className="space-y-3">
          <div>
            <label htmlFor="echallan-app-rc" className="block text-[11px] font-medium text-slate-700 mb-1">
              Vehicle Registration Number (auto-normalized)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="echallan-app-rc"
                type="text"
                value={rcInput}
                onChange={(e) => setRcInput(e.target.value)}
                placeholder="e.g. MP-13-H-8799 or MP-13-AN-6899"
                className="flex-1 min-w-[200px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-800"
              />
              {normalizedPreview && (
                <span className="text-[11px] font-mono text-slate-600 px-2 py-1.5 bg-white border border-slate-200 rounded-md">
                  rc_no={normalizedPreview}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={checkingChallans || checkingVehicle}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {checkingChallans ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>
                {checkingChallans
                  ? 'Checking Challans...'
                  : `Check e-Challans (${isApiSathi ? 'API Sathi' : 'eChallan.app'})`}
              </span>
            </button>

            <button
              type="button"
              disabled={checkingChallans || checkingVehicle}
              onClick={() => handleFetchVehicle(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {checkingVehicle ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Car className="h-3.5 w-3.5" />
              )}
              <span>{checkingVehicle ? 'Syncing Compliance...' : 'Fetch Live RC & Compliance'}</span>
            </button>

            <button
              type="button"
              disabled={checkingChallans || checkingVehicle}
              onClick={() => handleFetchVehicle(false)}
              className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
              title="Use cached RC profile if available (refresh=false)"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Cached RC</span>
            </button>
          </div>
        </form>

        {error && (
          <div
            role="alert"
            className={`p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
              error.isAdminAlert
                ? 'bg-red-50 border-red-300 text-red-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="space-y-1.5 leading-relaxed flex-1">
              <p className="font-semibold">
                {error.httpStatus > 0 ? `HTTP ${error.httpStatus} · ` : ''}
                {error.code === 'PROVIDER_UNAVAILABLE'
                  ? `${isApiSathi ? 'API Sathi' : 'eChallan.app'} Temporarily Unavailable`
                  : error.code}
              </p>
              <p>{error.message}</p>
              {isApiSathi && echallanAppStatus.configured && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    onChangeFetchProvider('echallan_app');
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 mt-1 text-xs font-semibold text-white bg-[#1E3A8A] hover:bg-[#172554] rounded-md cursor-pointer"
                >
                  Switch to eChallan.app (Available Now)
                </button>
              )}
              {!isApiSathi && apiSathiStatus.configured && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    onChangeFetchProvider('api_sathi');
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 mt-1 text-xs font-semibold text-white bg-[#1E3A8A] hover:bg-[#172554] rounded-md cursor-pointer"
                >
                  Switch to API Sathi (Available Now)
                </button>
              )}
            </div>
          </div>
        )}

        {vehicleResult && (
          <div className="p-3.5 bg-white border border-slate-200 rounded-lg space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-emerald-700" />
                <span>
                  {vehicleResult.providerUsed === 'api_sathi' ? 'API Sathi' : 'Vahan Portal'} Compliance — {vehicleResult.vehicle.rcNo}
                </span>
              </div>
              {vehicleResult.matchedVehicleRegNo && (
                <span className="text-[11px] font-medium text-emerald-800">
                  Saved to {vehicleResult.matchedVehicleRegNo}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              <div>
                <p className="text-[11px] text-slate-500">Make / Model</p>
                <p className="font-medium text-slate-900 truncate">{vehicleResult.vehicle.make || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Reg. Date</p>
                <p className="font-mono text-slate-900">{vehicleResult.vehicle.regDate || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Road Tax</p>
                <p
                  className={`font-mono ${
                    isLifetimeValue(vehicleResult.vehicle.rtoPatch.taxValidUpto)
                      ? 'font-semibold text-emerald-700'
                      : 'text-slate-900'
                  }`}
                >
                  {renderRtoValue(vehicleResult.vehicle.rtoPatch.taxValidUpto)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Fitness Valid Upto</p>
                <p className="font-mono text-slate-900">
                  {renderRtoValue(vehicleResult.vehicle.rtoPatch.fitnessValidUpto)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Insurance Upto</p>
                <p className="font-mono text-slate-900">
                  {renderRtoValue(vehicleResult.vehicle.rtoPatch.insuranceValidUpto)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Pollution (PUC)</p>
                <p className="font-mono text-slate-900">
                  {renderRtoValue(vehicleResult.vehicle.rtoPatch.pucValidUpto)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">National Permit</p>
                <p className="font-mono text-slate-600">
                  {renderRtoValue(vehicleResult.vehicle.rtoPatch.permitValidUpto)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">VLTD (AIS-140)</p>
                <p
                  className={`font-mono ${
                    vehicleResult.vehicle.vltd?.status === 'active'
                      ? 'font-semibold text-emerald-700'
                      : vehicleResult.vehicle.vltd?.status === 'expired' ||
                          vehicleResult.vehicle.vltd?.status === 'not_fitted'
                        ? 'font-semibold text-red-700'
                        : vehicleResult.vehicle.vltd?.status === 'inactive'
                          ? 'font-semibold text-amber-700'
                          : 'text-slate-500'
                  }`}
                >
                  {vehicleResult.vehicle.vltd?.status === 'active'
                    ? `Active${vehicleResult.vehicle.vltd.validUpto ? ` (${formatShortDate(vehicleResult.vehicle.vltd.validUpto)})` : ''}`
                    : vehicleResult.vehicle.vltd?.status === 'expired'
                      ? 'Expired'
                      : vehicleResult.vehicle.vltd?.status === 'inactive'
                        ? 'Inactive'
                        : vehicleResult.vehicle.vltd?.status === 'not_fitted'
                          ? 'Not Fitted'
                          : 'Not Available'}
                </p>
              </div>
            </div>
          </div>
        )}

        {challanResult && (
          <div className="p-3.5 bg-white border border-slate-200 rounded-lg space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                <span>
                  {challanResult.rcNo} ({challanResult.providerUsed === 'api_sathi' ? 'API Sathi' : 'eChallan.app'}): {challanResult.challans.length} e-Challan
                  {challanResult.challans.length === 1 ? '' : 's'} Found
                </span>
              </div>
              {challanResult.persistedToLedger && (
                <span className="text-[11px] text-slate-600 tabular-nums">
                  Ledger updated (+{challanResult.addedCount} new, {challanResult.updatedCount} updated)
                </span>
              )}
            </div>

            {challanResult.providerUnavailable && (
              <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                <span>
                  {challanResult.providerMessage ||
                    'Upstream eChallan records service is temporarily pending refresh.'}
                </span>
                {!isApiSathi && (
                  <button
                    type="button"
                    onClick={() => onChangeFetchProvider('api_sathi')}
                    className="px-2.5 py-1 text-[11px] font-medium bg-white border border-amber-300 text-amber-950 rounded hover:bg-amber-100 cursor-pointer"
                  >
                    Switch to API Sathi
                  </button>
                )}
              </div>
            )}

            {challanResult.challans.length === 0 ? (
              <p className="text-xs text-slate-600">
                No pending or recorded challans returned by{' '}
                {challanResult.providerUsed === 'api_sathi' ? 'API Sathi' : 'eChallan.app'} for this RC.
              </p>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                      <th className="px-2.5 py-2 font-medium">Challan No.</th>
                      <th className="px-2.5 py-2 font-medium">Date</th>
                      <th className="px-2.5 py-2 font-medium">Violation</th>
                      <th className="px-2.5 py-2 font-medium text-right">Amount</th>
                      <th className="px-2.5 py-2 font-medium">Status</th>
                      <th className="px-2.5 py-2 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {challanResult.challans.map((ch) => {
                      const ledgerRecord = existingChallans.find(
                        (item) => item.challanNo.toUpperCase() === ch.challanNo.toUpperCase(),
                      );
                      return (
                        <tr key={ch.challanNo}>
                          <td className="px-2.5 py-2 font-mono font-medium text-slate-900 whitespace-nowrap">
                            {ch.challanNo}
                          </td>
                          <td className="px-2.5 py-2 font-mono text-slate-600 whitespace-nowrap">
                            {formatShortDate(ch.issuedDate)}
                          </td>
                          <td className="px-2.5 py-2 text-slate-700 max-w-[180px] truncate" title={ch.offense}>
                            {ch.offense}
                          </td>
                          <td className="px-2.5 py-2 font-mono text-right text-slate-900 whitespace-nowrap tabular-nums">
                            {formatInr(ch.amount)}
                          </td>
                          <td className="px-2.5 py-2 text-slate-700 capitalize whitespace-nowrap">
                            {ch.status}
                          </td>
                          <td className="px-2.5 py-2 text-right whitespace-nowrap">
                            {ledgerRecord ? (
                              <div className="inline-flex items-center gap-1">
                                <a
                                  href={`/api/challans/${encodeURIComponent(ledgerRecord.id)}/download`}
                                  download
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded"
                                >
                                  <Download className="h-3 w-3 text-slate-500" />
                                  <span>PDF</span>
                                </a>
                                {ledgerRecord.status !== 'paid' && (
                                  <button
                                    type="button"
                                    onClick={() => onPayChallans([ledgerRecord])}
                                    className="px-2 py-1 text-[11px] font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded cursor-pointer"
                                  >
                                    Pay
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
