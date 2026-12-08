import { useState } from 'react';
import { Upload, X } from 'lucide-react';
import type { ChallanStatus, PortalId, PortalInfo, Vehicle } from '../types/fleet.ts';

export type ModalTab = 'vehicle' | 'import' | 'challan';

interface AddOrImportModalProps {
  initialTab: ModalTab;
  vehicles: Vehicle[];
  portals: PortalInfo[];
  onClose: () => void;
  onAddVehicle: (payload: {
    regNo: string;
    yearMfg: number;
    chassisNo: string;
    engineNo: string;
    regDate: string;
  }) => Promise<void>;
  onImportRows: (
    rows: Array<{
      regNo: string;
      yearMfg: number;
      chassisNo: string;
      engineNo: string;
      regDate: string;
    }>,
  ) => Promise<void>;
  onAddChallan: (payload: {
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
  }) => Promise<void>;
}

export function AddOrImportModal({
  initialTab,
  vehicles,
  portals,
  onClose,
  onAddVehicle,
  onImportRows,
  onAddChallan,
}: AddOrImportModalProps) {
  const [tab, setTab] = useState<ModalTab>(initialTab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Add Vehicle form
  const [regNo, setRegNo] = useState('');
  const [yearMfg, setYearMfg] = useState('2026');
  const [chassisNo, setChassisNo] = useState('');
  const [engineNo, setEngineNo] = useState('');
  const [regDate, setRegDate] = useState('');

  // Bulk import text
  const [rawPaste, setRawPaste] = useState('');

  // Manual challan form
  const todayIso = new Date().toISOString().slice(0, 10);
  const [challanNo, setChallanNo] = useState('');
  const [vehicleRegNo, setVehicleRegNo] = useState(vehicles[0]?.regNo || '');
  const [portalId, setPortalId] = useState<PortalId>('parivahan_echallan');
  const [category, setCategory] = useState<'traffic' | 'rto' | 'overload' | 'court'>('traffic');
  const [offense, setOffense] = useState('');
  const [section, setSection] = useState('MV Act Sec 183');
  const [location, setLocation] = useState('');
  const [issuedDate, setIssuedDate] = useState(todayIso);
  const [dueDate, setDueDate] = useState(todayIso);
  const [amount, setAmount] = useState('2000');
  const [status, setStatus] = useState<ChallanStatus>('unpaid');

  const handleVehicleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onAddVehicle({
        regNo,
        yearMfg: Number(yearMfg),
        chassisNo,
        engineNo,
        regDate: regDate || '—',
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save vehicle.');
    } finally {
      setBusy(false);
    }
  };

  const parseSheetText = (text: string) => {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed: Array<{
      regNo: string;
      yearMfg: number;
      chassisNo: string;
      engineNo: string;
      regDate: string;
    }> = [];

    for (const line of lines) {
      // Support tab-separated (Excel paste) or comma-separated CSV
      const cols = (line.includes('\t') ? line.split('\t') : line.split(',')).map((c) =>
        c.replace(/^"|"$/g, '').trim(),
      );
      if (cols.length < 2) continue;
      // Skip header rows
      if (cols[0].toLowerCase().includes('reg') || cols[1]?.toLowerCase().includes('reg')) {
        continue;
      }
      // Handle optional S.NO leading column (e.g., 53 | MP-13-AN-9001 | 2026 | MAT... | B67... | 15/10/2026)
      const hasLeadingSno = /^\d{1,4}$/.test(cols[0]);
      const offset = hasLeadingSno ? 1 : 0;
      const rNo = (cols[offset] || '').toUpperCase().replace(/\s+/g, '-');
      if (!/^[A-Z]{2}[-A-Z0-9]{4,18}$/.test(rNo)) continue;
      parsed.push({
        regNo: rNo,
        yearMfg: Number(cols[offset + 1]) || 2025,
        chassisNo: (cols[offset + 2] || '').toUpperCase(),
        engineNo: (cols[offset + 3] || '').toUpperCase(),
        regDate: cols[offset + 4] || '—',
      });
    }
    return parsed;
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawPaste(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const rows = parseSheetText(rawPaste);
    if (rows.length === 0) {
      setError('No valid vehicle rows detected. Paste rows as: REG.NO, YEAR, CHASSIS, ENGINE, REG DATE');
      return;
    }
    setBusy(true);
    try {
      await onImportRows(rows);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import rows.');
    } finally {
      setBusy(false);
    }
  };

  const handleChallanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onAddChallan({
        challanNo,
        vehicleRegNo,
        portalId,
        category,
        offense,
        section,
        location,
        issuedDate,
        dueDate,
        amount: Number(amount),
        status,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log challan.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-900/45" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        className="relative z-10 w-full max-w-xl bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 id="modal-title" className="font-display text-base font-semibold text-slate-900">
            Update Fleet or Log Portal Challan
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-6 pt-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'vehicle', label: 'Add Vehicle' },
                { id: 'import', label: 'Import CSV / Sheet' },
                { id: 'challan', label: 'Log Portal Challan' },
              ] as Array<{ id: ModalTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setError(null);
                }}
                className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  tab === t.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-6 overflow-y-auto">
          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          )}

          {tab === 'vehicle' && (
            <form onSubmit={handleVehicleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="v-reg" className="block text-xs font-medium text-slate-700 mb-1">
                    Registration Number <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="v-reg"
                    required
                    value={regNo}
                    onChange={(e) => setRegNo(e.target.value)}
                    placeholder="MP-13-AN-9901"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>
                <div>
                  <label htmlFor="v-year" className="block text-xs font-medium text-slate-700 mb-1">
                    Year Mfg <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="v-year"
                    type="number"
                    required
                    min={1990}
                    max={2035}
                    value={yearMfg}
                    onChange={(e) => setYearMfg(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>
                <div>
                  <label htmlFor="v-chassis" className="block text-xs font-medium text-slate-700 mb-1">
                    Chassis Number
                  </label>
                  <input
                    id="v-chassis"
                    value={chassisNo}
                    onChange={(e) => setChassisNo(e.target.value)}
                    placeholder="MAT566233T1H24652"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>
                <div>
                  <label htmlFor="v-engine" className="block text-xs font-medium text-slate-700 mb-1">
                    Engine Number
                  </label>
                  <input
                    id="v-engine"
                    value={engineNo}
                    onChange={(e) => setEngineNo(e.target.value)}
                    placeholder="B67B62320D14162H64618717"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="v-regdate" className="block text-xs font-medium text-slate-700 mb-1">
                    Registration Date (DD/MM/YYYY)
                  </label>
                  <input
                    id="v-regdate"
                    value={regDate}
                    onChange={(e) => setRegDate(e.target.value)}
                    placeholder="10/09/2026"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  {busy ? 'Saving...' : 'Save Vehicle'}
                </button>
              </div>
            </form>
          )}

          {tab === 'import' && (
            <form onSubmit={handleImportSubmit} className="space-y-4">
              <div className="flex items-center justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-xs text-slate-600">
                  Upload a <strong className="text-slate-900">.csv</strong> or paste directly from Excel (columns: <code className="font-mono">S.NO, REG.NO, YEAR, CHASSIS, ENGINE, REG DATE</code>). Existing vehicles are updated without duplicates.
                </div>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer shrink-0">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Choose CSV</span>
                  <input
                    type="file"
                    accept=".csv,.txt"
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                </label>
              </div>

              <textarea
                rows={7}
                value={rawPaste}
                onChange={(e) => setRawPaste(e.target.value)}
                placeholder={'53\tMP-13-AN-9100\t2026\tMAT566233T1H25001\tB67B62320D14162H64619999\t15/10/2026'}
                className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
              />

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !rawPaste.trim()}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  {busy ? 'Importing...' : 'Import Vehicles'}
                </button>
              </div>
            </form>
          )}

          {tab === 'challan' && (
            <form onSubmit={handleChallanSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="c-vehicle" className="block text-xs font-medium text-slate-700 mb-1">
                    Vehicle Reg. No. <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="c-vehicle"
                    value={vehicleRegNo}
                    onChange={(e) => setVehicleRegNo(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  >
                    {vehicles.map((v) => (
                      <option key={v.regNo} value={v.regNo}>
                        {v.regNo} ({v.rtoCode})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="c-no" className="block text-xs font-medium text-slate-700 mb-1">
                    Challan Number <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="c-no"
                    required
                    value={challanNo}
                    onChange={(e) => setChallanNo(e.target.value)}
                    placeholder="MP13904260099120"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>

                <div>
                  <label htmlFor="c-portal" className="block text-xs font-medium text-slate-700 mb-1">
                    Source Portal
                  </label>
                  <select
                    id="c-portal"
                    value={portalId}
                    onChange={(e) => setPortalId(e.target.value as PortalId)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  >
                    {portals.map((p) => (
                      <option key={p.id} value={p.id}>
                        [{p.stateCode}] {p.shortName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="c-amount" className="block text-xs font-medium text-slate-700 mb-1">
                    Fine Amount (₹) <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="c-amount"
                    type="number"
                    required
                    min={1}
                    max={1000000}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="c-offense" className="block text-xs font-medium text-slate-700 mb-1">
                    Offense Description <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="c-offense"
                    required
                    value={offense}
                    onChange={(e) => setOffense(e.target.value)}
                    placeholder="e.g. Overspeeding on NH-52 or Excess Axle Weight"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>

                <div>
                  <label htmlFor="c-section" className="block text-xs font-medium text-slate-700 mb-1">
                    MV Act Section
                  </label>
                  <input
                    id="c-section"
                    value={section}
                    onChange={(e) => setSection(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>

                <div>
                  <label htmlFor="c-location" className="block text-xs font-medium text-slate-700 mb-1">
                    Location / Checkpost
                  </label>
                  <input
                    id="c-location"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Ujjain Bypass Toll Plaza"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>

                <div>
                  <label htmlFor="c-issued" className="block text-xs font-medium text-slate-700 mb-1">
                    Issued Date
                  </label>
                  <input
                    id="c-issued"
                    type="date"
                    value={issuedDate}
                    onChange={(e) => setIssuedDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>

                <div>
                  <label htmlFor="c-due" className="block text-xs font-medium text-slate-700 mb-1">
                    Due Date
                  </label>
                  <input
                    id="c-due"
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>

                <div>
                  <label htmlFor="c-cat" className="block text-xs font-medium text-slate-700 mb-1">
                    Category
                  </label>
                  <select
                    id="c-cat"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as 'traffic' | 'rto' | 'overload' | 'court')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  >
                    <option value="traffic">Traffic Police</option>
                    <option value="rto">RTO / Tax / Fitness</option>
                    <option value="overload">Overload / Weighbridge</option>
                    <option value="court">Virtual Court</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="c-status" className="block text-xs font-medium text-slate-700 mb-1">
                    Status
                  </label>
                  <select
                    id="c-status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as ChallanStatus)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  >
                    <option value="unpaid">Unpaid</option>
                    <option value="court">Virtual Court</option>
                    <option value="disputed">Disputed</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  {busy ? 'Saving...' : 'Log Challan'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
