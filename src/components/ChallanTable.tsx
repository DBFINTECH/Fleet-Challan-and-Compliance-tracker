import { Fragment, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Info,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  ChallanDisplayType,
  ChallanRecord,
  ChallanStatus,
  PortalInfo,
  Vehicle,
} from '../types/fleet.ts';
import { copyToClipboard, daysUntil, formatInr, formatShortDate, getLast5 } from '../utils/format.ts';
import {
  buildAutoFillPortalUrl,
  extractAutoFillPayload,
  resolveRelevantPaymentPortals,
  stageAutoPayForExtension,
} from '../utils/portalAutoPay.ts';

interface ChallanTableProps {
  challans: ChallanRecord[];
  vehicles: Vehicle[];
  portals: PortalInfo[];
  isRefreshing: boolean;
  checkingRegNos: Set<string>;
  onRefreshAll: () => void;
  onRefreshVehicle: (regNo: string) => void;
  onPayChallans: (selected: ChallanRecord[]) => void;
  onMarkBatchPaid?: (selected: ChallanRecord[]) => void;
  onUpdateStatus: (id: string, status: ChallanStatus) => void;
  onDeleteChallan: (id: string) => void;
  onOpenLogChallan: () => void;
  isSyncingPaymentStatus?: boolean;
  onSyncPaymentStatus?: (opts?: { vehicleRegNos?: string[]; challanIds?: string[] }) => void;
}

type ChallanTab = 'pending' | 'unpaid' | 'court' | 'paid' | 'all';

function resolveChallanType(ch: ChallanRecord): ChallanDisplayType {
  if (ch.challanType) return ch.challanType;
  if (ch.status === 'paid') return 'Paid';
  if (ch.status === 'court') {
    return ch.portalId === 'virtual_courts' ? 'Court After Virtual' : 'Court Payable';
  }
  if (ch.status === 'disputed') return 'Disputed';
  return 'Regular e-Challan';
}

function resolveEchallanPrice(ch: ChallanRecord): number {
  if (typeof ch.echallanPrice === 'number' && Number.isFinite(ch.echallanPrice)) {
    return ch.echallanPrice;
  }
  return ch.amount;
}

function formatCategoryLabel(cat?: string): string {
  if (!cat) return 'Not Available';
  if (cat === 'rto') return 'RTO';
  if (cat === 'traffic') return 'Traffic';
  if (cat === 'overload') return 'Overload';
  if (cat === 'court') return 'Court';
  return 'Not Available';
}

export function ChallanTable({
  challans,
  vehicles,
  portals,
  isRefreshing,
  checkingRegNos,
  onRefreshAll,
  onRefreshVehicle,
  onPayChallans,
  onMarkBatchPaid,
  onUpdateStatus,
  onDeleteChallan,
  onOpenLogChallan,
  isSyncingPaymentStatus = false,
  onSyncPaymentStatus,
}: ChallanTableProps) {
  const [showFilters, setShowFilters] = useState(false);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<ChallanTab>('pending');
  const [portalFilter, setPortalFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const vehicleMap = useMemo(() => {
    const map = new Map<string, Vehicle>();
    for (const v of vehicles) map.set(v.regNo.toUpperCase(), v);
    return map;
  }, [vehicles]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (search.trim()) count++;
    if (tab !== 'pending') count++;
    if (portalFilter !== 'all') count++;
    if (categoryFilter !== 'all') count++;
    if (typeFilter !== 'all') count++;
    if (dateFrom) count++;
    if (dateTo) count++;
    return count;
  }, [search, tab, portalFilter, categoryFilter, typeFilter, dateFrom, dateTo]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return challans.filter((c) => {
      if (tab === 'pending' && c.status === 'paid') return false;
      if (tab === 'unpaid' && c.status !== 'unpaid') return false;
      if (tab === 'court' && c.status !== 'court') return false;
      if (tab === 'paid' && c.status !== 'paid') return false;
      if (portalFilter !== 'all' && c.portalId !== portalFilter) return false;
      if (categoryFilter !== 'all' && c.category !== categoryFilter) return false;
      if (typeFilter !== 'all' && resolveChallanType(c) !== typeFilter) return false;
      if (dateFrom && c.issuedDate < dateFrom) return false;
      if (dateTo && c.issuedDate > dateTo) return false;
      if (!q) return true;
      return (
        c.vehicleRegNo.toLowerCase().includes(q) ||
        c.vehicleRegNo.replace(/-/g, '').toLowerCase().includes(q) ||
        c.challanNo.toLowerCase().includes(q) ||
        c.offense.toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q) ||
        c.portalName.toLowerCase().includes(q)
      );
    });
  }, [challans, search, tab, portalFilter, categoryFilter, typeFilter, dateFrom, dateTo]);

  const selectableVisible = useMemo(
    () => filtered.filter((c) => c.status !== 'paid'),
    [filtered],
  );

  const selectedRecords = useMemo(
    () => challans.filter((c) => selectedIds.has(c.id) && c.status !== 'paid'),
    [challans, selectedIds],
  );

  const selectedTotal = selectedRecords.reduce((sum, c) => sum + resolveEchallanPrice(c), 0);

  const allVisibleSelected =
    selectableVisible.length > 0 &&
    selectableVisible.every((c) => selectedIds.has(c.id));

  const toggleAllVisible = () => {
    const next = new Set(selectedIds);
    if (allVisibleSelected) {
      for (const c of selectableVisible) next.delete(c.id);
    } else {
      for (const c of selectableVisible) next.add(c.id);
    }
    setSelectedIds(next);
  };

  const toggleOne = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const toggleExpand = (id: string) => {
    const next = new Set(expandedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpandedIds(next);
  };

  const resetFilters = () => {
    setSearch('');
    setTab('pending');
    setPortalFilter('all');
    setCategoryFilter('all');
    setTypeFilter('all');
    setDateFrom('');
    setDateTo('');
  };

  const buildReportUrl = (format: 'pdf' | 'excel') => {
    const qs = new URLSearchParams({
      view: 'challans',
      format,
      status: tab,
    });
    if (categoryFilter !== 'all') qs.set('category', categoryFilter);
    if (typeFilter !== 'all') qs.set('challanType', typeFilter);
    if (dateFrom) qs.set('fromDate', dateFrom);
    if (dateTo) qs.set('toDate', dateTo);
    return `/api/reports/export?${qs.toString()}`;
  };

  const buildChallanBundleUrl = (ids?: string[]) => {
    if (ids && ids.length === 1) {
      return `/api/challans/${encodeURIComponent(ids[0])}/download`;
    }
    if (ids && ids.length > 1) {
      return `/api/challans/download-bundle?ids=${encodeURIComponent(ids.join(','))}`;
    }
    if (filtered.length === 1) {
      return `/api/challans/${encodeURIComponent(filtered[0].id)}/download`;
    }
    if (filtered.length > 1 && filtered.length <= 80 && search.trim()) {
      return `/api/challans/download-bundle?ids=${encodeURIComponent(filtered.map((c) => c.id).join(','))}`;
    }
    const qs = new URLSearchParams({ status: tab });
    if (categoryFilter !== 'all') qs.set('category', categoryFilter);
    if (typeFilter !== 'all') qs.set('challanType', typeFilter);
    if (dateFrom) qs.set('fromDate', dateFrom);
    if (dateTo) qs.set('toDate', dateTo);
    return `/api/challans/download-bundle?${qs.toString()}`;
  };

  return (
    <div className="space-y-4">
      {/* Top Collapsible Filters Card (Matches Reference Display) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
              <SlidersHorizontal className="h-4 w-4 text-amber-600" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Filters
                {activeFilterCount > 0 && (
                  <span className="ml-2 font-mono text-xs font-medium text-amber-700">
                    · {activeFilterCount} active
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Narrow the payment queue by category, status, date, or challan type.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{showFilters ? 'Hide Filters' : 'Show Filters'}</span>
            {showFilters ? (
              <ChevronUp className="h-3.5 w-3.5 text-slate-500" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
            )}
          </button>
        </div>

        {showFilters && (
          <div className="px-5 pb-5 pt-3 border-t border-slate-100 bg-slate-50/70 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label htmlFor="ch-search" className="block text-xs font-medium text-slate-600 mb-1">
                  Search Vehicle / Challan / Offense
                </label>
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="ch-search"
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="e.g. RJ09GD9899 or HR4833..."
                    className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-700"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ch-type" className="block text-xs font-medium text-slate-600 mb-1">
                  Challan Type
                </label>
                <select
                  id="ch-type"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:border-blue-700"
                >
                  <option value="all">All Challan Types</option>
                  <option value="Court Payable">Court Payable</option>
                  <option value="Court After Virtual">Court After Virtual</option>
                  <option value="Regular e-Challan">Regular e-Challan</option>
                  <option value="Disputed">Disputed</option>
                  <option value="Paid">Paid</option>
                </select>
              </div>

              <div>
                <label htmlFor="ch-category" className="block text-xs font-medium text-slate-600 mb-1">
                  Category
                </label>
                <select
                  id="ch-category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:border-blue-700"
                >
                  <option value="all">All Categories</option>
                  <option value="traffic">Traffic</option>
                  <option value="rto">RTO</option>
                  <option value="overload">Overload</option>
                  <option value="court">Court</option>
                </select>
              </div>

              <div>
                <label htmlFor="ch-portal" className="block text-xs font-medium text-slate-600 mb-1">
                  Official Portal
                </label>
                <select
                  id="ch-portal"
                  value={portalFilter}
                  onChange={(e) => setPortalFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:border-blue-700"
                >
                  <option value="all">All India ({portals.length} Portals)</option>
                  {portals.map((p) => (
                    <option key={p.id} value={p.id}>
                      [{p.stateCode}] {p.shortName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <span className="block text-xs font-medium text-slate-600 mb-1">Queue Status</span>
                  <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                    {(
                      [
                        { id: 'pending', label: 'Active' },
                        { id: 'unpaid', label: 'Unpaid' },
                        { id: 'court', label: 'Court' },
                        { id: 'paid', label: 'Paid' },
                        { id: 'all', label: 'All' },
                      ] as Array<{ id: ChallanTab; label: string }>
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setTab(item.id)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          tab === item.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="ch-from" className="block text-xs font-medium text-slate-600 mb-1">
                    Issued From
                  </label>
                  <input
                    id="ch-from"
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800"
                  />
                </div>

                <div>
                  <label htmlFor="ch-to" className="block text-xs font-medium text-slate-600 mb-1">
                    Issued To
                  </label>
                  <input
                    id="ch-to"
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800"
                  />
                </div>
              </div>

              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                >
                  Reset Filters
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Main Active Challans Card (Matches Reference Display) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 space-y-3">
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Active Challans
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Review challans, make payments, and track their status.
              </p>
              <p className="text-xs text-slate-500 mt-2">
                Scroll horizontally to see all columns. Expand a vehicle row for additional details.
                <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                <span className="font-mono font-semibold text-slate-700 tabular-nums">
                  {filtered.length} shown
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {filtered.length > 0 && (
                <a
                  href={buildChallanBundleUrl()}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
                  title={
                    filtered.length === 1
                      ? 'Download Challan Slip PDF'
                      : `Download all ${filtered.length} filtered challan PDFs as a ZIP archive`
                  }
                >
                  <Download className="h-3.5 w-3.5 text-blue-800" />
                  <span>
                    {filtered.length === 1
                      ? 'Download Challan PDF'
                      : `Download Challans (${filtered.length} ZIP)`}
                  </span>
                </a>
              )}

              <a
                href={buildReportUrl('pdf')}
                download
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                title="Download filtered challans as PDF Report"
              >
                <FileText className="h-3.5 w-3.5 text-red-700" />
                <span>PDF</span>
              </a>

              <a
                href={buildReportUrl('excel')}
                download
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                title="Download filtered challans as Excel (.xls)"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                <span>Excel</span>
              </a>

              <button
                type="button"
                onClick={onOpenLogChallan}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-slate-500" />
                <span>Log Challan</span>
              </button>

              {onSyncPaymentStatus && (
                <button
                  type="button"
                  onClick={() =>
                    onSyncPaymentStatus(
                      selectedRecords.length > 0
                        ? { challanIds: selectedRecords.map((r) => r.id) }
                        : undefined,
                    )
                  }
                  disabled={isSyncingPaymentStatus || isRefreshing}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                  title="Check live portal for newly paid/disposed challans and auto-update payment status & Payment History"
                >
                  {isSyncingPaymentStatus ? (
                    <RefreshCw className="h-3.5 w-3.5 text-emerald-700 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                  )}
                  <span>
                    {isSyncingPaymentStatus
                      ? 'Checking Paid...'
                      : selectedRecords.length > 0
                        ? `Sync Paid (${selectedRecords.length})`
                        : 'Sync Paid Status'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onRefreshAll}
                disabled={isRefreshing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-slate-600 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>{isRefreshing ? 'Refreshing...' : 'Refresh'}</span>
              </button>
            </div>
          </div>

          {selectedRecords.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg">
              <div className="text-sm text-amber-950">
                <span className="font-semibold tabular-nums">
                  {selectedRecords.length} challan{selectedRecords.length > 1 ? 's' : ''} selected
                </span>
                <span className="mx-2 text-amber-300" aria-hidden="true">·</span>
                <span className="font-mono font-semibold tabular-nums text-emerald-800">
                  eChallan Total {formatInr(selectedTotal)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 rounded-md cursor-pointer"
                >
                  Clear
                </button>
                <a
                  href={buildChallanBundleUrl(selectedRecords.map((r) => r.id))}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-950 bg-white border border-blue-300 hover:bg-blue-50 rounded-md whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5 text-blue-800" />
                  <span>
                    {selectedRecords.length === 1
                      ? 'Download Challan PDF'
                      : `Download Selected (${selectedRecords.length} ZIP)`}
                  </span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    if (onMarkBatchPaid) {
                      onMarkBatchPaid(selectedRecords);
                    } else {
                      selectedRecords.forEach((rec) => onUpdateStatus(rec.id, 'paid'));
                    }
                    setSelectedIds(new Set());
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-md cursor-pointer whitespace-nowrap shrink-0"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                  <span>Mark Selected Paid</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onPayChallans(selectedRecords);
                    setSelectedIds(new Set());
                  }}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-amber-600 border border-amber-700 hover:bg-amber-700 rounded-md cursor-pointer whitespace-nowrap shrink-0"
                >
                  Direct Pay Selected ({formatInr(selectedTotal)})
                </button>
              </div>
            </div>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="py-12 px-6 text-center">
            <p className="text-sm font-medium text-slate-900">No challans match the current filters</p>
            <p className="text-xs text-slate-500 mt-1">
              Adjust filters above, click Refresh to check live portals, or log a challan manually.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1160px] text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-3 pl-5 pr-3 w-20 whitespace-nowrap">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        aria-label="Select all active challans"
                        checked={allVisibleSelected}
                        onChange={toggleAllVisible}
                        disabled={selectableVisible.length === 0}
                        className="h-4 w-4 rounded border-slate-300 text-blue-900 focus:ring-blue-700 cursor-pointer"
                      />
                      <span>Select</span>
                    </label>
                  </th>
                  <th className="py-3 px-3 whitespace-nowrap">Vehicle No</th>
                  <th className="py-3 px-3 whitespace-nowrap">Challan No</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Fine</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">eChallan Price</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Discount</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Disc %</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">Action</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">Update</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">Challan Type</th>
                  <th className="py-3 px-3 whitespace-nowrap">Category</th>
                  <th className="py-3 px-3 whitespace-nowrap">Issued Date</th>
                  <th className="py-3 pl-3 pr-5 text-right whitespace-nowrap">Slip</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((ch, idx) => {
                  const isPaid = ch.status === 'paid';
                  const isExpanded = expandedIds.has(ch.id);
                  const isRowUpdating = checkingRegNos.has(ch.vehicleRegNo);
                  const displayType = resolveChallanType(ch);
                  const echallanPrice = resolveEchallanPrice(ch);
                  const hasDiscount =
                    typeof ch.discountAmount === 'number' && ch.discountAmount > 0;
                  const discountNA =
                    ch.amount === 0 ||
                    displayType === 'Court Payable' ||
                    (ch.discountAmount === undefined && echallanPrice > ch.amount);
                  const discAmount = hasDiscount ? ch.discountAmount! : 0;
                  const discPct =
                    typeof ch.discountPercent === 'number'
                      ? ch.discountPercent
                      : ch.amount > 0 && hasDiscount
                        ? (discAmount / ch.amount) * 100
                        : 0;
                  const receiptReported = Boolean(ch.receiptReported) || (ch.amount === 0 && !isPaid);
                  const vehicle = vehicleMap.get(ch.vehicleRegNo.toUpperCase());
                  const compactReg = ch.vehicleRegNo.replace(/-/g, '');
                  const dueDiff = daysUntil(ch.dueDate);

                  return (
                    <Fragment key={ch.id}>
                      <tr
                        className={`transition-colors ${
                          isExpanded ? 'bg-slate-50/90' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        {/* Select + Row # */}
                        <td className="py-3.5 pl-5 pr-3 whitespace-nowrap">
                          <label className="inline-flex items-center gap-2.5 cursor-pointer">
                            <input
                              type="checkbox"
                              aria-label={`Select challan ${ch.challanNo}`}
                              checked={selectedIds.has(ch.id)}
                              disabled={isPaid}
                              onChange={() => toggleOne(ch.id)}
                              className="h-4 w-4 rounded border-slate-300 text-blue-900 focus:ring-blue-700 cursor-pointer disabled:opacity-40"
                            />
                            <span className="font-mono text-xs text-slate-600 tabular-nums">
                              {idx + 1}
                            </span>
                          </label>
                        </td>

                        {/* Vehicle No + Expand Toggle */}
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleExpand(ch.id)}
                            aria-expanded={isExpanded}
                            className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-slate-800 hover:text-blue-900 cursor-pointer"
                            title="Expand vehicle & challan details"
                          >
                            <span className="tabular-nums">{compactReg}</span>
                            {isExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                            )}
                          </button>
                        </td>

                        {/* Challan No */}
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <span className="font-mono text-[13px] font-medium text-slate-900 tabular-nums">
                            {ch.challanNo}
                          </span>
                        </td>

                        {/* Fine */}
                        <td className="py-3.5 px-3 text-right whitespace-nowrap">
                          <div className="font-mono text-xs font-medium text-slate-700 tabular-nums">
                            {formatInr(ch.amount)}
                          </div>
                          {receiptReported && (
                            <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md">
                              <Info className="h-3 w-3 text-amber-600 shrink-0" />
                              <span>Receipt reported</span>
                            </div>
                          )}
                        </td>

                        {/* eChallan Price */}
                        <td className="py-3.5 px-3 text-right whitespace-nowrap">
                          <span
                            className={`font-mono text-[13px] font-semibold tabular-nums ${
                              isPaid ? 'text-slate-400 line-through' : 'text-emerald-600'
                            }`}
                          >
                            {formatInr(echallanPrice)}
                          </span>
                        </td>

                        {/* Discount */}
                        <td className="py-3.5 px-3 text-right whitespace-nowrap">
                          {discountNA ? (
                            <span className="text-xs text-slate-500">Not Applicable</span>
                          ) : (
                            <span
                              className={`font-mono text-xs tabular-nums ${
                                hasDiscount ? 'text-emerald-600 font-semibold' : 'text-slate-600'
                              }`}
                            >
                              {formatInr(discAmount)}
                            </span>
                          )}
                        </td>

                        {/* Disc % */}
                        <td className="py-3.5 px-3 text-right whitespace-nowrap">
                          {discountNA ? (
                            <span className="text-xs text-slate-500">Not Applicable</span>
                          ) : (
                            <span
                              className={`font-mono text-xs tabular-nums ${
                                hasDiscount ? 'text-emerald-600 font-semibold' : 'text-slate-600'
                              }`}
                            >
                              {discPct.toFixed(2)}%
                            </span>
                          )}
                        </td>

                        {/* Action: Pay Now (Warm Amber Outlined Button matching display) */}
                        <td className="py-3.5 px-3 text-center whitespace-nowrap">
                          {isPaid ? (
                            <a
                              href={`/api/challans/${encodeURIComponent(ch.id)}/download`}
                              download
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap"
                            >
                              <Download className="h-3 w-3" />
                              <span>Receipt</span>
                            </a>
                          ) : (
                            <div className="inline-flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => onPayChallans([ch])}
                                className="px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              >
                                Pay Now
                              </button>
                              <button
                                type="button"
                                onClick={() => onUpdateStatus(ch.id, 'paid')}
                                title={`Mark challan ${ch.challanNo} as Paid (locks against cached API overwrites)`}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                                <span>Mark Paid</span>
                              </button>
                              {(() => {
                                const directPortal = resolveRelevantPaymentPortals([ch], portals, vehicles)[0];
                                if (!directPortal) return null;
                                const payload = extractAutoFillPayload(ch, vehicle);
                                const autoHref = buildAutoFillPortalUrl(directPortal.url, payload);
                                return (
                                  <a
                                    href={autoHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onMouseDown={() => stageAutoPayForExtension(payload)}
                                    onClick={() => {
                                      stageAutoPayForExtension(payload);
                                      copyToClipboard(ch.challanNo);
                                    }}
                                    title={`Auto-open ${directPortal.title} & auto-fill to Captcha for ${ch.challanNo}`}
                                    aria-label={`Auto-open ${directPortal.title} for challan ${ch.challanNo}`}
                                    className="p-1.5 text-blue-900 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors shrink-0"
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                  </a>
                                );
                              })()}
                            </div>
                          )}
                        </td>

                        {/* Update (Per-Row Refresh) */}
                        <td className="py-3.5 px-3 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onRefreshVehicle(ch.vehicleRegNo)}
                            disabled={isRowUpdating}
                            title={`Refresh live challans for ${ch.vehicleRegNo}`}
                            aria-label={`Refresh ${ch.vehicleRegNo}`}
                            className="p-1.5 text-slate-500 hover:text-blue-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`h-4 w-4 ${isRowUpdating ? 'animate-spin text-blue-900' : ''}`}
                            />
                          </button>
                        </td>

                        {/* Challan Type */}
                        <td className="py-3.5 px-3 text-center whitespace-nowrap">
                          <span
                            className={`inline-block px-3 py-1 text-xs font-medium rounded-md border ${
                              displayType === 'Court Payable'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : displayType === 'Court After Virtual' || displayType === 'Virtual Court'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : displayType === 'Paid'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-slate-50 text-slate-700 border-slate-200'
                            }`}
                          >
                            {displayType}
                          </span>
                        </td>

                        {/* Category */}
                        <td className="py-3.5 px-3 whitespace-nowrap text-xs text-slate-600">
                          {formatCategoryLabel(ch.category)}
                        </td>

                        {/* Issued Date */}
                        <td className="py-3.5 px-3 whitespace-nowrap text-xs text-slate-600 tabular-nums">
                          {formatShortDate(ch.issuedDate)}
                        </td>

                        {/* Download Slip */}
                        <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                          <a
                            href={`/api/challans/${encodeURIComponent(ch.id)}/download`}
                            download
                            title={isPaid ? 'Download Paid Receipt PDF' : 'Download Challan Slip PDF'}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
                          >
                            <Download className="h-3.5 w-3.5 text-slate-500" />
                            <span>PDF</span>
                          </a>
                        </td>
                      </tr>

                      {/* Expanded Vehicle & Challan Details Panel */}
                      {isExpanded && (
                        <tr className="bg-slate-50/95">
                          <td colSpan={13} className="px-6 py-4 border-t border-slate-100">
                            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
                              <div className="md:col-span-2 space-y-1">
                                <div className="text-slate-500 font-medium">Offense &amp; Section</div>
                                <div className="text-slate-900 font-medium leading-snug">
                                  {ch.offense}
                                </div>
                                <div className="text-slate-600">
                                  {ch.section} <span aria-hidden="true">·</span> {ch.location} ({ch.state})
                                </div>
                              </div>

                              <div className="space-y-1">
                                <div className="text-slate-500 font-medium">Vehicle &amp; Portal Details</div>
                                <div className="font-mono text-slate-800">
                                  Reg: {ch.vehicleRegNo}
                                  {vehicle?.chassisNo && (
                                    <span className="ml-2 text-slate-500">
                                      · Chassis …{getLast5(vehicle.chassisNo)}
                                    </span>
                                  )}
                                </div>
                                {(() => {
                                  const matchedPortal = resolveRelevantPaymentPortals([ch], portals, vehicles)[0];
                                  return (
                                    <div className="text-slate-600">
                                      {matchedPortal?.title || ch.portalName}{' '}
                                      <a
                                        href={buildAutoFillPortalUrl(
                                          matchedPortal?.url || ch.payUrl,
                                          extractAutoFillPayload(ch, vehicle),
                                        )}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onMouseDown={() => stageAutoPayForExtension(extractAutoFillPayload(ch, vehicle))}
                                        onClick={() => {
                                          stageAutoPayForExtension(extractAutoFillPayload(ch, vehicle));
                                          copyToClipboard(ch.challanNo);
                                        }}
                                        className="inline-flex items-center gap-0.5 text-blue-800 hover:underline ml-1"
                                      >
                                        <span>Auto-Fill Portal</span>
                                        <ExternalLink className="h-3 w-3" />
                                      </a>
                                    </div>
                                  );
                                })()}
                                <div className="text-slate-500 tabular-nums">
                                  {isPaid
                                    ? `Paid ${formatShortDate(ch.paidAt)} (Ref: ${ch.paymentRef || 'Recorded'})`
                                    : dueDiff < 0
                                      ? `Overdue by ${Math.abs(dueDiff)} days`
                                      : `Due ${formatShortDate(ch.dueDate)}`}
                                </div>
                              </div>

                              <div className="flex flex-col justify-between items-start md:items-end gap-2">
                                {!isPaid && (
                                  <div className="flex items-center gap-2">
                                    <label
                                      htmlFor={`status-${ch.id}`}
                                      className="text-slate-500 font-medium"
                                    >
                                      Status:
                                    </label>
                                    <select
                                      id={`status-${ch.id}`}
                                      value={ch.status}
                                      onChange={(e) =>
                                        onUpdateStatus(ch.id, e.target.value as ChallanStatus)
                                      }
                                      className="px-2 py-1 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-800 cursor-pointer"
                                    >
                                      <option value="unpaid">Unpaid</option>
                                      <option value="court">Virtual / Reg Court</option>
                                      <option value="disputed">Disputed</option>
                                      <option value="paid">Paid</option>
                                    </select>
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center gap-2">
                                  {!isPaid && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => onUpdateStatus(ch.id, 'paid')}
                                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-md cursor-pointer"
                                      >
                                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                                        <span>Mark Paid</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => onPayChallans([ch])}
                                        className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer"
                                      >
                                        Open Direct Payment
                                      </button>
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => onDeleteChallan(ch.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    <span>Remove</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
