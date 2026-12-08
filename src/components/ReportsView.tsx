import { useMemo, useState } from 'react';
import {
  BarChart3,
  CreditCard,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  ReceiptText,
  RotateCcw,
  Truck,
} from 'lucide-react';
import type {
  ChallanRecord,
  PaymentTransaction,
  RegisteredUserProfile,
  Vehicle,
} from '../types/fleet.ts';
import { daysUntil, formatInr } from '../utils/format.ts';

interface ReportsViewProps {
  vehicles: Vehicle[];
  challans: ChallanRecord[];
  payments: PaymentTransaction[];
  profile: RegisteredUserProfile;
}

type ReportViewId =
  | 'challans'
  | 'executive_summary'
  | 'rto_compliance'
  | 'payments'
  | 'vehicle_liability';

const VIEW_DEFINITIONS: Array<{
  id: ReportViewId;
  title: string;
  desc: string;
  icon: typeof ReceiptText;
}> = [
  {
    id: 'challans',
    title: 'Active & All Challans',
    desc: 'Challan queue with Fine, eChallan Price, Discount, Type & Status',
    icon: ReceiptText,
  },
  {
    id: 'executive_summary',
    title: 'Fleet Executive Summary',
    desc: 'Complete 52-vehicle register with challan & RTO risk totals',
    icon: Truck,
  },
  {
    id: 'vehicle_liability',
    title: 'Vehicle Liability Matrix',
    desc: 'Vehicle-wise pending fine, court count, paid total & dues',
    icon: BarChart3,
  },
  {
    id: 'rto_compliance',
    title: 'RTO Document Expiry',
    desc: 'Fitness, Road Tax, Permit, Insurance & PUC validity audit',
    icon: FileCheck2,
  },
  {
    id: 'payments',
    title: 'Payment & Settlement Ledger',
    desc: 'Settled receipts, UTR / GRN references, channels & amounts',
    icon: CreditCard,
  },
];

function deriveType(ch: ChallanRecord): string {
  if (ch.challanType) return ch.challanType;
  if (ch.status === 'paid') return 'Paid';
  if (ch.status === 'court') {
    return ch.portalId === 'virtual_courts' ? 'Court After Virtual' : 'Court Payable';
  }
  if (ch.status === 'disputed') return 'Disputed';
  return 'Regular e-Challan';
}

function derivePrice(ch: ChallanRecord): number {
  return typeof ch.echallanPrice === 'number' && Number.isFinite(ch.echallanPrice)
    ? ch.echallanPrice
    : ch.amount;
}

export function ReportsView({ vehicles, challans, payments, profile }: ReportsViewProps) {
  const [view, setView] = useState<ReportViewId>('challans');
  const [vehicleRegNo, setVehicleRegNo] = useState<string>('ALL');
  const [stateCode, setStateCode] = useState<string>('ALL');
  const [status, setStatus] = useState<string>('pending');
  const [challanType, setChallanType] = useState<string>('all');
  const [category, setCategory] = useState<string>('all');
  const [expiryWindow, setExpiryWindow] = useState<string>('30d');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [sortBy, setSortBy] = useState<string>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const uniqueStates = useMemo(() => {
    const set = new Set<string>();
    for (const v of vehicles) if (v.stateCode) set.add(v.stateCode.toUpperCase());
    for (const c of challans) if (c.state) set.add(c.state.toUpperCase());
    return Array.from(set).sort();
  }, [vehicles, challans]);

  const exportUrl = (format: 'pdf' | 'excel' | 'csv') => {
    const qs = new URLSearchParams({
      view,
      format,
      sortBy,
      sortDir,
    });
    if (vehicleRegNo !== 'ALL') qs.set('vehicleRegNo', vehicleRegNo);
    if (stateCode !== 'ALL') qs.set('stateCode', stateCode);
    if (status !== 'all') qs.set('status', status);
    if (challanType !== 'all') qs.set('challanType', challanType);
    if (category !== 'all') qs.set('category', category);
    if (expiryWindow !== 'all') qs.set('expiryWindow', expiryWindow);
    if (fromDate) qs.set('fromDate', fromDate);
    if (toDate) qs.set('toDate', toDate);
    return `/api/reports/export?${qs.toString()}`;
  };

  const resetParams = () => {
    setVehicleRegNo('ALL');
    setStateCode('ALL');
    setStatus(view === 'challans' ? 'pending' : 'all');
    setChallanType('all');
    setCategory('all');
    setExpiryWindow('30d');
    setFromDate('');
    setToDate('');
    setSortBy('date');
    setSortDir('desc');
  };

  // Live preview dataset matching server-side reportGenerator logic
  const preview = useMemo(() => {
    const inRange = (dt?: string) => {
      if (!fromDate && !toDate) return true;
      if (!dt) return false;
      const d = dt.slice(0, 10);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    };

    const matchedVehicles = vehicles.filter((v) => {
      if (vehicleRegNo !== 'ALL' && v.regNo !== vehicleRegNo) return false;
      if (stateCode !== 'ALL' && v.stateCode.toUpperCase() !== stateCode) return false;
      return true;
    });
    const matchedVehSet = new Set(matchedVehicles.map((v) => v.regNo.toUpperCase()));

    const matchedChallans = challans.filter((c) => {
      if (vehicleRegNo !== 'ALL' && c.vehicleRegNo !== vehicleRegNo) return false;
      if (stateCode !== 'ALL') {
        const st = (c.state || c.vehicleRegNo.slice(0, 2)).toUpperCase();
        if (st !== stateCode && !matchedVehSet.has(c.vehicleRegNo.toUpperCase())) return false;
      }
      if (status === 'pending' && c.status === 'paid') return false;
      if (status !== 'all' && status !== 'pending' && c.status !== status) return false;
      if (challanType !== 'all' && deriveType(c) !== challanType) return false;
      if (category !== 'all' && c.category !== category) return false;
      if (!inRange(c.issuedDate)) return false;
      return true;
    });

    if (view === 'challans') {
      const totalFine = matchedChallans.reduce((s, c) => s + c.amount, 0);
      const totalPrice = matchedChallans.reduce((s, c) => s + derivePrice(c), 0);
      return {
        columns: ['Vehicle No', 'Challan No', 'Issued', 'Fine', 'eChallan Price', 'Challan Type', 'Status'],
        summary: `${matchedChallans.length} challans · Fine ${formatInr(totalFine)} · Net eChallan Price ${formatInr(totalPrice)}`,
        rowCount: matchedChallans.length,
        rows: matchedChallans.slice(0, 25).map((c) => [
          c.vehicleRegNo,
          c.challanNo,
          c.issuedDate,
          formatInr(c.amount),
          formatInr(derivePrice(c)),
          deriveType(c),
          c.status.toUpperCase(),
        ]),
      };
    }

    if (view === 'rto_compliance') {
      const docs: Array<{ key: keyof Vehicle['rto']; label: string }> = [
        { key: 'fitnessValidUpto', label: 'Fitness' },
        { key: 'taxValidUpto', label: 'Road Tax' },
        { key: 'permitValidUpto', label: 'Permit' },
        { key: 'insuranceValidUpto', label: 'Insurance' },
        { key: 'pucValidUpto', label: 'PUC' },
      ];
      const out: string[][] = [];
      let expired = 0;
      for (const v of matchedVehicles) {
        for (const doc of docs) {
          const dt = v.rto[doc.key];
          const diff = daysUntil(dt);
          if (expiryWindow === 'expired' && (!Number.isFinite(diff) || diff >= 0)) continue;
          if (expiryWindow === '30d' && (!Number.isFinite(diff) || diff > 30)) continue;
          if (expiryWindow === '60d' && (!Number.isFinite(diff) || diff > 60)) continue;
          if (!inRange(dt)) continue;
          if (Number.isFinite(diff) && diff < 0) expired++;
          const isLt = dt.trim().toUpperCase() === 'LIFETIME';
          const flag = isLt
            ? 'LIFETIME'
            : !Number.isFinite(diff)
              ? 'NOT AVAILABLE'
              : diff < 0
                ? 'EXPIRED'
                : diff <= 7
                  ? 'CRITICAL'
                  : diff <= 30
                    ? 'DUE 30D'
                    : 'VALID';
          out.push([
            v.regNo,
            v.rtoName,
            doc.label,
            isLt ? 'Lifetime' : dt || 'Not Available',
            Number.isFinite(diff) ? `${diff}d` : 'N/A',
            flag,
          ]);
        }

        const vltdState = v.vltd?.status || 'not_available';
        const vltdDt = v.vltd?.validUpto || '';
        const vltdDiff = vltdDt ? daysUntil(vltdDt) : Number.NaN;
        const showVltd =
          expiryWindow === 'all' ||
          (expiryWindow === 'expired' &&
            (vltdState === 'expired' || vltdState === 'inactive' || vltdState === 'not_fitted')) ||
          (expiryWindow === '30d' && Number.isFinite(vltdDiff) && vltdDiff <= 30) ||
          (expiryWindow === '60d' && Number.isFinite(vltdDiff) && vltdDiff <= 60);
        if (showVltd && (!vltdDt || inRange(vltdDt))) {
          const vltdLabel =
            vltdState === 'active'
              ? Number.isFinite(vltdDiff) && vltdDiff < 0
                ? 'EXPIRED'
                : 'ACTIVE'
              : vltdState === 'expired'
                ? 'EXPIRED'
                : vltdState === 'inactive'
                  ? 'INACTIVE'
                  : vltdState === 'not_fitted'
                    ? 'NOT FITTED'
                    : 'NOT AVAILABLE';
          if (vltdLabel === 'EXPIRED' || vltdLabel === 'NOT FITTED') expired++;
          out.push([
            v.regNo,
            v.rtoName,
            'VLTD (AIS-140)',
            vltdDt || (v.vltd?.deviceImei ? `IMEI ${v.vltd.deviceImei}` : 'Not Available'),
            Number.isFinite(vltdDiff) ? `${vltdDiff}d` : 'N/A',
            vltdLabel,
          ]);
        }
      }
      return {
        columns: ['Vehicle No', 'RTO Office', 'Document', 'Valid Upto', 'Days Left', 'Status'],
        summary: `${out.length} document records · ${expired} expired`,
        rowCount: out.length,
        rows: out.slice(0, 25),
      };
    }

    if (view === 'payments') {
      const filteredPay = payments.filter((p) => {
        if (vehicleRegNo !== 'ALL' && !p.vehicleRegNos.includes(vehicleRegNo)) return false;
        if (!inRange(p.paidAt)) return false;
        return true;
      });
      const totalPaid = filteredPay.reduce((s, p) => s + p.totalAmount, 0);
      return {
        columns: ['Receipt No', 'Paid Date', 'Vehicle(s)', 'Mode', 'UTR / GRN Ref', 'Paid Amount'],
        summary: `${filteredPay.length} payment receipts · Total Paid ${formatInr(totalPaid)}`,
        rowCount: filteredPay.length,
        rows: filteredPay.slice(0, 25).map((p) => [
          p.receiptNo,
          p.paidAt.slice(0, 10),
          p.vehicleRegNos.join(', '),
          p.mode,
          p.referenceNo,
          formatInr(p.totalAmount),
        ]),
      };
    }

    // executive_summary or vehicle_liability
    const byVeh = new Map<string, ChallanRecord[]>();
    for (const c of matchedChallans) {
      const k = c.vehicleRegNo.toUpperCase();
      const arr = byVeh.get(k) || [];
      arr.push(c);
      byVeh.set(k, arr);
    }
    const vehRows = matchedVehicles
      .map((v) => {
        const list = byVeh.get(v.regNo.toUpperCase()) || [];
        const pending = list.filter((c) => c.status !== 'paid');
        const court = list.filter((c) => c.status === 'court');
        const due = pending.reduce((s, c) => s + derivePrice(c), 0);
        return { v, total: list.length, pendingCount: pending.length, courtCount: court.length, due };
      })
      .filter((r) => (status === 'pending' ? r.pendingCount > 0 : true));
    const totalDue = vehRows.reduce((s, r) => s + r.due, 0);
    return {
      columns: ['Vehicle No', 'State', 'RTO Office', 'Total Challans', 'Active', 'Court', 'Pending Due'],
      summary: `${vehRows.length} vehicles · Aggregate Pending Due ${formatInr(totalDue)}`,
      rowCount: vehRows.length,
      rows: vehRows.slice(0, 25).map((r) => [
        r.v.regNo,
        r.v.stateCode,
        r.v.rtoName,
        String(r.total),
        String(r.pendingCount),
        String(r.courtCount),
        formatInr(r.due),
      ]),
    };
  }, [
    view,
    vehicles,
    challans,
    payments,
    vehicleRegNo,
    stateCode,
    status,
    challanType,
    category,
    expiryWindow,
    fromDate,
    toDate,
  ]);

  return (
    <div className="space-y-5">
      {/* Report View Selector */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Fleet Reports — PDF &amp; Excel Export Studio
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Select a report view and parameters to generate formatted multi-page PDF reports or native Excel (.xls) workbooks for <strong>{profile.companyName}</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={resetParams}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5 text-slate-500" />
            <span>Reset Parameters</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {VIEW_DEFINITIONS.map((def) => {
            const Icon = def.icon;
            const active = view === def.id;
            return (
              <button
                key={def.id}
                type="button"
                onClick={() => {
                  setView(def.id);
                  if (def.id === 'challans') setStatus('pending');
                  else setStatus('all');
                }}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer space-y-1.5 ${
                  active
                    ? 'bg-blue-50 border-blue-400 text-blue-950'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-blue-900' : 'text-slate-500'}`} />
                  <span className="text-xs font-semibold leading-tight">{def.title}</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">{def.desc}</p>
              </button>
            );
          })}
        </div>

        {/* Parameter Controls */}
        <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="rep-veh" className="block text-xs font-medium text-slate-700 mb-1">
              Vehicle Registration
            </label>
            <select
              id="rep-veh"
              value={vehicleRegNo}
              onChange={(e) => setVehicleRegNo(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              <option value="ALL">All Vehicles ({vehicles.length})</option>
              {vehicles.map((v) => (
                <option key={v.regNo} value={v.regNo}>
                  {v.regNo} — {v.rtoName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="rep-state" className="block text-xs font-medium text-slate-700 mb-1">
              State / RTO Jurisdiction
            </label>
            <select
              id="rep-state"
              value={stateCode}
              onChange={(e) => setStateCode(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              <option value="ALL">All States</option>
              {uniqueStates.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          {view === 'rto_compliance' ? (
            <div>
              <label htmlFor="rep-exp" className="block text-xs font-medium text-slate-700 mb-1">
                Expiry Window
              </label>
              <select
                id="rep-exp"
                value={expiryWindow}
                onChange={(e) => setExpiryWindow(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
              >
                <option value="all">All Documents</option>
                <option value="expired">Expired Only</option>
                <option value="30d">Expired + Due Within 30 Days</option>
                <option value="60d">Expired + Due Within 60 Days</option>
              </select>
            </div>
          ) : (
            <div>
              <label htmlFor="rep-status" className="block text-xs font-medium text-slate-700 mb-1">
                Challan Status
              </label>
              <select
                id="rep-status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
              >
                <option value="all">All Statuses</option>
                <option value="pending">Active / Pending (Unpaid + Court)</option>
                <option value="unpaid">Unpaid Only</option>
                <option value="court">Court Only</option>
                <option value="paid">Paid / Settled Only</option>
                <option value="disputed">Disputed Only</option>
              </select>
            </div>
          )}

          {view === 'challans' ? (
            <div>
              <label htmlFor="rep-type" className="block text-xs font-medium text-slate-700 mb-1">
                Challan Type
              </label>
              <select
                id="rep-type"
                value={challanType}
                onChange={(e) => setChallanType(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
              >
                <option value="all">All Challan Types</option>
                <option value="Court Payable">Court Payable</option>
                <option value="Court After Virtual">Court After Virtual</option>
                <option value="Regular e-Challan">Regular e-Challan</option>
                <option value="Paid">Paid</option>
              </select>
            </div>
          ) : (
            <div>
              <label htmlFor="rep-sort" className="block text-xs font-medium text-slate-700 mb-1">
                Sort Order
              </label>
              <div className="flex gap-1.5">
                <select
                  id="rep-sort"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="flex-1 px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                >
                  <option value="date">Date / S.No</option>
                  <option value="amount">Amount / Due</option>
                  <option value="vehicle">Vehicle No</option>
                  <option value="status">Status</option>
                </select>
                <select
                  aria-label="Sort direction"
                  value={sortDir}
                  onChange={(e) => setSortDir(e.target.value as 'asc' | 'desc')}
                  className="w-20 px-2 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                >
                  <option value="desc">Desc</option>
                  <option value="asc">Asc</option>
                </select>
              </div>
            </div>
          )}

          {view === 'challans' && (
            <div>
              <label htmlFor="rep-cat" className="block text-xs font-medium text-slate-700 mb-1">
                Category
              </label>
              <select
                id="rep-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
              >
                <option value="all">All Categories</option>
                <option value="traffic">Traffic</option>
                <option value="rto">RTO</option>
                <option value="overload">Overload</option>
                <option value="court">Court</option>
              </select>
            </div>
          )}

          <div>
            <label htmlFor="rep-from" className="block text-xs font-medium text-slate-700 mb-1">
              From Date
            </label>
            <input
              id="rep-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="rep-to" className="block text-xs font-medium text-slate-700 mb-1">
              To Date
            </label>
            <input
              id="rep-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            />
          </div>

          {view === 'challans' && (
            <div>
              <label htmlFor="rep-sort2" className="block text-xs font-medium text-slate-700 mb-1">
                Sort Order
              </label>
              <div className="flex gap-1.5">
                <select
                  id="rep-sort2"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="flex-1 px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                >
                  <option value="date">Issued Date</option>
                  <option value="amount">eChallan Price</option>
                  <option value="vehicle">Vehicle No</option>
                  <option value="status">Status</option>
                </select>
                <select
                  aria-label="Sort direction"
                  value={sortDir}
                  onChange={(e) => setSortDir(e.target.value as 'asc' | 'desc')}
                  className="w-20 px-2 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                >
                  <option value="desc">Desc</option>
                  <option value="asc">Asc</option>
                </select>
              </div>
            </div>
          )}
        </div>

        {/* Export Action Bar */}
        <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-700 font-mono tabular-nums">{preview.summary}</div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={exportUrl('pdf')}
              download
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileText className="h-4 w-4" />
              <span>Download PDF Report</span>
            </a>

            <a
              href={exportUrl('excel')}
              download
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 border border-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>Download Excel (.xls)</span>
            </a>

            <a
              href={exportUrl('csv')}
              download
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-slate-500" />
              <span>CSV</span>
            </a>
          </div>
        </div>
      </section>

      {/* Live Preview Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Live Report Preview
            <span className="ml-2 font-mono text-xs font-normal text-slate-500 tabular-nums">
              Showing {Math.min(preview.rowCount, 25)} of {preview.rowCount} matched rows
            </span>
          </h3>
        </div>

        {preview.rows.length === 0 ? (
          <div className="py-10 px-6 text-center text-xs text-slate-500">
            No records match the selected parameters. Adjust filters above and try again.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  {preview.columns.map((col) => (
                    <th key={col} className="py-2.5 px-4 whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className={`py-2.5 px-4 whitespace-nowrap tabular-nums ${
                          cIdx === 0 ? 'font-mono font-semibold text-slate-900' : 'text-slate-700'
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
