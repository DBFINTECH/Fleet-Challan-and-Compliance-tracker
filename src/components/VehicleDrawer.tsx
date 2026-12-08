import { useEffect, useState } from 'react';
import { Check, CheckCircle2, ClipboardPaste, Copy, Download, ExternalLink, Radio, RefreshCw, Save, Trash2, X } from 'lucide-react';
import { getStateVltdPortalUrl } from '../data/initialFleet.ts';
import type {
  ChallanRecord,
  ChallanStatus,
  RtoComplianceDates,
  Vehicle,
  VltdStatusInfo,
  VltdStatusState,
} from '../types/fleet.ts';
import {
  copyToClipboard,
  daysUntil,
  formatDateTime,
  formatInr,
  formatShortDate,
  getLast5,
  isIsoDateValue,
  isLifetimeValue,
} from '../utils/format.ts';

interface VehicleDrawerProps {
  vehicle: Vehicle | null;
  challans: ChallanRecord[];
  isChecking: boolean;
  isSyncingCompliance?: boolean;
  isSyncingVltd?: boolean;
  onClose: () => void;
  onCheckSingle: (regNo: string) => void;
  onSyncCompliance?: (regNos: string[]) => void;
  onSyncVltd?: (regNos: string[]) => void;
  onOpenManualSync: (vehicle: Vehicle) => void;
  onDeleteChallan: (id: string) => void;
  onUpdateStatus?: (id: string, status: ChallanStatus) => void;
  onPayChallans: (challans: ChallanRecord[]) => void;
  onSaveVehicle: (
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
  ) => Promise<void>;
  onDeleteVehicle: (regNo: string) => Promise<void>;
}

export function VehicleDrawer({
  vehicle,
  challans,
  isChecking,
  isSyncingCompliance = false,
  isSyncingVltd = false,
  onClose,
  onCheckSingle,
  onSyncCompliance,
  onSyncVltd,
  onOpenManualSync,
  onDeleteChallan,
  onUpdateStatus,
  onPayChallans,
  onSaveVehicle,
  onDeleteVehicle,
}: VehicleDrawerProps) {
  const [editRegNo, setEditRegNo] = useState('');
  const [yearMfg, setYearMfg] = useState(2024);
  const [make, setMake] = useState('');
  const [rtoName, setRtoName] = useState('');
  const [chassisNo, setChassisNo] = useState('');
  const [engineNo, setEngineNo] = useState('');
  const [regDate, setRegDate] = useState('');
  const [rto, setRto] = useState<RtoComplianceDates>({
    fitnessValidUpto: '',
    taxValidUpto: '',
    permitValidUpto: '',
    insuranceValidUpto: '',
    pucValidUpto: '',
  });
  const [vltdStatus, setVltdStatus] = useState<VltdStatusState>('not_available');
  const [vltdValidUpto, setVltdValidUpto] = useState('');
  const [vltdImei, setVltdImei] = useState('');
  const [vltdMaker, setVltdMaker] = useState('');
  const [vltdDeviceId, setVltdDeviceId] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!vehicle) return;
    setEditRegNo(vehicle.regNo);
    setYearMfg(vehicle.yearMfg);
    setMake(vehicle.make);
    setRtoName(vehicle.rtoName);
    setChassisNo(vehicle.chassisNo);
    setEngineNo(vehicle.engineNo);
    setRegDate(vehicle.regDate);
    setRto({ ...vehicle.rto });
    setVltdStatus(vehicle.vltd?.status || 'not_available');
    setVltdValidUpto(vehicle.vltd?.validUpto || '');
    setVltdImei(vehicle.vltd?.deviceImei || '');
    setVltdMaker(vehicle.vltd?.manufacturer || '');
    setVltdDeviceId(vehicle.vltd?.deviceId || '');
    setSaveError(null);
    setConfirmDelete(false);
    setDeleting(false);
  }, [vehicle]);

  if (!vehicle) return null;

  const vehicleChallans = challans.filter((c) => c.vehicleRegNo === vehicle.regNo);
  const unpaidChallans = vehicleChallans.filter((c) => c.status !== 'paid');
  const unpaidTotal = unpaidChallans.reduce((s, c) => s + c.amount, 0);

  const handleCopy = async (key: string, val: string) => {
    if (!val) return;
    const ok = await copyToClipboard(val);
    if (ok) {
      setCopied(key);
      window.setTimeout(() => setCopied(null), 1500);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaving(true);
    try {
      await onSaveVehicle(vehicle.regNo, {
        newRegNo: editRegNo.trim().toUpperCase(),
        yearMfg: Number(yearMfg) || vehicle.yearMfg,
        make: make.trim(),
        rtoName: rtoName.trim(),
        chassisNo,
        engineNo,
        regDate,
        rto,
        vltd: {
          status: vltdStatus,
          validUpto: vltdValidUpto.trim(),
          deviceImei: vltdImei.trim(),
          manufacturer: vltdMaker.trim(),
          deviceId: vltdDeviceId.trim(),
        },
      });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save vehicle changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDeleteVehicle(vehicle.regNo);
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  const rtoFields: Array<{ key: keyof RtoComplianceDates; label: string }> = [
    { key: 'fitnessValidUpto', label: 'Fitness Valid Upto' },
    { key: 'taxValidUpto', label: 'Road Tax Valid Upto' },
    { key: 'permitValidUpto', label: 'National Permit Upto' },
    { key: 'insuranceValidUpto', label: 'Insurance Valid Upto' },
    { key: 'pucValidUpto', label: 'PUC Valid Upto' },
  ];

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/35"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="vehicle-drawer-title"
        className="relative z-10 w-full max-w-2xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2
                id="vehicle-drawer-title"
                className="font-mono text-lg font-semibold text-slate-900 tabular-nums"
              >
                {vehicle.regNo}
              </h2>
              <button
                type="button"
                onClick={() => handleCopy('reg', vehicle.regNo.replace(/-/g, ''))}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                title="Copy Reg. No. without hyphens"
              >
                {copied === 'reg' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-700" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              #{vehicle.sno} · {vehicle.rtoName} · {vehicle.make} ({vehicle.yearMfg}) · Last synced {formatDateTime(vehicle.lastCheckedAt)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close vehicle details"
            className="p-2 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Quick Actions Bar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenManualSync(vehicle)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              <span>Fetch OTP / Sync</span>
            </button>

            <button
              type="button"
              onClick={() => onCheckSingle(vehicle.regNo)}
              disabled={isChecking}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
              <span>{isChecking ? 'Checking...' : 'API Check'}</span>
            </button>

            {onSyncCompliance && (
              <button
                type="button"
                onClick={() => onSyncCompliance([vehicle.regNo])}
                disabled={isSyncingCompliance}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isSyncingCompliance ? 'animate-spin' : ''}`} />
                <span>{isSyncingCompliance ? 'Syncing RC...' : 'Sync RC / Compliance'}</span>
              </button>
            )}

            {onSyncVltd && (
              <button
                type="button"
                onClick={() => onSyncVltd([vehicle.regNo])}
                disabled={isSyncingVltd}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-300 rounded-lg hover:bg-indigo-100 cursor-pointer disabled:opacity-60"
              >
                <Radio className={`h-3.5 w-3.5 ${isSyncingVltd ? 'animate-spin' : ''}`} />
                <span>{isSyncingVltd ? 'Fetching VLTD...' : 'Fetch VLTD'}</span>
              </button>
            )}

            <a
              href="https://echallan.parivahan.gov.in/index/accused-challan"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              <span>Parivahan e-Challan</span>
              <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
            </a>

            <a
              href="https://vahan.parivahan.gov.in/vahanservice/vahan/ui/statevalidation/homepage.xhtml"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              <span>Vahan 4.0 RTO</span>
              <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
            </a>

            <a
              href="https://vcourts.gov.in/virtualcourt/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              <span>Virtual Courts</span>
              <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
            </a>
          </div>

          {/* Vehicle Challans */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Challans for {vehicle.regNo} ({vehicleChallans.length})
              </h3>
              <div className="flex items-center gap-2">
                {vehicleChallans.length > 0 && (
                  <a
                    href={`/api/challans/export/csv?vehicleRegNo=${encodeURIComponent(vehicle.regNo)}`}
                    download
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    <span>Download CSV</span>
                  </a>
                )}
                {unpaidChallans.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onPayChallans(unpaidChallans)}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Pay All Due ({formatInr(unpaidTotal)})
                  </button>
                )}
              </div>
            </div>

            {vehicleChallans.length === 0 ? (
              <div className="p-4 border border-slate-200 rounded-lg text-xs text-slate-600 bg-slate-50">
                No traffic or RTO challans recorded for this vehicle.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {vehicleChallans.map((ch) => (
                  <div key={ch.id} className="p-3.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono font-semibold text-slate-900">{ch.challanNo}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-slate-500">{ch.portalName}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span
                          className={`font-semibold ${
                            ch.status === 'paid'
                              ? 'text-emerald-700'
                              : ch.status === 'court'
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }`}
                        >
                          {ch.status === 'paid'
                            ? 'Paid'
                            : ch.status === 'court'
                              ? 'Virtual Court'
                              : 'Unpaid'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-800 mt-1">{ch.offense}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                        Issued {formatShortDate(ch.issuedDate)} · {ch.location}
                      </p>
                    </div>
                    <div className="text-right shrink-0 space-y-1.5">
                      <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {formatInr(ch.amount)}
                      </div>
                      <div className="flex items-center justify-end gap-1.5">
                        <a
                          href={`/api/challans/${encodeURIComponent(ch.id)}/download`}
                          download
                          title={ch.status === 'paid' ? 'Download Challan Receipt PDF' : 'Download Challan Slip PDF'}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded whitespace-nowrap shrink-0"
                        >
                          <Download className="h-3 w-3 text-slate-500" />
                          <span>{ch.status === 'paid' ? 'Receipt' : 'PDF'}</span>
                        </a>
                        {ch.status !== 'paid' && (
                          <>
                            {onUpdateStatus && (
                              <button
                                type="button"
                                onClick={() => onUpdateStatus(ch.id, 'paid')}
                                title={`Mark ${ch.challanNo} as Paid`}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <CheckCircle2 className="h-3 w-3 text-emerald-700" />
                                <span>Mark Paid</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onPayChallans([ch])}
                              className="px-2.5 py-1 text-xs font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Pay
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteChallan(ch.id)}
                          title="Delete challan record"
                          aria-label={`Delete challan ${ch.challanNo}`}
                          className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Editable RC Details & RTO Validity Dates */}
          <form onSubmit={handleSave} className="space-y-5 pt-4 border-t border-slate-200">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                RC Identifiers &amp; RTO Validity Dates
              </h3>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Saving...' : 'Save Updates'}</span>
              </button>
            </div>

            {saveError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                {saveError}
              </div>
            )}

            {(!vehicle.chassisNo || !vehicle.engineNo) && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                Chassis or Engine number is blank in the uploaded sheet for this vehicle. Add them below to enable Parivahan last-5 verification.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="edit-regno" className="block text-xs font-medium text-slate-700 mb-1">
                  Registration Number
                </label>
                <input
                  id="edit-regno"
                  type="text"
                  required
                  value={editRegNo}
                  onChange={(e) => setEditRegNo(e.target.value.toUpperCase())}
                  placeholder="e.g. MP-13-AN-8099"
                  className="w-full px-3 py-2 text-xs font-mono font-semibold bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                />
              </div>

              <div>
                <label htmlFor="edit-year" className="block text-xs font-medium text-slate-700 mb-1">
                  Year of Mfg.
                </label>
                <input
                  id="edit-year"
                  type="number"
                  min={1990}
                  max={2035}
                  required
                  value={yearMfg}
                  onChange={(e) => setYearMfg(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                />
              </div>

              <div>
                <label htmlFor="edit-make" className="block text-xs font-medium text-slate-700 mb-1">
                  Make / Model
                </label>
                <input
                  id="edit-make"
                  type="text"
                  value={make}
                  onChange={(e) => setMake(e.target.value)}
                  placeholder="e.g. Tata Commercial"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                />
              </div>

              <div>
                <label htmlFor="edit-rtoname" className="block text-xs font-medium text-slate-700 mb-1">
                  RTO Office
                </label>
                <input
                  id="edit-rtoname"
                  type="text"
                  value={rtoName}
                  onChange={(e) => setRtoName(e.target.value)}
                  placeholder="e.g. Ujjain RTO"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="edit-chassis" className="text-xs font-medium text-slate-700">
                    Full Chassis Number
                  </label>
                  {chassisNo && (
                    <button
                      type="button"
                      onClick={() => handleCopy('chs', getLast5(chassisNo))}
                      className="text-[11px] font-mono text-blue-800 hover:underline cursor-pointer"
                    >
                      {copied === 'chs' ? 'Copied last 5' : `Copy last 5 (${getLast5(chassisNo)})`}
                    </button>
                  )}
                </div>
                <input
                  id="edit-chassis"
                  type="text"
                  value={chassisNo}
                  onChange={(e) => setChassisNo(e.target.value)}
                  placeholder="e.g. MAT566217S1K29127"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="edit-engine" className="text-xs font-medium text-slate-700">
                    Full Engine Number
                  </label>
                  {engineNo && (
                    <button
                      type="button"
                      onClick={() => handleCopy('eng', getLast5(engineNo))}
                      className="text-[11px] font-mono text-blue-800 hover:underline cursor-pointer"
                    >
                      {copied === 'eng' ? 'Copied last 5' : `Copy last 5 (${getLast5(engineNo)})`}
                    </button>
                  )}
                </div>
                <input
                  id="edit-engine"
                  type="text"
                  value={engineNo}
                  onChange={(e) => setEngineNo(e.target.value)}
                  placeholder="e.g. B67B62320D14152K64519618"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                />
              </div>

              <div>
                <label htmlFor="edit-regdate" className="block text-xs font-medium text-slate-700 mb-1">
                  Registration Date
                </label>
                <input
                  id="edit-regdate"
                  type="text"
                  value={regDate}
                  onChange={(e) => setRegDate(e.target.value)}
                  placeholder="DD/MM/YYYY"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              {rtoFields.map((field) => {
                const rawVal = rto[field.key] || '';
                const isLifetime = isLifetimeValue(rawVal);
                const diff = rawVal && !isLifetime ? daysUntil(rawVal) : Number.NaN;
                const hasFiniteDiff = Number.isFinite(diff);
                return (
                  <div key={field.key}>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor={`rto-${field.key}`} className="text-xs font-medium text-slate-700">
                        {field.label}
                      </label>
                      <div className="flex items-center gap-1.5">
                        {field.key === 'taxValidUpto' && (
                          <button
                            type="button"
                            onClick={() =>
                              setRto((prev) => ({
                                ...prev,
                                taxValidUpto: isLifetime ? '' : 'LIFETIME',
                              }))
                            }
                            className={`text-[10px] font-medium px-1.5 py-0.5 rounded border cursor-pointer ${
                              isLifetime
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {isLifetime ? 'Lifetime ✓' : 'Set Lifetime'}
                          </button>
                        )}
                        {isLifetime ? (
                          <span className="text-[11px] font-mono font-semibold text-emerald-700">
                            Lifetime
                          </span>
                        ) : !rawVal ? (
                          <span className="text-[11px] text-slate-400">Not Available</span>
                        ) : hasFiniteDiff ? (
                          <span
                            className={`text-[11px] font-mono tabular-nums ${
                              diff < 0
                                ? 'text-red-700 font-semibold'
                                : diff <= 30
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-emerald-700'
                            }`}
                          >
                            {diff < 0 ? `Expired ${Math.abs(diff)}d` : `${diff}d left`}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {isLifetime ? (
                      <div className="w-full px-3 py-2 text-xs font-mono font-semibold bg-emerald-50/70 border border-emerald-200 rounded-lg text-emerald-800 flex items-center justify-between">
                        <span>Lifetime (LTT / One-Time Tax)</span>
                        <button
                          type="button"
                          onClick={() =>
                            setRto((prev) => ({ ...prev, taxValidUpto: '' }))
                          }
                          className="text-[11px] font-sans font-medium text-emerald-700 underline cursor-pointer"
                        >
                          Use Date
                        </button>
                      </div>
                    ) : (
                      <input
                        id={`rto-${field.key}`}
                        type="date"
                        value={isIsoDateValue(rawVal) ? rawVal : ''}
                        onChange={(e) =>
                          setRto((prev) => ({ ...prev, [field.key]: e.target.value }))
                        }
                        className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {/* AIS-140 VLTD Status & Device Details */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-slate-900">
                    VLTD Status (AIS-140 Vehicle Location Tracking Device)
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {vehicle.vltd?.checkedAt
                      ? `Last portal check: ${formatDateTime(vehicle.vltd.checkedAt)}${vehicle.vltd.source ? ` (${vehicle.vltd.source})` : ''}`
                      : 'Click "Fetch VLTD" above to auto-fetch from portal or verify on Vahan VLTD.'}
                  </p>
                </div>
                <a
                  href={getStateVltdPortalUrl(vehicle.stateCode)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-indigo-900 bg-white border border-indigo-200 rounded-md hover:bg-indigo-50"
                >
                  <span>Vahan VLTD Portal</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="vltd-status" className="block text-xs font-medium text-slate-700 mb-1">
                    VLTD Status
                  </label>
                  <select
                    id="vltd-status"
                    value={vltdStatus}
                    onChange={(e) => setVltdStatus(e.target.value as VltdStatusState)}
                    className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                  >
                    <option value="active">Active (AIS-140 Mapped)</option>
                    <option value="inactive">Inactive / Offline</option>
                    <option value="expired">Expired / Renewal Due</option>
                    <option value="not_fitted">Not Fitted</option>
                    <option value="not_available">Not Available / Unverified</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="vltd-valid-upto" className="block text-xs font-medium text-slate-700 mb-1">
                    VLTD Valid Upto
                  </label>
                  <input
                    id="vltd-valid-upto"
                    type="date"
                    value={isIsoDateValue(vltdValidUpto) ? vltdValidUpto : ''}
                    onChange={(e) => setVltdValidUpto(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                  />
                </div>

                <div>
                  <label htmlFor="vltd-imei" className="block text-xs font-medium text-slate-700 mb-1">
                    Device IMEI Number
                  </label>
                  <input
                    id="vltd-imei"
                    type="text"
                    value={vltdImei}
                    onChange={(e) => setVltdImei(e.target.value)}
                    placeholder="e.g. 865234051234567"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                  />
                </div>

                <div>
                  <label htmlFor="vltd-maker" className="block text-xs font-medium text-slate-700 mb-1">
                    VLTD Manufacturer / Vendor
                  </label>
                  <input
                    id="vltd-maker"
                    type="text"
                    value={vltdMaker}
                    onChange={(e) => setVltdMaker(e.target.value)}
                    placeholder="e.g. Rosmerta / Atlanta / Trak N Tell"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="vltd-cert" className="block text-xs font-medium text-slate-700 mb-1">
                    Fitment Certificate / VLTD UID
                  </label>
                  <input
                    id="vltd-cert"
                    type="text"
                    value={vltdDeviceId}
                    onChange={(e) => setVltdDeviceId(e.target.value)}
                    placeholder="Optional AIS-140 Fitment Certificate or Device UID"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
                  />
                </div>
              </div>
            </div>
          </form>

          {/* Delete Vehicle Section (Inline Two-Step Confirmation) */}
          <div className="pt-4 border-t border-slate-200">
            <div className="p-4 bg-red-50/70 border border-red-200 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h4 className="text-xs font-semibold text-red-900">Remove Vehicle from Fleet</h4>
                <p className="text-[11px] text-red-800/80 mt-0.5">
                  Deletes <span className="font-mono font-semibold">{vehicle.regNo}</span>
                  {vehicleChallans.length > 0
                    ? ` and its ${vehicleChallans.length} associated challan record${vehicleChallans.length === 1 ? '' : 's'}.`
                    : ' from the fleet register.'}
                </p>
              </div>
              {confirmDelete ? (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={handleConfirmDelete}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{deleting ? 'Deleting...' : 'Confirm Delete'}</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-300 hover:bg-red-50 rounded-lg cursor-pointer shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Vehicle</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
