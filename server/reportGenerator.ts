import type {
  ChallanRecord,
  PaymentTransaction,
  RegisteredUserProfile,
  Vehicle,
} from '../src/types/fleet.ts';

export type ReportViewType =
  | 'executive_summary'
  | 'challans'
  | 'rto_compliance'
  | 'payments'
  | 'vehicle_liability';

export type ReportFormat = 'pdf' | 'excel' | 'csv';

export interface ReportFilterParams {
  view: ReportViewType;
  format: ReportFormat;
  vehicleRegNo?: string;
  stateCode?: string;
  status?: string; // 'all' | 'pending' | 'unpaid' | 'court' | 'paid' | 'disputed'
  challanType?: string; // 'all' | 'Court Payable' | 'Court After Virtual' | 'Regular e-Challan'
  category?: string; // 'all' | 'traffic' | 'rto' | 'overload' | 'court'
  expiryWindow?: string; // 'all' | 'expired' | '30d' | '60d'
  fromDate?: string; // YYYY-MM-DD
  toDate?: string; // YYYY-MM-DD
  sortBy?: string; // 'date' | 'amount' | 'vehicle' | 'status'
  sortDir?: 'asc' | 'desc';
}

export interface ReportColumn {
  key: string;
  label: string;
  widthChars: number;
  excelWidth: number;
  align?: 'left' | 'right';
  numeric?: boolean;
}

export interface BuiltReportDataset {
  view: ReportViewType;
  title: string;
  subtitle: string;
  generatedAt: string;
  filterSummary: string;
  kpis: Array<{ label: string; value: string }>;
  columns: ReportColumn[];
  rows: Array<Record<string, string | number>>;
  totalsRow?: Record<string, string | number>;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function daysUntilIso(isoDate?: string): number | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = Date.UTC(y, m - 1, d);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target - today) / MS_PER_DAY);
}

export function deriveChallanDisplayType(ch: ChallanRecord): string {
  if (ch.challanType) return ch.challanType;
  if (ch.status === 'paid') return 'Paid';
  if (ch.status === 'court') {
    return ch.portalId === 'virtual_courts' ? 'Court After Virtual' : 'Court Payable';
  }
  if (ch.status === 'disputed') return 'Disputed';
  return 'Regular e-Challan';
}

export function deriveChallanPrice(ch: ChallanRecord): number {
  if (typeof ch.echallanPrice === 'number' && Number.isFinite(ch.echallanPrice)) {
    return ch.echallanPrice;
  }
  return ch.amount;
}

function formatInrPlain(num: number): string {
  return `INR ${Math.round(num).toLocaleString('en-IN')}`;
}

function inDateRange(isoDate: string | undefined, fromDate?: string, toDate?: string): boolean {
  if (!fromDate && !toDate) return true;
  if (!isoDate) return false;
  const day = isoDate.slice(0, 10);
  if (fromDate && day < fromDate) return false;
  if (toDate && day > toDate) return false;
  return true;
}

export function buildReportDataset(
  store: {
    vehicles: Vehicle[];
    challans: ChallanRecord[];
    payments: PaymentTransaction[];
    registeredProfile: RegisteredUserProfile;
  },
  params: ReportFilterParams,
): BuiltReportDataset {
  const generatedAt = new Date().toISOString();
  const regFilter = (params.vehicleRegNo || '').trim().toUpperCase();
  const stateFilter = (params.stateCode || '').trim().toUpperCase();
  const statusFilter = (params.status || 'all').trim().toLowerCase();
  const typeFilter = (params.challanType || 'all').trim();
  const catFilter = (params.category || 'all').trim().toLowerCase();
  const expiryWindow = (params.expiryWindow || 'all').trim().toLowerCase();
  const fromDate = params.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(params.fromDate) ? params.fromDate : undefined;
  const toDate = params.toDate && /^\d{4}-\d{2}-\d{2}$/.test(params.toDate) ? params.toDate : undefined;
  const sortBy = (params.sortBy || 'date').trim().toLowerCase();
  const sortDir: 'asc' | 'desc' = params.sortDir === 'asc' ? 'asc' : 'desc';

  const filterParts: string[] = [];
  if (regFilter && regFilter !== 'ALL') filterParts.push(`Vehicle: ${regFilter}`);
  if (stateFilter && stateFilter !== 'ALL') filterParts.push(`State: ${stateFilter}`);
  if (statusFilter !== 'all') filterParts.push(`Status: ${statusFilter.toUpperCase()}`);
  if (typeFilter !== 'all') filterParts.push(`Type: ${typeFilter}`);
  if (catFilter !== 'all') filterParts.push(`Category: ${catFilter.toUpperCase()}`);
  if (expiryWindow !== 'all') filterParts.push(`Expiry: ${expiryWindow}`);
  if (fromDate || toDate) filterParts.push(`Date: ${fromDate || 'Start'} to ${toDate || 'Today'}`);
  const filterSummary = filterParts.length > 0 ? filterParts.join(' | ') : 'All Fleet Records (No Restrictions)';

  const matchingVehicles = store.vehicles.filter((v) => {
    if (regFilter && regFilter !== 'ALL' && v.regNo.toUpperCase() !== regFilter) return false;
    if (stateFilter && stateFilter !== 'ALL' && v.stateCode.toUpperCase() !== stateFilter) return false;
    return true;
  });
  const matchingVehicleSet = new Set(matchingVehicles.map((v) => v.regNo.toUpperCase()));

  const matchingChallans = store.challans.filter((c) => {
    if (regFilter && regFilter !== 'ALL' && c.vehicleRegNo.toUpperCase() !== regFilter) return false;
    if (stateFilter && stateFilter !== 'ALL') {
      const vState = c.state?.toUpperCase() || c.vehicleRegNo.slice(0, 2).toUpperCase();
      if (vState !== stateFilter && !matchingVehicleSet.has(c.vehicleRegNo.toUpperCase())) return false;
    }
    if (statusFilter === 'pending' && c.status === 'paid') return false;
    if (statusFilter !== 'all' && statusFilter !== 'pending' && c.status !== statusFilter) return false;
    if (typeFilter !== 'all' && deriveChallanDisplayType(c) !== typeFilter) return false;
    if (catFilter !== 'all' && c.category !== catFilter) return false;
    if (!inDateRange(c.issuedDate, fromDate, toDate)) return false;
    return true;
  });

  const dirMul = sortDir === 'asc' ? 1 : -1;

  if (params.view === 'challans') {
    const sorted = [...matchingChallans].sort((a, b) => {
      if (sortBy === 'amount') return (deriveChallanPrice(a) - deriveChallanPrice(b)) * dirMul;
      if (sortBy === 'vehicle') return a.vehicleRegNo.localeCompare(b.vehicleRegNo) * dirMul;
      if (sortBy === 'status') return a.status.localeCompare(b.status) * dirMul;
      return a.issuedDate.localeCompare(b.issuedDate) * dirMul;
    });

    const totalFine = sorted.reduce((s, c) => s + c.amount, 0);
    const totalPrice = sorted.reduce((s, c) => s + deriveChallanPrice(c), 0);
    const totalDiscount = sorted.reduce((s, c) => s + (c.discountAmount || 0), 0);
    const activeCount = sorted.filter((c) => c.status !== 'paid').length;

    const columns: ReportColumn[] = [
      { key: 'sno', label: '#', widthChars: 4, excelWidth: 42, align: 'right', numeric: true },
      { key: 'vehicleRegNo', label: 'Vehicle No', widthChars: 14, excelWidth: 105 },
      { key: 'challanNo', label: 'Challan No', widthChars: 22, excelWidth: 150 },
      { key: 'issuedDate', label: 'Issued', widthChars: 11, excelWidth: 80 },
      { key: 'fine', label: 'Fine (INR)', widthChars: 10, excelWidth: 85, align: 'right', numeric: true },
      { key: 'price', label: 'eChallan Price', widthChars: 13, excelWidth: 95, align: 'right', numeric: true },
      { key: 'discount', label: 'Discount', widthChars: 9, excelWidth: 75, align: 'right', numeric: true },
      { key: 'challanType', label: 'Challan Type', widthChars: 19, excelWidth: 125 },
      { key: 'category', label: 'Category', widthChars: 9, excelWidth: 72 },
      { key: 'status', label: 'Status', widthChars: 9, excelWidth: 72 },
      { key: 'offense', label: 'Offense / Location', widthChars: 28, excelWidth: 210 },
    ];

    const rows = sorted.map((c, idx) => ({
      sno: idx + 1,
      vehicleRegNo: c.vehicleRegNo,
      challanNo: c.challanNo,
      issuedDate: c.issuedDate,
      fine: c.amount,
      price: deriveChallanPrice(c),
      discount: c.discountAmount || 0,
      challanType: deriveChallanDisplayType(c),
      category: c.category.toUpperCase(),
      status: c.status.toUpperCase(),
      offense: `${c.offense}${c.location ? ` (${c.location})` : ''}`,
    }));

    return {
      view: 'challans',
      title: 'FleetChallan — Active & Detailed Challans Report',
      subtitle: `${store.registeredProfile.companyName} (${store.registeredProfile.phone})`,
      generatedAt,
      filterSummary,
      kpis: [
        { label: 'Records', value: String(sorted.length) },
        { label: 'Active / Pending', value: String(activeCount) },
        { label: 'Total Fine', value: formatInrPlain(totalFine) },
        { label: 'Net eChallan Price', value: formatInrPlain(totalPrice) },
      ],
      columns,
      rows,
      totalsRow: {
        sno: '',
        vehicleRegNo: 'TOTAL',
        challanNo: `${sorted.length} Challans`,
        issuedDate: '',
        fine: totalFine,
        price: totalPrice,
        discount: totalDiscount,
        challanType: '',
        category: '',
        status: '',
        offense: '',
      },
    };
  }

  if (params.view === 'rto_compliance') {
    const docList: Array<{ key: keyof Vehicle['rto']; label: string }> = [
      { key: 'fitnessValidUpto', label: 'Fitness' },
      { key: 'taxValidUpto', label: 'Road Tax' },
      { key: 'permitValidUpto', label: 'Permit' },
      { key: 'insuranceValidUpto', label: 'Insurance' },
      { key: 'pucValidUpto', label: 'PUC' },
    ];

    let rows: Array<Record<string, string | number>> = [];
    let expiredCount = 0;
    let due30Count = 0;

    for (const v of matchingVehicles) {
      for (const doc of docList) {
        const dt = v.rto[doc.key] || '';
        const diff = daysUntilIso(dt);
        if (expiryWindow === 'expired' && (diff === null || diff >= 0)) continue;
        if (expiryWindow === '30d' && (diff === null || diff > 30)) continue;
        if (expiryWindow === '60d' && (diff === null || diff > 60)) continue;
        if (!inDateRange(dt, fromDate, toDate)) continue;

        const health =
          diff === null
            ? 'MISSING'
            : diff < 0
              ? 'EXPIRED'
              : diff <= 7
                ? 'CRITICAL'
                : diff <= 30
                  ? 'DUE 30D'
                  : 'VALID';
        if (diff !== null && diff < 0) expiredCount += 1;
        if (diff !== null && diff >= 0 && diff <= 30) due30Count += 1;

        rows.push({
          vehicleRegNo: v.regNo,
          rtoName: v.rtoName || v.rtoCode,
          document: doc.label,
          validUpto: dt || 'Not Recorded',
          daysLeft: diff === null ? 'N/A' : diff,
          status: health,
          chassisLast5: v.chassisNo ? v.chassisNo.slice(-5) : '—',
        });
      }

      // Include AIS-140 VLTD status row
      const vltdStatus = v.vltd?.status || 'not_available';
      const vltdDt = v.vltd?.validUpto || '';
      const vltdDiff = vltdDt ? daysUntilIso(vltdDt) : null;
      const includeVltd =
        expiryWindow === 'all' ||
        (expiryWindow === 'expired' &&
          (vltdStatus === 'expired' || vltdStatus === 'inactive' || vltdStatus === 'not_fitted')) ||
        (expiryWindow === '30d' && vltdDiff !== null && vltdDiff <= 30) ||
        (expiryWindow === '60d' && vltdDiff !== null && vltdDiff <= 60);

      if (includeVltd && inDateRange(vltdDt, fromDate, toDate)) {
        const vltdHealth =
          vltdStatus === 'active'
            ? vltdDiff !== null && vltdDiff < 0
              ? 'EXPIRED'
              : vltdDiff !== null && vltdDiff <= 30
                ? 'DUE 30D'
                : 'ACTIVE'
            : vltdStatus === 'expired'
              ? 'EXPIRED'
              : vltdStatus === 'inactive'
                ? 'INACTIVE'
                : vltdStatus === 'not_fitted'
                  ? 'NOT FITTED'
                  : 'NOT AVAILABLE';
        if (vltdHealth === 'EXPIRED' || vltdHealth === 'NOT FITTED') expiredCount += 1;
        if (vltdHealth === 'DUE 30D') due30Count += 1;
        rows.push({
          vehicleRegNo: v.regNo,
          rtoName: v.rtoName || v.rtoCode,
          document: 'VLTD (AIS-140)',
          validUpto: vltdDt || (v.vltd?.deviceImei ? `IMEI ${v.vltd.deviceImei}` : 'Not Available'),
          daysLeft: vltdDiff === null ? 'N/A' : vltdDiff,
          status: vltdHealth,
          chassisLast5: v.chassisNo ? v.chassisNo.slice(-5) : '—',
        });
      }
    }

    rows = rows.sort((a, b) => {
      if (sortBy === 'vehicle') {
        return String(a.vehicleRegNo).localeCompare(String(b.vehicleRegNo)) * dirMul;
      }
      if (sortBy === 'status') {
        return String(a.status).localeCompare(String(b.status)) * dirMul;
      }
      const da = typeof a.daysLeft === 'number' ? a.daysLeft : 99999;
      const db = typeof b.daysLeft === 'number' ? b.daysLeft : 99999;
      return (da - db) * (sortDir === 'desc' ? -1 : 1);
    });

    const columns: ReportColumn[] = [
      { key: 'vehicleRegNo', label: 'Vehicle No', widthChars: 15, excelWidth: 110 },
      { key: 'rtoName', label: 'RTO Office', widthChars: 24, excelWidth: 165 },
      { key: 'document', label: 'Document', widthChars: 14, excelWidth: 95 },
      { key: 'validUpto', label: 'Valid Upto', widthChars: 13, excelWidth: 90 },
      { key: 'daysLeft', label: 'Days Left', widthChars: 10, excelWidth: 75, align: 'right', numeric: true },
      { key: 'status', label: 'Compliance Status', widthChars: 16, excelWidth: 110 },
      { key: 'chassisLast5', label: 'Chassis Last 5', widthChars: 14, excelWidth: 95 },
    ];

    return {
      view: 'rto_compliance',
      title: 'FleetChallan — RTO Document Compliance & Expiry Report',
      subtitle: `${store.registeredProfile.companyName} (${store.registeredProfile.phone})`,
      generatedAt,
      filterSummary,
      kpis: [
        { label: 'Vehicles', value: String(matchingVehicles.length) },
        { label: 'Documents Listed', value: String(rows.length) },
        { label: 'Expired', value: String(expiredCount) },
        { label: 'Due <= 30 Days', value: String(due30Count) },
      ],
      columns,
      rows,
    };
  }

  if (params.view === 'payments') {
    const filteredPay = store.payments.filter((p) => {
      if (regFilter && regFilter !== 'ALL' && !p.vehicleRegNos.some((r) => r.toUpperCase() === regFilter)) {
        return false;
      }
      if (!inDateRange(p.paidAt, fromDate, toDate)) return false;
      return true;
    });

    const sorted = [...filteredPay].sort((a, b) => {
      if (sortBy === 'amount') return (a.totalAmount - b.totalAmount) * dirMul;
      return a.paidAt.localeCompare(b.paidAt) * dirMul;
    });

    const totalPaid = sorted.reduce((s, p) => s + p.totalAmount, 0);
    const totalSettledChallans = sorted.reduce((s, p) => s + p.challanNumbers.length, 0);

    const columns: ReportColumn[] = [
      { key: 'receiptNo', label: 'Receipt No', widthChars: 18, excelWidth: 120 },
      { key: 'paidDate', label: 'Paid Date', widthChars: 12, excelWidth: 85 },
      { key: 'vehicles', label: 'Vehicle(s)', widthChars: 18, excelWidth: 130 },
      { key: 'challans', label: 'Challans Settled', widthChars: 24, excelWidth: 175 },
      { key: 'mode', label: 'Payment Mode', widthChars: 22, excelWidth: 145 },
      { key: 'referenceNo', label: 'UTR / GRN Ref', widthChars: 18, excelWidth: 125 },
      { key: 'amount', label: 'Paid (INR)', widthChars: 12, excelWidth: 90, align: 'right', numeric: true },
    ];

    const rows = sorted.map((p) => ({
      receiptNo: p.receiptNo,
      paidDate: p.paidAt.slice(0, 10),
      vehicles: p.vehicleRegNos.join(', '),
      challans: p.challanNumbers.join(', '),
      mode: p.mode,
      referenceNo: p.referenceNo,
      amount: p.totalAmount,
    }));

    return {
      view: 'payments',
      title: 'FleetChallan — Payment & Settlement Ledger Report',
      subtitle: `${store.registeredProfile.companyName} (${store.registeredProfile.phone})`,
      generatedAt,
      filterSummary,
      kpis: [
        { label: 'Receipts', value: String(sorted.length) },
        { label: 'Challans Settled', value: String(totalSettledChallans) },
        { label: 'Total Paid', value: formatInrPlain(totalPaid) },
      ],
      columns,
      rows,
      totalsRow: {
        receiptNo: 'TOTAL',
        paidDate: '',
        vehicles: '',
        challans: `${totalSettledChallans} Challans`,
        mode: '',
        referenceNo: '',
        amount: totalPaid,
      },
    };
  }

  // 'vehicle_liability' or 'executive_summary'
  const challansByVeh = new Map<string, ChallanRecord[]>();
  for (const c of matchingChallans) {
    const key = c.vehicleRegNo.toUpperCase();
    const list = challansByVeh.get(key) || [];
    list.push(c);
    challansByVeh.set(key, list);
  }

  let rows = matchingVehicles.map((v) => {
    const list = challansByVeh.get(v.regNo.toUpperCase()) || [];
    const unpaid = list.filter((c) => c.status === 'unpaid' || c.status === 'disputed');
    const court = list.filter((c) => c.status === 'court');
    const paid = list.filter((c) => c.status === 'paid');
    const pendingFine = [...unpaid, ...court].reduce((s, c) => s + c.amount, 0);
    const pendingPrice = [...unpaid, ...court].reduce((s, c) => s + deriveChallanPrice(c), 0);
    const paidTotal = paid.reduce((s, c) => s + c.amount, 0);

    const docDates = [
      v.rto.fitnessValidUpto,
      v.rto.taxValidUpto,
      v.rto.permitValidUpto,
      v.rto.insuranceValidUpto,
      v.rto.pucValidUpto,
    ];
    let rtoAlerts = 0;
    for (const dt of docDates) {
      const d = daysUntilIso(dt);
      if (d !== null && d <= 30) rtoAlerts += 1;
    }

    return {
      sno: v.sno,
      vehicleRegNo: v.regNo,
      state: v.stateCode,
      rtoName: v.rtoName,
      totalChallans: list.length,
      unpaidCount: unpaid.length,
      courtCount: court.length,
      paidCount: paid.length,
      pendingFine,
      pendingPrice,
      paidTotal,
      rtoAlerts,
    };
  });

  if (statusFilter === 'pending') {
    rows = rows.filter((r) => r.unpaidCount + r.courtCount > 0);
  } else if (statusFilter === 'court') {
    rows = rows.filter((r) => r.courtCount > 0);
  }

  rows.sort((a, b) => {
    if (sortBy === 'vehicle') return a.vehicleRegNo.localeCompare(b.vehicleRegNo) * dirMul;
    if (sortBy === 'amount') return (a.pendingPrice - b.pendingPrice) * dirMul;
    return (a.sno - b.sno) * (sortDir === 'desc' ? -1 : 1);
  });

  const sumChallans = rows.reduce((s, r) => s + r.totalChallans, 0);
  const sumUnpaid = rows.reduce((s, r) => s + r.unpaidCount, 0);
  const sumCourt = rows.reduce((s, r) => s + r.courtCount, 0);
  const sumPaid = rows.reduce((s, r) => s + r.paidCount, 0);
  const sumPendingFine = rows.reduce((s, r) => s + r.pendingFine, 0);
  const sumPendingPrice = rows.reduce((s, r) => s + r.pendingPrice, 0);
  const sumPaidTotal = rows.reduce((s, r) => s + r.paidTotal, 0);
  const sumRtoAlerts = rows.reduce((s, r) => s + r.rtoAlerts, 0);

  const isLiability = params.view === 'vehicle_liability';
  const columns: ReportColumn[] = [
    { key: 'sno', label: '#', widthChars: 4, excelWidth: 40, align: 'right', numeric: true },
    { key: 'vehicleRegNo', label: 'Vehicle No', widthChars: 14, excelWidth: 110 },
    { key: 'state', label: 'State', widthChars: 6, excelWidth: 50 },
    { key: 'rtoName', label: 'RTO Office', widthChars: 20, excelWidth: 145 },
    { key: 'totalChallans', label: 'Total', widthChars: 6, excelWidth: 55, align: 'right', numeric: true },
    { key: 'unpaidCount', label: 'Unpaid', widthChars: 7, excelWidth: 60, align: 'right', numeric: true },
    { key: 'courtCount', label: 'Court', widthChars: 6, excelWidth: 55, align: 'right', numeric: true },
    { key: 'paidCount', label: 'Paid', widthChars: 6, excelWidth: 55, align: 'right', numeric: true },
    { key: 'pendingFine', label: 'Pending Fine', widthChars: 12, excelWidth: 92, align: 'right', numeric: true },
    { key: 'pendingPrice', label: 'eChallan Due', widthChars: 12, excelWidth: 92, align: 'right', numeric: true },
    { key: 'paidTotal', label: 'Paid Total', widthChars: 11, excelWidth: 88, align: 'right', numeric: true },
    { key: 'rtoAlerts', label: 'RTO Alerts', widthChars: 10, excelWidth: 72, align: 'right', numeric: true },
  ];

  return {
    view: params.view,
    title: isLiability
      ? 'FleetChallan — Vehicle-Wise Challan Liability Matrix'
      : 'FleetChallan — Fleet Executive Summary Report',
    subtitle: `${store.registeredProfile.companyName} (${store.registeredProfile.phone})`,
    generatedAt,
    filterSummary,
    kpis: [
      { label: 'Vehicles', value: String(rows.length) },
      { label: 'Active Challans', value: String(sumUnpaid + sumCourt) },
      { label: 'Pending Fine', value: formatInrPlain(sumPendingFine) },
      { label: 'RTO Alerts <=30d', value: String(sumRtoAlerts) },
    ],
    columns,
    rows,
    totalsRow: {
      sno: '',
      vehicleRegNo: 'FLEET TOTAL',
      state: '',
      rtoName: `${rows.length} Vehicles`,
      totalChallans: sumChallans,
      unpaidCount: sumUnpaid,
      courtCount: sumCourt,
      paidCount: sumPaid,
      pendingFine: sumPendingFine,
      pendingPrice: sumPendingPrice,
      paidTotal: sumPaidTotal,
      rtoAlerts: sumRtoAlerts,
    },
  };
}

// ---------- Multi-Page Landscape PDF 1.4 Renderer (Zero External Dependencies) ----------

function pdfSafeText(raw: unknown, maxLen = 40): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/₹/g, 'INR ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const clipped = cleaned.length > maxLen ? `${cleaned.slice(0, Math.max(1, maxLen - 2))}..` : cleaned;
  return clipped.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function renderReportPdf(dataset: BuiltReportDataset): Buffer {
  // Landscape A4: 842 x 595 pt
  const PAGE_W = 842;
  const PAGE_H = 595;
  const MARGIN_X = 32;
  const TABLE_W = PAGE_W - MARGIN_X * 2; // 778 pt
  const ROWS_PER_PAGE = 26;

  const totalWeight = dataset.columns.reduce((s, c) => s + c.widthChars, 0) || 1;
  const colPositions: Array<{ col: ReportColumn; x: number; w: number }> = [];
  let cursorX = MARGIN_X;
  for (const col of dataset.columns) {
    const w = (col.widthChars / totalWeight) * TABLE_W;
    colPositions.push({ col, x: cursorX, w });
    cursorX += w;
  }

  const allRows: Array<{ row: Record<string, string | number>; isTotal?: boolean }> =
    dataset.rows.map((r) => ({ row: r }));
  if (dataset.totalsRow) {
    allRows.push({ row: dataset.totalsRow, isTotal: true });
  }
  if (allRows.length === 0) {
    allRows.push({
      row: { [dataset.columns[0].key]: 'No records matched the selected report parameters.' },
    });
  }

  const totalPages = Math.max(1, Math.ceil(allRows.length / ROWS_PER_PAGE));
  const pageStreams: string[] = [];

  for (let p = 0; p < totalPages; p++) {
    const slice = allRows.slice(p * ROWS_PER_PAGE, (p + 1) * ROWS_PER_PAGE);
    const ops: string[] = [];

    // Header Navy Band
    ops.push('0.118 0.227 0.541 rg');
    ops.push(`${MARGIN_X} ${PAGE_H - 72} ${TABLE_W} 46 re f`);
    ops.push('1 1 1 rg');
    ops.push('BT');
    ops.push('/F2 13 Tf');
    ops.push(`${MARGIN_X + 12} ${PAGE_H - 46} Td`);
    ops.push(`(${pdfSafeText(dataset.title, 95)}) Tj`);
    ops.push('/F1 8.5 Tf');
    ops.push(`0 -15 Td`);
    ops.push(
      `(${pdfSafeText(`${dataset.subtitle}   |   Generated: ${dataset.generatedAt.slice(0, 19).replace('T', ' ')} UTC`, 130)}) Tj`,
    );
    ops.push('ET');

    // Filter + KPI strip
    ops.push('0.15 0.2 0.28 rg');
    ops.push('BT');
    ops.push('/F1 8 Tf');
    ops.push(`${MARGIN_X} ${PAGE_H - 86} Td`);
    ops.push(`(${pdfSafeText(`Parameters: ${dataset.filterSummary}`, 145)}) Tj`);
    const kpiLine = dataset.kpis.map((k) => `${k.label}: ${k.value}`).join('   |   ');
    ops.push('/F2 8.5 Tf');
    ops.push('0 -13 Td');
    ops.push(`(${pdfSafeText(kpiLine, 145)}) Tj`);
    ops.push('ET');

    // Table Header Row
    let y = PAGE_H - 118;
    ops.push('0.93 0.95 0.98 rg');
    ops.push(`${MARGIN_X} ${y - 4} ${TABLE_W} 18 re f`);
    ops.push('0.12 0.16 0.24 rg');
    for (const cp of colPositions) {
      const maxChars = Math.max(4, Math.floor(cp.w / 4.7));
      ops.push('BT');
      ops.push('/F2 7.5 Tf');
      ops.push(`${(cp.x + 3).toFixed(1)} ${(y + 2).toFixed(1)} Td`);
      ops.push(`(${pdfSafeText(cp.col.label, maxChars)}) Tj`);
      ops.push('ET');
    }

    // Divider line
    ops.push('0.75 0.8 0.86 RG 0.6 w');
    ops.push(`${MARGIN_X} ${y - 4} m ${MARGIN_X + TABLE_W} ${y - 4} l S`);
    y -= 18;

    // Table Rows
    for (let rIdx = 0; rIdx < slice.length; rIdx++) {
      const entry = slice[rIdx];
      if (entry.isTotal) {
        ops.push('0.91 0.94 0.99 rg');
        ops.push(`${MARGIN_X} ${y - 4} ${TABLE_W} 16 re f`);
      } else if (rIdx % 2 === 1) {
        ops.push('0.98 0.985 0.995 rg');
        ops.push(`${MARGIN_X} ${y - 4} ${TABLE_W} 15.5 re f`);
      }

      ops.push(entry.isTotal ? '0.07 0.14 0.36 rg' : '0.1 0.14 0.2 rg');
      for (const cp of colPositions) {
        const val = entry.row[cp.col.key];
        const formatted =
          typeof val === 'number' && cp.col.numeric
            ? val.toLocaleString('en-IN')
            : String(val ?? '');
        const maxChars = Math.max(4, Math.floor(cp.w / 4.5));
        ops.push('BT');
        ops.push(entry.isTotal ? '/F2 7.5 Tf' : '/F1 7.2 Tf');
        ops.push(`${(cp.x + 3).toFixed(1)} ${(y + 1).toFixed(1)} Td`);
        ops.push(`(${pdfSafeText(formatted, maxChars)}) Tj`);
        ops.push('ET');
      }
      y -= 15.8;
    }

    // Footer
    ops.push('0.45 0.5 0.58 rg');
    ops.push('BT');
    ops.push('/F1 7.5 Tf');
    ops.push(`${MARGIN_X} 20 Td`);
    ops.push(
      `(${pdfSafeText(`FleetChallan Official Report · ${dataset.subtitle} · Page ${p + 1} of ${totalPages}`, 130)}) Tj`,
    );
    ops.push('ET');

    pageStreams.push(ops.join('\n'));
  }

  // Assemble multi-page PDF 1.4 objects
  // Obj 1: Catalog, Obj 2: Pages, Obj 3: F1 Helvetica, Obj 4: F2 Helvetica-Bold
  // For each page i: Obj (5 + i*2) = Page, Obj (6 + i*2) = Content stream
  const pageObjIds = pageStreams.map((_, i) => 5 + i * 2);
  const objs: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`,
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
  ];

  for (let i = 0; i < pageStreams.length; i++) {
    const pageId = 5 + i * 2;
    const contentId = 6 + i * 2;
    const stream = pageStreams[i];
    objs.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    objs.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  const chunks: string[] = ['%PDF-1.4\n'];
  const offsets: number[] = [0];
  let pos = Buffer.byteLength(chunks[0], 'latin1');

  for (const obj of objs) {
    offsets.push(pos);
    chunks.push(obj);
    pos += Buffer.byteLength(obj, 'latin1');
  }

  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let k = 1; k < offsets.length; k++) {
    xref += `${String(offsets[k]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  chunks.push(xref);

  return Buffer.from(chunks.join(''), 'latin1');
}

// ---------- Native Excel SpreadsheetML (.xls) Renderer (Excel 2007–365 & LibreOffice) ----------

function xmlEscape(raw: unknown): string {
  let s = String(raw ?? '');
  // Guard against Excel CSV/Formula injection on text cells
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderReportExcel(dataset: BuiltReportDataset): Buffer {
  const sheetName = dataset.view.replace(/_/g, ' ').slice(0, 28);
  const colDefs = dataset.columns
    .map((c) => `   <Column ss:AutoFitWidth="0" ss:Width="${c.excelWidth}"/>`)
    .join('\n');

  const headerCells = dataset.columns
    .map(
      (c) =>
        `    <Cell ss:StyleID="sHeader"><Data ss:Type="String">${xmlEscape(c.label)}</Data></Cell>`,
    )
    .join('\n');

  const dataRowsXml = dataset.rows
    .map((row) => {
      const cells = dataset.columns
        .map((c) => {
          const val = row[c.key];
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `    <Cell ss:StyleID="sNum"><Data ss:Type="Number">${val}</Data></Cell>`;
          }
          return `    <Cell ss:StyleID="sCell"><Data ss:Type="String">${xmlEscape(val ?? '')}</Data></Cell>`;
        })
        .join('\n');
      return `   <Row>\n${cells}\n   </Row>`;
    })
    .join('\n');

  const totalRowXml = dataset.totalsRow
    ? `   <Row>\n${dataset.columns
        .map((c) => {
          const val = dataset.totalsRow![c.key];
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `    <Cell ss:StyleID="sTotalNum"><Data ss:Type="Number">${val}</Data></Cell>`;
          }
          return `    <Cell ss:StyleID="sTotal"><Data ss:Type="String">${xmlEscape(val ?? '')}</Data></Cell>`;
        })
        .join('\n')}\n   </Row>`
    : '';

  const kpiSummary = dataset.kpis.map((k) => `${k.label}: ${k.value}`).join('   |   ');
  const mergeAcross = Math.max(0, dataset.columns.length - 1);

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Vertical="Center"/>
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#0F172A"/>
  </Style>
  <Style ss:ID="sTitle">
   <Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#1E3A8A" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="sMeta">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#334155"/>
   <Interior ss:Color="#F1F5F9" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="sHeader">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#1E293B" ss:Pattern="Solid"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
   </Borders>
  </Style>
  <Style ss:ID="sCell">
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
   </Borders>
  </Style>
  <Style ss:ID="sNum">
   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
   <NumberFormat ss:Format="#,##0"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
   </Borders>
  </Style>
  <Style ss:ID="sTotal">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#1E3A8A"/>
   <Interior ss:Color="#EFF6FF" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="sTotalNum">
   <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
   <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#1E3A8A"/>
   <Interior ss:Color="#EFF6FF" ss:Pattern="Solid"/>
   <NumberFormat ss:Format="#,##0"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="${xmlEscape(sheetName)}">
  <Table>
${colDefs}
   <Row ss:Height="26">
    <Cell ss:MergeAcross="${mergeAcross}" ss:StyleID="sTitle"><Data ss:Type="String">${xmlEscape(dataset.title)}</Data></Cell>
   </Row>
   <Row ss:Height="19">
    <Cell ss:MergeAcross="${mergeAcross}" ss:StyleID="sMeta"><Data ss:Type="String">${xmlEscape(`${dataset.subtitle} | Generated: ${dataset.generatedAt.slice(0, 19).replace('T', ' ')} UTC`)}</Data></Cell>
   </Row>
   <Row ss:Height="19">
    <Cell ss:MergeAcross="${mergeAcross}" ss:StyleID="sMeta"><Data ss:Type="String">${xmlEscape(`Filters: ${dataset.filterSummary} | ${kpiSummary}`)}</Data></Cell>
   </Row>
   <Row ss:Height="22">
${headerCells}
   </Row>
${dataRowsXml}
${totalRowXml}
  </Table>
 </Worksheet>
</Workbook>
`;

  return Buffer.from(xml, 'utf8');
}

export function renderReportCsv(dataset: BuiltReportDataset): Buffer {
  const esc = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const lines: string[] = [
    dataset.columns.map((c) => esc(c.label)).join(','),
    ...dataset.rows.map((r) => dataset.columns.map((c) => esc(r[c.key])).join(',')),
  ];
  if (dataset.totalsRow) {
    lines.push(dataset.columns.map((c) => esc(dataset.totalsRow![c.key])).join(','));
  }
  return Buffer.from(`\uFEFF${lines.join('\r\n')}`, 'utf8');
}
