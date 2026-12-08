import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type { ChallanRecord, Vehicle, VehicleCheckState } from '../types/fleet.ts';
import {
  copyToClipboard,
  countVehicleRtoAlerts,
  formatInr,
  formatShortDate,
  getLast5,
  getVehicleCheckState,
} from '../utils/format.ts';

interface FleetTableProps {
  vehicles: Vehicle[];
  challans: ChallanRecord[];
  checkingRegNos: Set<string>;
  apiMode: 'live' | 'sandbox';
  onSelectVehicle: (vehicle: Vehicle) => void;
  onEditVehicle: (vehicle: Vehicle) => void;
  onDeleteVehicle: (regNo: string) => Promise<void>;
  onCheckVehicle: (regNo: string) => void;
  onManualSyncVehicle: (vehicle: Vehicle) => void;
  onPayVehicleChallans: (challans: ChallanRecord[]) => void;
}

type StatusFilter = 'all' | VehicleCheckState;

export function FleetTable({
  vehicles,
  challans,
  checkingRegNos,
  apiMode,
  onSelectVehicle,
  onEditVehicle,
  onDeleteVehicle,
  onCheckVehicle,
  onManualSyncVehicle,
  onPayVehicleChallans,
}: FleetTableProps) {
  const [search, setSearch] = useState('');
  const [rtoFilter, setRtoFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmDeleteReg, setConfirmDeleteReg] = useState<string | null>(null);
  const [deletingReg, setDeletingReg] = useState<string | null>(null);

  const challansByReg = useMemo(() => {
    const map = new Map<string, ChallanRecord[]>();
    for (const ch of challans) {
      const existing = map.get(ch.vehicleRegNo) || [];
      existing.push(ch);
      map.set(ch.vehicleRegNo, existing);
    }
    return map;
  }, [challans]);

  const rtoOptions = useMemo(() => {
    const set = new Set(vehicles.map((v) => v.rtoCode));
    return ['all', ...Array.from(set).sort()];
  }, [vehicles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (rtoFilter !== 'all' && v.rtoCode !== rtoFilter) return false;
      const vChallans = challansByReg.get(v.regNo) || [];
      const state = getVehicleCheckState(v, vChallans);
      if (statusFilter !== 'all' && state !== statusFilter) return false;
      if (!q) return true;
      return (
        v.regNo.toLowerCase().includes(q) ||
        v.chassisNo.toLowerCase().includes(q) ||
        v.engineNo.toLowerCase().includes(q) ||
        v.rtoName.toLowerCase().includes(q) ||
        v.make.toLowerCase().includes(q) ||
        String(v.yearMfg).includes(q)
      );
    });
  }, [vehicles, challansByReg, search, rtoFilter, statusFilter]);

  const handleCopy = async (key: string, text: string) => {
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Fleet Master Register
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Showing {filtered.length} of {vehicles.length} vehicles · Click any row to inspect chassis/engine details, RTO dates, and challans
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial min-w-[240px]">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search reg. no., chassis, engine, RTO..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-700"
              />
            </div>

            <a
              href="/api/export/csv"
              download
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-slate-500" />
              <span>Export CSV</span>
            </a>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
            {(
              [
                { id: 'all', label: 'All Vehicles' },
                { id: 'pending_dues', label: 'Pending Dues' },
                { id: 'rto_alert', label: 'RTO Alert' },
                { id: 'missing_info', label: 'Missing IDs' },
                { id: 'clear', label: 'Clear' },
              ] as Array<{ id: StatusFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="rto-filter-select" className="text-slate-500 whitespace-nowrap">
              RTO Office:
            </label>
            <select
              id="rto-filter-select"
              value={rtoFilter}
              onChange={(e) => setRtoFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-700"
            >
              {rtoOptions.map((code) => (
                <option key={code} value={code}>
                  {code === 'all' ? 'All India RTOs' : code}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-12 px-6 text-center">
          <p className="text-sm font-medium text-slate-900">No vehicles match your filter</p>
          <p className="text-xs text-slate-500 mt-1">
            Clear your search query or reset the status/RTO filter to view all {vehicles.length} fleet vehicles.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setRtoFilter('all');
              setStatusFilter('all');
            }}
            className="mt-4 px-3.5 py-2 text-xs font-medium text-blue-900 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 pl-5 pr-3 w-12 tabular-nums">#</th>
                <th className="py-2.5 px-3">Vehicle &amp; RTO</th>
                <th className="py-2.5 px-3">Year / Reg. Date</th>
                <th className="py-2.5 px-3">Chassis (Last 5)</th>
                <th className="py-2.5 px-3">Engine (Last 5)</th>
                <th className="py-2.5 px-3">Compliance Status</th>
                <th className="py-2.5 px-3 text-right">Pending Dues</th>
                <th className="py-2.5 pl-3 pr-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.map((vehicle) => {
                const vChallans = challansByReg.get(vehicle.regNo) || [];
                const unpaid = vChallans.filter((c) => c.status !== 'paid');
                const unpaidAmount = unpaid.reduce((sum, c) => sum + c.amount, 0);
                const rtoAlerts = countVehicleRtoAlerts(vehicle);
                const state = getVehicleCheckState(vehicle, vChallans);
                const isSyncing = checkingRegNos.has(vehicle.regNo);

                return (
                  <tr
                    key={vehicle.regNo}
                    onClick={() => onSelectVehicle(vehicle)}
                    className="hover:bg-slate-50/90 transition-colors cursor-pointer group"
                  >
                    <td className="py-3 pl-5 pr-3 font-mono text-xs text-slate-400 tabular-nums">
                      {vehicle.sno}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                          {vehicle.regNo}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCopy(`reg-${vehicle.regNo}`, vehicle.regNo.replace(/-/g, ''));
                          }}
                          title="Copy registration number without hyphens for Parivahan"
                          className="p-1 text-slate-400 hover:text-slate-700 opacity-70 group-hover:opacity-100 transition-opacity cursor-pointer"
                        >
                          {copiedKey === `reg-${vehicle.regNo}` ? (
                            <Check className="h-3.5 w-3.5 text-emerald-700" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {vehicle.rtoName} <span aria-hidden="true">·</span> {vehicle.make}
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-mono text-xs text-slate-800 tabular-nums">
                        {vehicle.yearMfg}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                        {formatShortDate(vehicle.regDate)}
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      {vehicle.chassisNo ? (
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs text-slate-600 tabular-nums">
                            ···<strong className="text-slate-900 font-semibold">{getLast5(vehicle.chassisNo)}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCopy(`chs-${vehicle.regNo}`, getLast5(vehicle.chassisNo));
                            }}
                            title={`Copy last 5 of Chassis (${vehicle.chassisNo})`}
                            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            {copiedKey === `chs-${vehicle.regNo}` ? (
                              <Check className="h-3.5 w-3.5 text-emerald-700" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs font-medium text-red-700">Missing chassis</span>
                      )}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      {vehicle.engineNo ? (
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs text-slate-600 tabular-nums">
                            ···<strong className="text-slate-900 font-semibold">{getLast5(vehicle.engineNo)}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCopy(`eng-${vehicle.regNo}`, getLast5(vehicle.engineNo));
                            }}
                            title={`Copy last 5 of Engine (${vehicle.engineNo})`}
                            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            {copiedKey === `eng-${vehicle.regNo}` ? (
                              <Check className="h-3.5 w-3.5 text-emerald-700" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs font-medium text-red-700">Missing engine</span>
                      )}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap text-xs">
                      {state === 'missing_info' && (
                        <span className="font-medium text-red-700">
                          Incomplete RC info
                        </span>
                      )}
                      {state === 'pending_dues' && (
                        <span className="font-medium text-red-700">
                          {unpaid.length} challan{unpaid.length > 1 ? 's' : ''} due
                          {rtoAlerts.expired > 0 ? ` · ${rtoAlerts.expired} RTO expired` : ''}
                        </span>
                      )}
                      {state === 'rto_alert' && (
                        <span className="font-medium text-amber-700">
                          {rtoAlerts.expired > 0
                            ? `${rtoAlerts.expired} RTO expired`
                            : `${rtoAlerts.dueSoon} RTO renewal soon`}
                        </span>
                      )}
                      {state === 'clear' && (
                        <span className="font-medium text-emerald-700">All clear</span>
                      )}
                      {state === 'unchecked' && (
                        <span className="text-slate-500">Not checked</span>
                      )}
                      {vehicle.vltd && (
                        <div className="mt-0.5 text-[11px] font-mono">
                          <span
                            className={
                              vehicle.vltd.status === 'active'
                                ? 'text-emerald-700'
                                : vehicle.vltd.status === 'expired' || vehicle.vltd.status === 'not_fitted'
                                  ? 'text-red-700'
                                  : vehicle.vltd.status === 'inactive'
                                    ? 'text-amber-700'
                                    : 'text-slate-400'
                            }
                          >
                            VLTD:{' '}
                            {vehicle.vltd.status === 'active'
                              ? 'Active'
                              : vehicle.vltd.status === 'expired'
                                ? 'Expired'
                                : vehicle.vltd.status === 'inactive'
                                  ? 'Inactive'
                                  : vehicle.vltd.status === 'not_fitted'
                                    ? 'Not Fitted'
                                    : 'Unverified'}
                          </span>
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <span
                        className={`font-mono text-sm tabular-nums ${
                          unpaidAmount > 0 ? 'font-semibold text-red-700' : 'text-slate-400'
                        }`}
                      >
                        {unpaidAmount > 0 ? formatInr(unpaidAmount) : '₹0'}
                      </span>
                    </td>

                    <td
                      className="py-3 pl-3 pr-5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onManualSyncVehicle(vehicle)}
                          className="px-2.5 py-1.5 text-xs font-medium text-blue-900 border border-blue-200 bg-blue-50/40 rounded-md hover:bg-blue-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          API / OTP Sync
                        </button>

                        {apiMode === 'live' && (
                          <button
                            type="button"
                            onClick={() => onCheckVehicle(vehicle.regNo)}
                            disabled={isSyncing}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`h-3 w-3 ${isSyncing ? 'animate-spin' : ''}`} />
                            <span>Auto</span>
                          </button>
                        )}

                        {vChallans.length > 0 && (
                          <a
                            href={`/api/challans/export/csv?vehicleRegNo=${encodeURIComponent(vehicle.regNo)}`}
                            download
                            title={`Download ${vChallans.length} challan record(s) for ${vehicle.regNo}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
                          >
                            <Download className="h-3 w-3 text-slate-500" />
                            <span>CSV</span>
                          </a>
                        )}

                        {unpaid.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onPayVehicleChallans(unpaid)}
                            className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Pay
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onEditVehicle(vehicle)}
                          title={`Edit vehicle ${vehicle.regNo}`}
                          aria-label={`Edit vehicle ${vehicle.regNo}`}
                          className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Pencil className="h-3.5 w-3.5 text-slate-500" />
                          <span>Edit</span>
                        </button>

                        {confirmDeleteReg === vehicle.regNo ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingReg === vehicle.regNo}
                              onClick={async () => {
                                setDeletingReg(vehicle.regNo);
                                try {
                                  await onDeleteVehicle(vehicle.regNo);
                                  setConfirmDeleteReg(null);
                                } finally {
                                  setDeletingReg(null);
                                }
                              }}
                              className="px-2 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                            >
                              {deletingReg === vehicle.regNo ? '...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingReg === vehicle.regNo}
                              onClick={() => setConfirmDeleteReg(null)}
                              className="px-2 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteReg(vehicle.regNo)}
                            title={`Delete vehicle ${vehicle.regNo}`}
                            aria-label={`Delete vehicle ${vehicle.regNo}`}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 border border-transparent hover:border-red-200 rounded-md transition-colors cursor-pointer shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
