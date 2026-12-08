import { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileCheck2, HardDrive, RefreshCw, Search } from 'lucide-react';
import type { ChallanRecord, PaymentTransaction } from '../types/fleet.ts';
import { formatDateTime, formatInr, formatShortDate } from '../utils/format.ts';

interface PaymentLedgerViewProps {
  payments: PaymentTransaction[];
  challans?: ChallanRecord[];
  isSyncingPaymentStatus?: boolean;
  lastPaymentSyncAt?: string | null;
  onSyncPaymentStatus?: () => void;
}

type LedgerTab = 'all' | 'recorded' | 'disposed';

interface LedgerRow {
  key: string;
  source: 'recorded' | 'disposed';
  receiptNo: string;
  dateDisplay: string;
  sortKey: string;
  vehicleText: string;
  challanText: string;
  remarks: string;
  mode: string;
  portalName: string;
  referenceNo: string;
  amount: number;
  downloadUrl: string;
  savedReceiptPath?: string;
  originalReceiptUrl?: string;
}

export function PaymentLedgerView({
  payments,
  challans = [],
  isSyncingPaymentStatus = false,
  lastPaymentSyncAt = null,
  onSyncPaymentStatus,
}: PaymentLedgerViewProps) {
  const [tab, setTab] = useState<LedgerTab>('all');
  const [search, setSearch] = useState('');

  const { allRows, recordedRows, disposedRows, totalChallansPaid, totalSettled } = useMemo(() => {
    const coveredChallanIds = new Set<string>();
    const coveredChallanNos = new Set<string>();

    const recorded: LedgerRow[] = payments.map((tx) => {
      tx.challanIds.forEach((id) => coveredChallanIds.add(id));
      tx.challanNumbers.forEach((no) => coveredChallanNos.add(no.trim().toUpperCase()));
      return {
        key: `tx-${tx.id}`,
        source: 'recorded',
        receiptNo: tx.receiptNo,
        dateDisplay: formatDateTime(tx.paidAt),
        sortKey: tx.paidAt || '',
        vehicleText: tx.vehicleRegNos.join(', '),
        challanText: tx.challanNumbers.join(' · '),
        remarks: tx.remarks || '',
        mode: tx.mode,
        portalName: tx.portalName,
        referenceNo: tx.referenceNo,
        amount: tx.totalAmount,
        downloadUrl: `/api/payments/${encodeURIComponent(tx.id)}/receipt`,
        savedReceiptPath: tx.savedReceiptPath || (tx.savedReceiptFile ? `data/receipts/${tx.savedReceiptFile}` : undefined),
        originalReceiptUrl: tx.originalReceiptFile
          ? `/api/payments/${encodeURIComponent(tx.id)}/original-receipt`
          : undefined,
      };
    });

    const disposed: LedgerRow[] = challans
      .filter((ch) => {
        if (ch.status !== 'paid') return false;
        if (coveredChallanIds.has(ch.id)) return false;
        if (coveredChallanNos.has(ch.challanNo.trim().toUpperCase())) return false;
        return true;
      })
      .map((ch) => ({
        key: `ch-${ch.id}`,
        source: 'disposed',
        receiptNo: ch.paymentRef || 'PORTAL-PAID',
        dateDisplay: ch.paidAt ? formatDateTime(ch.paidAt) : formatShortDate(ch.issuedDate),
        sortKey: ch.paidAt || ch.issuedDate || '',
        vehicleText: ch.vehicleRegNo,
        challanText: ch.challanNo,
        remarks: ch.offense,
        mode: ch.paymentMode || 'Portal Settled / Disposed',
        portalName: ch.portalName,
        referenceNo: ch.paymentRef || 'Disposed on Portal',
        amount: typeof ch.echallanPrice === 'number' && ch.echallanPrice > 0 ? ch.echallanPrice : ch.amount,
        downloadUrl: `/api/challans/${encodeURIComponent(ch.id)}/download`,
      }));

    const combined = [...recorded, ...disposed].sort((a, b) =>
      b.sortKey.localeCompare(a.sortKey),
    );

    const settledSum =
      payments.reduce((sum, p) => sum + p.totalAmount, 0) +
      disposed.reduce((sum, r) => sum + r.amount, 0);
    const challanCount =
      payments.reduce((sum, p) => sum + p.challanIds.length, 0) + disposed.length;

    return {
      allRows: combined,
      recordedRows: recorded,
      disposedRows: disposed,
      totalChallansPaid: challanCount,
      totalSettled: settledSum,
    };
  }, [payments, challans]);

  const visibleRows = useMemo(() => {
    const base =
      tab === 'recorded' ? recordedRows : tab === 'disposed' ? disposedRows : allRows;
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (row) =>
        row.vehicleText.toLowerCase().includes(q) ||
        row.challanText.toLowerCase().includes(q) ||
        row.receiptNo.toLowerCase().includes(q) ||
        row.referenceNo.toLowerCase().includes(q) ||
        row.portalName.toLowerCase().includes(q) ||
        row.remarks.toLowerCase().includes(q),
    );
  }, [allRows, recordedRows, disposedRows, tab, search]);

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-slate-200 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Challan &amp; RTO Payment Ledger
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {recordedRows.length} recorded receipts · {disposedRows.length} portal-disposed paid challans ·{' '}
              {totalChallansPaid} total settled · {formatInr(totalSettled)} paid
              {lastPaymentSyncAt ? ` · Portal status checked ${formatDateTime(lastPaymentSyncAt)}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onSyncPaymentStatus && (
              <button
                type="button"
                onClick={onSyncPaymentStatus}
                disabled={isSyncingPaymentStatus}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                title="Check live portal for newly paid challans and automatically update Payment History"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-emerald-700 ${isSyncingPaymentStatus ? 'animate-spin' : ''}`} />
                <span>{isSyncingPaymentStatus ? 'Syncing Paid...' : 'Auto-Sync Paid from Portal'}</span>
              </button>
            )}

            <a
              href="/api/export/csv"
              download
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-slate-500" />
              <span>Export Report CSV</span>
            </a>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="inline-flex items-center bg-slate-100 p-1 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setTab('all')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Paid ({allRows.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('recorded')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'recorded'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Recorded Receipts ({recordedRows.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('disposed')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'disposed'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Portal Disposed ({disposedRows.length})
            </button>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search vehicle, challan, or receipt..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-700"
            />
          </div>
        </div>
      </div>

      {visibleRows.length === 0 ? (
        <div className="py-12 px-6 text-center">
          <p className="text-sm font-medium text-slate-900">
            {search.trim()
              ? 'No paid challans match your search'
              : tab === 'recorded'
                ? 'No direct receipts recorded in FleetChallan yet'
                : 'No paid challans recorded yet'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {tab === 'recorded' && disposedRows.length > 0
              ? `Switch to "All Paid" or "Portal Disposed" to view all ${disposedRows.length} paid challans synced from Parivahan / eChallan.`
              : 'When you pay or click "Mark Paid" on any pending challan, the receipt reference and UTR/GRN appear here immediately.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 pl-5 pr-3">Receipt / Status</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Vehicle(s) &amp; Challan(s)</th>
                <th className="py-2.5 px-3">Payment Mode &amp; Portal</th>
                <th className="py-2.5 px-3">UTR / Portal Ref</th>
                <th className="py-2.5 px-3 text-right">Amount Paid</th>
                <th className="py-2.5 pl-3 pr-5 text-right">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {visibleRows.map((row) => (
                <tr key={row.key} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3.5 pl-5 pr-3 whitespace-nowrap">
                    <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {row.receiptNo}
                    </div>
                    <div className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 mt-0.5">
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                      <span>{row.source === 'recorded' ? 'Recorded Receipt' : 'Portal Paid'}</span>
                    </div>
                    {row.savedReceiptPath && (
                      <div
                        className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-900 mt-0.5 block"
                        title={`Archived permanently at ${row.savedReceiptPath}`}
                      >
                        <HardDrive className="h-2.5 w-2.5 shrink-0 inline" />
                        <span>Saved in System</span>
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-3 text-xs text-slate-600 whitespace-nowrap tabular-nums">
                    {row.dateDisplay}
                  </td>
                  <td className="py-3.5 px-3">
                    <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {row.vehicleText}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                      {row.challanText}
                    </div>
                    {row.remarks && (
                      <div className="text-xs text-slate-500 mt-0.5 line-clamp-1">{row.remarks}</div>
                    )}
                  </td>
                  <td className="py-3.5 px-3 whitespace-nowrap">
                    <div className="text-xs font-medium text-slate-800">{row.mode}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{row.portalName}</div>
                  </td>
                  <td className="py-3.5 px-3 font-mono text-xs text-slate-800 whitespace-nowrap">
                    {row.referenceNo}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono text-sm font-semibold text-emerald-700 whitespace-nowrap tabular-nums">
                    {formatInr(row.amount)}
                  </td>
                  <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <a
                        href={row.downloadUrl}
                        download
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md whitespace-nowrap shrink-0"
                      >
                        <Download className="h-3.5 w-3.5 text-slate-500" />
                        <span>Download PDF</span>
                      </a>
                      {row.originalReceiptUrl && (
                        <a
                          href={row.originalReceiptUrl}
                          download
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-md whitespace-nowrap shrink-0"
                          title="Download original uploaded government portal receipt"
                        >
                          <FileCheck2 className="h-3.5 w-3.5 text-emerald-700" />
                          <span>Govt Receipt</span>
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
