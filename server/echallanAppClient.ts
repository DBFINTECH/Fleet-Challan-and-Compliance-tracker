import type {
  ChallanStatus,
  NationalPermitInfo,
  PortalId,
  RtoComplianceDates,
  VltdStatusInfo,
  VltdStatusState,
} from '../src/types/fleet.ts';

export const DEFAULT_ECHALLAN_BASE_URL = 'https://api.echallan.app';
export const ECHALLAN_APP_TIMEOUT_MS = 25_000;
export const RC_NO_PATTERN = /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}$/;

export class EchallanAppError extends Error {
  public readonly code: string;
  public readonly httpStatus: number;
  public readonly isAdminAlert: boolean;
  public readonly rawBody?: unknown;

  constructor(opts: {
    code: string;
    message: string;
    httpStatus: number;
    rawBody?: unknown;
  }) {
    super(opts.message);
    this.name = 'EchallanAppError';
    this.code = opts.code;
    this.httpStatus = opts.httpStatus;
    this.rawBody = opts.rawBody;
    this.isAdminAlert =
      opts.httpStatus === 401 ||
      opts.httpStatus === 402 ||
      opts.httpStatus === 403 ||
      opts.code === 'INSUFFICIENT_BALANCE' ||
      opts.code === 'INVALID_API_KEY';
  }
}

export interface EchallanAppClientOptions {
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export interface NormalizedEchallanAppItem {
  challanNo: string;
  issuedDate: string;
  dueDate: string;
  amount: number;
  echallanPrice?: number;
  discountAmount?: number;
  discountPercent?: number;
  challanType?: 'Court Payable' | 'Court After Virtual' | 'Regular e-Challan' | 'Virtual Court' | 'Disputed' | 'Paid';
  receiptReported?: boolean;
  paymentRef?: string;
  paidAt?: string;
  rawStatus: string;
  status: ChallanStatus;
  portalId: PortalId;
  category: 'traffic' | 'rto' | 'overload' | 'court';
  offense: string;
  section: string;
  location: string;
  state: string;
}

export interface NormalizedVahanVehicleInfo {
  rcNo: string;
  chassisNo?: string;
  engineNo?: string;
  regDate?: string;
  make?: string;
  rtoName?: string;
  ownerName?: string;
  rtoPatch: Partial<RtoComplianceDates>;
  permitMeta?: NationalPermitInfo;
  permitFieldPresentInPayload?: boolean;
  vltd?: VltdStatusInfo;
  raw: Record<string, unknown>;
}

function sanitizeSecret(raw?: string): string {
  let val = (raw ?? '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function isPlaceholderValue(val: string): boolean {
  return (
    /^MY_[A-Z0-9_]+$/i.test(val) ||
    /^YOUR_[A-Z0-9_]+$/i.test(val) ||
    /^<[^>]+>$/.test(val)
  );
}

function sanitizeApiKey(raw?: string): string {
  let val = sanitizeSecret(raw);
  // Strip accidental "ECHALLAN_API_KEY=..." or "X-API-Key: ..." paste prefixes
  val = val.replace(/^ECHALLAN_API_KEY\s*=\s*/i, '');
  val = val.replace(/^X-API-Key\s*:\s*/i, '');
  val = sanitizeSecret(val);
  if (!val || isPlaceholderValue(val)) return '';
  return val;
}

function normalizeBaseUrlCandidate(raw?: string): string {
  let val = sanitizeSecret(raw);
  if (!val || isPlaceholderValue(val)) return DEFAULT_ECHALLAN_BASE_URL;

  // Strip accidental "ECHALLAN_BASE_URL=..." paste prefix
  val = val.replace(/^ECHALLAN_BASE_URL\s*=\s*/i, '');
  val = sanitizeSecret(val);
  if (!val || isPlaceholderValue(val)) return DEFAULT_ECHALLAN_BASE_URL;

  // Extract URL from Markdown link syntax like [https://api.echallan.app](https://api.echallan.app)
  const mdLink = val.match(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/i);
  if (mdLink) {
    val = mdLink[1].trim();
  } else {
    // Extract embedded https:// URL if user pasted a snippet
    const embeddedHttps = val.match(/https:\/\/[a-zA-Z0-9.-]+(?::\d+)?(?:\/[^\s"'`)]*)?/i);
    if (embeddedHttps) {
      val = embeddedHttps[0].trim();
    }
  }

  // Upgrade bare hostname (e.g. "api.echallan.app") or http://api.echallan.app to https://
  if (/^http:\/\/api\.echallan\.app(\/|$)/i.test(val)) {
    val = val.replace(/^http:\/\//i, 'https://');
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(val) && /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(val)) {
    val = `https://${val}`;
  }

  // If user pasted full api.echallan.app endpoint path (e.g. /vahanfin/vehicle?rc_no=...), normalize to origin
  try {
    const parsed = new URL(val);
    if (parsed.hostname.toLowerCase() === 'api.echallan.app') {
      return parsed.origin;
    }
  } catch {
    // let validator below handle invalid URLs
  }

  // Strip trailing slashes and accidental /vahanfin suffix so endpoint paths never double up
  val = val.replace(/\/+$/, '').replace(/\/vahanfin$/i, '');
  return val || DEFAULT_ECHALLAN_BASE_URL;
}

export function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Normalizes an RC registration number by stripping all spaces and special characters
 * and converting to uppercase (e.g. "MP-13 H 7199" -> "MP13H7199").
 */
export function normalizeRcNo(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

export function validateNormalizedRcNo(raw: string): { valid: true; rcNo: string } | { valid: false; error: string } {
  const rcNo = normalizeRcNo(raw);
  if (!rcNo || !RC_NO_PATTERN.test(rcNo)) {
    return {
      valid: false,
      error: 'Enter a valid Indian RC number (e.g. MP13H7199 or HR26BX1334).',
    };
  }
  return { valid: true, rcNo };
}

export function resolveEchallanBaseUrl(explicit?: string): string {
  const candidate = normalizeBaseUrlCandidate(explicit ?? process.env.ECHALLAN_BASE_URL);
  if (!isSafePublicHttpsUrl(candidate)) {
    throw new EchallanAppError({
      code: 'INVALID_BASE_URL',
      message: 'ECHALLAN_BASE_URL must be a valid public HTTPS URL (e.g. https://api.echallan.app).',
      httpStatus: 500,
    });
  }
  return candidate;
}

export function isEchallanAppConfigured(): boolean {
  const key = sanitizeApiKey(process.env.ECHALLAN_API_KEY);
  const candidate = normalizeBaseUrlCandidate(process.env.ECHALLAN_BASE_URL);
  return Boolean(key && isSafePublicHttpsUrl(candidate));
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  sept: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

function parseIsoDate(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  const upper = s.toUpperCase();
  if (upper === 'NA' || upper === 'N/A' || upper === 'NULL' || upper === 'NONE' || upper === 'NOT AVAILABLE') {
    return undefined;
  }
  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // DD-MMM-YYYY or DD MMM YYYY (e.g. "21-Oct-2027", "15-Mar-2027") — exact UTC, zero timezone shift
  const dMonY = s.match(/^(\d{1,2})[\s/-]([A-Za-z]{3,4})[\s/-](\d{4})/);
  if (dMonY) {
    const month = MONTH_MAP[dMonY[2].toLowerCase()];
    if (month) {
      return `${dMonY[3]}-${month}-${dMonY[1].padStart(2, '0')}`;
    }
  }
  // DD-MM-YYYY or DD/MM/YYYY
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return undefined;
}

function parseTaxValidity(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  const upper = s.toUpperCase().replace(/\s+/g, ' ');
  if (
    upper === 'LTT' ||
    upper === 'OTT' ||
    upper === 'LIFETIME' ||
    upper === 'LIFE TIME' ||
    upper === 'ONE TIME' ||
    upper === 'ONETIME' ||
    upper.includes('LIFETIME') ||
    upper.includes('LIFE TIME') ||
    upper.includes('LTT')
  ) {
    return 'LIFETIME';
  }
  return parseIsoDate(s);
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function inferPortalId(challanNo: string, state: string, status: ChallanStatus): PortalId {
  if (status === 'court' || challanNo.startsWith('VC')) return 'virtual_courts';
  const s = state.toUpperCase();
  if (challanNo.startsWith('MH') || s.includes('MAHARASHTRA')) return 'mh_mahatraffic';
  if (challanNo.startsWith('GJ') || s.includes('GUJARAT')) return 'gj_echallan';
  if (challanNo.startsWith('DL') || s.includes('DELHI')) return 'dl_traffic';
  if (challanNo.startsWith('HR') || s.includes('HARYANA')) return 'hr_transport';
  if (challanNo.startsWith('RJ') || s.includes('RAJASTHAN')) return 'rj_transport';
  if (challanNo.startsWith('MP') || s.includes('MADHYA PRADESH')) return 'mp_transport';
  if (challanNo.startsWith('UP') || s.includes('UTTAR PRADESH')) return 'up_transport';
  if (challanNo.startsWith('KA') || s.includes('KARNATAKA')) return 'ka_traffic';
  if (challanNo.startsWith('TS') || challanNo.startsWith('TG') || s.includes('TELANGANA')) return 'ts_echallan';
  return 'parivahan_echallan';
}

function extractChallanArray(payload: Record<string, unknown>): unknown[] {
  const candidates: unknown[] = [];
  const dataObj =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : null;
  const resultObj =
    payload.result && typeof payload.result === 'object' && !Array.isArray(payload.result)
      ? (payload.result as Record<string, unknown>)
      : null;

  const lists = [
    payload.challans,
    payload.challan_details,
    payload.pending_challans,
    payload.results,
    Array.isArray(payload.data) ? payload.data : null,
    dataObj?.challans,
    dataObj?.challan_details,
    dataObj?.pending_challans,
    dataObj?.disposed_challans,
    dataObj?.challan_data,
    dataObj?.results,
    resultObj?.challans,
    resultObj?.challan_details,
  ];

  for (const list of lists) {
    if (Array.isArray(list)) {
      candidates.push(...list);
    }
  }
  return candidates;
}

export function normalizeEchallanAppChallans(
  payload: Record<string, unknown>,
  fallbackState: string,
): NormalizedEchallanAppItem[] {
  const rawList = extractChallanArray(payload);
  const seen = new Set<string>();
  const normalized: NormalizedEchallanAppItem[] = [];
  const todayIso = new Date().toISOString().slice(0, 10);

  for (const rawItem of rawList) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const nestedData =
      item.challan_data && typeof item.challan_data === 'object' && !Array.isArray(item.challan_data)
        ? (item.challan_data as Record<string, unknown>)
        : null;

    const challanNo = String(
      item.challan_no ||
        nestedData?.challan_no ||
        item.challan_number ||
        nestedData?.challan_number ||
        item.challanNo ||
        item.number ||
        item.notice_no ||
        '',
    )
      .trim()
      .toUpperCase()
      .slice(0, 40);

    if (!challanNo || seen.has(challanNo)) continue;
    seen.add(challanNo);

    const providerRaw =
      item.provider_raw_response &&
      typeof item.provider_raw_response === 'object' &&
      !Array.isArray(item.provider_raw_response)
        ? (item.provider_raw_response as Record<string, unknown>)
        : null;
    const providerNested =
      providerRaw?.challan_data &&
      typeof providerRaw.challan_data === 'object' &&
      !Array.isArray(providerRaw.challan_data)
        ? (providerRaw.challan_data as Record<string, unknown>)
        : null;

    const statusCandidates = [
      item.challan_status,
      nestedData?.challan_status,
      providerRaw?.challan_status,
      providerNested?.challan_status,
      item.status,
      item.payment_status,
    ]
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .map((s) => s.trim());

    const paidStatusMatch = statusCandidates.find((s) => {
      const l = s.toLowerCase();
      if (l.includes('unpaid') || l.includes('not paid') || l.includes('pending')) return false;
      return (
        l.includes('paid') ||
        l.includes('disposed') ||
        l.includes('settled') ||
        l.includes('cash') ||
        l.includes('completed') ||
        l.includes('closed') ||
        l.includes('resolved') ||
        l === 'success'
      );
    });

    const rawStatus = paidStatusMatch || statusCandidates[0] || 'Pending';
    const lowerStatus = rawStatus.toLowerCase();

    const rawReceiptCandidate = String(
      item.receipt_no ||
        nestedData?.receipt_no ||
        providerRaw?.receipt_no ||
        providerNested?.receipt_no ||
        item.transaction_id ||
        item.payment_ref ||
        nestedData?.transaction_id ||
        providerNested?.transaction_id ||
        '',
    ).trim();
    const cleanReceiptUpper = rawReceiptCandidate.toUpperCase();
    const paymentRef =
      rawReceiptCandidate.length >= 4 &&
      cleanReceiptUpper !== 'NA' &&
      cleanReceiptUpper !== 'N/A' &&
      cleanReceiptUpper !== 'NULL' &&
      cleanReceiptUpper !== 'NONE' &&
      cleanReceiptUpper !== 'UNDEFINED'
        ? rawReceiptCandidate.slice(0, 60)
        : undefined;

    const receivedAmtRaw =
      item.received_amount ??
      nestedData?.received_amount ??
      providerRaw?.received_amount ??
      providerNested?.received_amount ??
      0;
    const receivedAmt = Number(String(receivedAmtRaw ?? 0).replace(/[^0-9.]/g, ''));
    const hasReceivedPayment = Number.isFinite(receivedAmt) && receivedAmt > 0;

    const sentToVirtualCourt =
      String(item.sent_to_virtual_court || nestedData?.sent_to_virtual_court || '')
        .trim()
        .toLowerCase() === 'yes';
    const sentToRegCourt =
      String(item.sent_to_reg_court || nestedData?.sent_to_reg_court || '')
        .trim()
        .toLowerCase() === 'yes';
    const rawCourtName = item.court_name ?? nestedData?.court_name;
    const hasCourtName =
      typeof rawCourtName === 'string' &&
      rawCourtName.trim().length > 0 &&
      rawCourtName.trim().toUpperCase() !== 'NA';

    const isExplicitlyUnpaid =
      lowerStatus.includes('unpaid') ||
      lowerStatus.includes('not paid') ||
      lowerStatus.includes('pending');

    const status: ChallanStatus =
      Boolean(paidStatusMatch) ||
      (!isExplicitlyUnpaid &&
        (lowerStatus.includes('paid') ||
          lowerStatus.includes('disposed') ||
          lowerStatus.includes('settled') ||
          lowerStatus.includes('cash') ||
          lowerStatus.includes('completed') ||
          lowerStatus.includes('closed') ||
          lowerStatus.includes('resolved') ||
          lowerStatus === 'success')) ||
      Boolean(paymentRef) ||
      hasReceivedPayment
        ? 'paid'
        : lowerStatus.includes('court') ||
            lowerStatus.includes('virtual') ||
            sentToVirtualCourt ||
            sentToRegCourt ||
            hasCourtName ||
            challanNo.startsWith('VC')
          ? 'court'
          : 'unpaid';

    const rawPaidAtCandidate =
      status === 'paid'
        ? item.payment_date ||
          item.disposed_date ||
          item.paid_at ||
          nestedData?.payment_date ||
          providerNested?.payment_date ||
          item.last_update ||
          item.updated_at ||
          item.updatedAt ||
          providerRaw?.updatedAt
        : undefined;
    const parsedPaidAtMs =
      typeof rawPaidAtCandidate === 'string' && rawPaidAtCandidate.trim()
        ? Date.parse(rawPaidAtCandidate.trim())
        : NaN;
    const paidAt = Number.isFinite(parsedPaidAtMs)
      ? new Date(parsedPaidAtMs).toISOString()
      : undefined;

    const issuedDate =
      parseIsoDate(
        item.challan_date ||
          item.challan_date_time ||
          nestedData?.challan_date_time ||
          item.date ||
          item.offence_date ||
          item.created_at,
      ) || todayIso;
    const dueDate = parseIsoDate(item.due_date) || addDaysIso(issuedDate, 30);

    const rawAmount =
      item.fine_imposed ??
      nestedData?.fine_imposed ??
      item.amount_of_fine ??
      item.amount_of_fine_imposed ??
      nestedData?.amount_of_fine_imposed ??
      item.amount ??
      item.challan_amount ??
      item.total_amount ??
      0;
    const parsedAmt = Number(String(rawAmount ?? 0).replace(/[^0-9.]/g, ''));
    const amount = Number.isFinite(parsedAmt) && parsedAmt >= 0 ? Math.round(parsedAmt) : 0;

    let offenseText = '';
    const extractedActs: string[] = [];

    const offenceArray = Array.isArray(item.offence_details)
      ? item.offence_details
      : Array.isArray(nestedData?.offence_details)
        ? (nestedData.offence_details as unknown[])
        : Array.isArray(item.offense_details)
          ? item.offense_details
          : Array.isArray(item.offences)
            ? item.offences
            : null;

    if (offenceArray) {
      offenseText = offenceArray
        .map((o) => {
          if (typeof o === 'string') return o.trim();
          if (o && typeof o === 'object') {
            const obj = o as Record<string, unknown>;
            const act = typeof obj.act === 'string' ? obj.act.trim() : '';
            if (act && act.toUpperCase() !== 'NA') extractedActs.push(act);
            return String(obj.name || obj.offence_name || obj.offense_name || obj.description || '').trim();
          }
          return '';
        })
        .filter(Boolean)
        .join('; ');
    }

    if (!offenseText) {
      offenseText = String(
        item.offence ||
          item.offense ||
          (typeof item.offense_details === 'string' ? item.offense_details : '') ||
          (typeof item.offence_details === 'string' ? item.offence_details : '') ||
          item.offence_name ||
          item.violation ||
          '',
      ).trim();
    }
    if (!offenseText) offenseText = 'Traffic / RTO Violation';
    offenseText = offenseText.slice(0, 220);

    const lowerOffense = offenseText.toLowerCase();
    const department = String(item.department || nestedData?.department || '').trim().toLowerCase();
    const category: 'traffic' | 'rto' | 'overload' | 'court' =
      status === 'court'
        ? 'court'
        : lowerOffense.includes('overload') || lowerOffense.includes('excess') || lowerOffense.includes('weight')
          ? 'overload'
          : department.includes('transport') ||
              department.includes('rto') ||
              lowerOffense.includes('fitness') ||
              lowerOffense.includes('permit') ||
              lowerOffense.includes('tax')
            ? 'rto'
            : 'traffic';

    const state = String(item.state_code || nestedData?.state_code || item.state || item.state_cd || fallbackState)
      .trim()
      .slice(0, 40);
    const location = String(
      item.challan_place ||
        nestedData?.challan_place ||
        item.place ||
        item.location ||
        item.area ||
        item.rto_distric_name ||
        nestedData?.rto_distric_name ||
        item.rto ||
        state,
    )
      .trim()
      .slice(0, 140);
    const sectionRaw =
      extractedActs.length > 0
        ? `MV Act Sec ${Array.from(new Set(extractedActs)).join(', ')}`
        : String(item.act || item.section || item.mva_section || 'MV Act').trim();
    const section = sectionRaw.slice(0, 60);

    const rawPrice =
      item.echallan_price ??
      item.payable_amount ??
      item.settlement_amount ??
      item.final_amount ??
      item.discounted_amount;
    const parsedPrice =
      rawPrice !== undefined && rawPrice !== null && String(rawPrice).trim() !== ''
        ? Number(String(rawPrice).replace(/[^0-9.]/g, ''))
        : NaN;
    const echallanPrice =
      Number.isFinite(parsedPrice) && parsedPrice > 0 ? Math.round(parsedPrice) : undefined;

    const rawDiscount = item.discount ?? item.discount_amount;
    const parsedDisc =
      rawDiscount !== undefined && rawDiscount !== null && String(rawDiscount).trim() !== ''
        ? Number(String(rawDiscount).replace(/[^0-9.]/g, ''))
        : NaN;
    const discountAmount =
      Number.isFinite(parsedDisc) && parsedDisc >= 0
        ? Math.round(parsedDisc)
        : echallanPrice !== undefined && amount > 0 && echallanPrice < amount
          ? amount - echallanPrice
          : undefined;
    const discountPercent =
      discountAmount !== undefined && amount > 0
        ? Number(((discountAmount / amount) * 100).toFixed(2))
        : undefined;

    const receiptReported =
      Boolean(item.receipt_reported) ||
      lowerStatus.includes('receipt') ||
      (amount === 0 && status !== 'paid');

    const rawTypeStr = String(item.challan_type || item.court_status || '').toLowerCase();
    const challanType: NormalizedEchallanAppItem['challanType'] =
      status === 'paid'
        ? 'Paid'
        : rawTypeStr.includes('after virtual') || (sentToVirtualCourt && sentToRegCourt)
          ? 'Court After Virtual'
          : rawTypeStr.includes('court payable') || sentToRegCourt || hasCourtName
            ? 'Court Payable'
            : status === 'court' || sentToVirtualCourt
              ? 'Court After Virtual'
              : 'Regular e-Challan';

    normalized.push({
      challanNo,
      issuedDate,
      dueDate,
      amount,
      echallanPrice,
      discountAmount,
      discountPercent,
      challanType,
      receiptReported: receiptReported || undefined,
      paymentRef,
      paidAt,
      rawStatus,
      status,
      portalId: inferPortalId(challanNo, state, status),
      category,
      offense: offenseText,
      section,
      location,
      state,
    });
  }

  return normalized;
}

function cleanVltdText(raw: unknown, maxLen = 80): string | undefined {
  if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
  const s = String(raw).trim();
  if (!s) return undefined;
  const upper = s.toUpperCase();
  if (
    upper === 'NA' ||
    upper === 'N/A' ||
    upper === 'NULL' ||
    upper === 'NONE' ||
    upper === 'UNDEFINED' ||
    upper === '-' ||
    upper === 'NOT AVAILABLE'
  ) {
    return undefined;
  }
  return s.slice(0, maxLen);
}

function classifyVltdStatus(
  rawStatusVal: unknown,
  validUpto?: string,
  hasDeviceIdentity = false,
): { status: VltdStatusState; rawStatus?: string } | null {
  const todayIso = new Date().toISOString().slice(0, 10);
  const isDateExpired = Boolean(validUpto && /^\d{4}-\d{2}-\d{2}$/.test(validUpto) && validUpto < todayIso);

  if (typeof rawStatusVal === 'boolean') {
    if (!rawStatusVal) return { status: 'not_fitted', rawStatus: 'Not Fitted' };
    return {
      status: isDateExpired ? 'expired' : 'active',
      rawStatus: isDateExpired ? 'Expired' : 'Active',
    };
  }

  const text = cleanVltdText(rawStatusVal, 60);
  if (text) {
    const lower = text.toLowerCase();
    if (
      lower.includes('not fitted') ||
      lower.includes('not installed') ||
      lower.includes('unfitted') ||
      lower.includes('not mapped') ||
      lower === 'no' ||
      lower === 'false' ||
      lower === 'absent' ||
      lower === '0'
    ) {
      return { status: 'not_fitted', rawStatus: text };
    }
    if (lower.includes('expir') || lower.includes('lapsed') || lower.includes('overdue')) {
      return { status: 'expired', rawStatus: text };
    }
    if (
      lower.includes('inactive') ||
      lower.includes('deactiv') ||
      lower.includes('offline') ||
      lower.includes('suspend') ||
      lower.includes('disconnect') ||
      lower.includes('blocked') ||
      lower.includes('fault')
    ) {
      return { status: 'inactive', rawStatus: text };
    }
    if (
      lower.includes('active') ||
      lower.includes('fitted') ||
      lower.includes('installed') ||
      lower.includes('mapped') ||
      lower.includes('online') ||
      lower.includes('working') ||
      lower.includes('valid') ||
      lower.includes('compliant') ||
      lower === 'yes' ||
      lower === 'true' ||
      lower === '1'
    ) {
      return { status: isDateExpired ? 'expired' : 'active', rawStatus: text };
    }
  }

  if (validUpto) {
    return {
      status: isDateExpired ? 'expired' : 'active',
      rawStatus: isDateExpired ? 'Expired' : 'Active',
    };
  }

  if (hasDeviceIdentity) {
    return { status: 'active', rawStatus: 'Fitted' };
  }

  return null;
}

export function extractVltdFromPayload(
  payload: Record<string, unknown>,
  source = 'vahan_rc',
): VltdStatusInfo | undefined {
  const dataObj =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : payload.result && typeof payload.result === 'object' && !Array.isArray(payload.result)
        ? (payload.result as Record<string, unknown>)
        : payload;

  const nestedVltd = [
    dataObj.vltd,
    dataObj.vltd_details,
    dataObj.vlt_details,
    dataObj.vlt,
    dataObj.gps_details,
    dataObj.ais140,
    payload.vltd,
    payload.vltd_details,
  ].find((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)));

  const merged: Record<string, unknown> = {
    ...(nestedVltd || {}),
    ...dataObj,
  };

  const rawStatusVal =
    nestedVltd?.status ??
    nestedVltd?.vltd_status ??
    nestedVltd?.device_status ??
    merged.rc_vltd_status ??
    merged.vltd_status ??
    merged.vlt_status ??
    merged.ais140_status ??
    merged.vltdStatus ??
    merged.tracking_status ??
    merged.gps_status ??
    merged.is_vltd_fitted ??
    merged.vltd_fitted ??
    merged.vlt_fitted ??
    merged.rc_vlt_status;

  const validUpto = parseIsoDate(
    nestedVltd?.valid_upto ??
      nestedVltd?.validUpto ??
      nestedVltd?.expiry_date ??
      nestedVltd?.validity ??
      merged.rc_vltd_upto ??
      merged.rc_vltd_valid_upto ??
      merged.vltd_valid_upto ??
      merged.vltd_upto ??
      merged.vlt_valid_upto ??
      merged.vltd_expiry ??
      merged.vltd_expiry_date ??
      merged.vltd_validity ??
      merged.vltd_end_date ??
      merged.ais140_valid_upto,
  );

  const deviceImei = cleanVltdText(
    nestedVltd?.imei ??
      nestedVltd?.imei_no ??
      nestedVltd?.device_imei ??
      merged.rc_vltd_imei ??
      merged.vltd_imei ??
      merged.vlt_imei ??
      merged.device_imei ??
      merged.imei_no ??
      merged.imei,
    32,
  );

  const manufacturer = cleanVltdText(
    nestedVltd?.manufacturer ??
      nestedVltd?.maker ??
      nestedVltd?.vendor ??
      nestedVltd?.maker_name ??
      merged.rc_vltd_maker ??
      merged.vltd_maker ??
      merged.vltd_manufacturer ??
      merged.vltd_vendor ??
      merged.vlt_maker_name ??
      merged.device_maker,
    80,
  );

  const deviceId = cleanVltdText(
    nestedVltd?.device_id ??
      nestedVltd?.uid ??
      nestedVltd?.fitment_cert_no ??
      nestedVltd?.cert_no ??
      merged.rc_vltd_uid ??
      merged.vltd_device_id ??
      merged.vltd_uid ??
      merged.fitment_cert_no ??
      merged.vltd_cert_no,
    60,
  );

  const activatedOn = parseIsoDate(
    nestedVltd?.activated_on ??
      nestedVltd?.fitment_date ??
      nestedVltd?.start_date ??
      merged.rc_vltd_fitment_dt ??
      merged.vltd_fitment_date ??
      merged.vltd_activated_on ??
      merged.vltd_start_date,
  );

  const lastPingAt = cleanVltdText(
    nestedVltd?.last_ping_at ??
      nestedVltd?.last_packet_time ??
      merged.vltd_last_ping ??
      merged.last_ping_at ??
      merged.last_gps_ping,
    40,
  );

  const hasDeviceIdentity = Boolean(deviceImei || manufacturer || deviceId);
  const classified = classifyVltdStatus(rawStatusVal, validUpto, hasDeviceIdentity);
  if (!classified) {
    return undefined;
  }

  return {
    status: classified.status,
    validUpto,
    deviceImei,
    manufacturer,
    deviceId,
    activatedOn,
    lastPingAt,
    source,
    checkedAt: new Date().toISOString(),
    rawStatus: classified.rawStatus,
  };
}

const PERMIT_PAYLOAD_KEYS = [
  'rc_np_upto',
  'rc_np_no',
  'rc_np_issued_by',
  'rc_np_auth_upto',
  'rc_permit_valid_upto',
  'rc_permit_upto',
  'rc_permit_no',
  'rc_permit_type',
  'rc_permit_valid_from',
  'rc_permit_issue_dt',
  'rcNpUpto',
  'rcNpNo',
  'rcNpIssuedBy',
  'rcNpAuthUpto',
  'rcPermitValidUpto',
  'rcPermitUpto',
  'rcPermitNo',
  'rcPermitType',
  'national_permit_upto',
  'national_permit_valid_upto',
  'national_permit_number',
  'national_permit_no',
  'national_permit_issued_by',
  'national_permit_type',
  'national_permit_validity',
  'national_permit_expiry',
  'national_permit_auth_upto',
  'nationalPermitUpto',
  'nationalPermitValidUpto',
  'np_upto',
  'np_valid_upto',
  'np_no',
  'np_number',
  'np_issued_by',
  'np_validity',
  'np_expiry',
  'np_auth_upto',
  'permit_valid_upto',
  'permit_upto',
  'permit_valid_until',
  'permit_validity',
  'permit_expiry',
  'permit_number',
  'permit_no',
  'permit_type',
  'permit_issued_by',
  'permit_valid_from',
  'permitValidUpto',
  'national_permit',
  'national_permit_details',
  'np_details',
  'permit',
  'permit_details',
  'rc_permit',
] as const;

function cleanPermitText(raw: unknown, maxLen = 80): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  const upper = s.toUpperCase();
  if (
    upper === 'NA' ||
    upper === 'N/A' ||
    upper === 'NULL' ||
    upper === 'NONE' ||
    upper === 'NOT AVAILABLE' ||
    upper === 'NOT APPLICABLE' ||
    upper === '-' ||
    upper === '--'
  ) {
    return undefined;
  }
  return s.slice(0, maxLen);
}

export function extractNationalPermitFromPayload(
  payload: Record<string, unknown>,
  source = 'vahan_rc',
): {
  validUpto?: string;
  permitMeta?: NationalPermitInfo;
  hasPermitField: boolean;
} {
  const dataObj =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : payload.result && typeof payload.result === 'object' && !Array.isArray(payload.result)
        ? (payload.result as Record<string, unknown>)
        : payload;

  const nestedRc =
    dataObj.rc_details && typeof dataObj.rc_details === 'object' && !Array.isArray(dataObj.rc_details)
      ? (dataObj.rc_details as Record<string, unknown>)
      : dataObj.vehicle_details && typeof dataObj.vehicle_details === 'object' && !Array.isArray(dataObj.vehicle_details)
        ? (dataObj.vehicle_details as Record<string, unknown>)
        : null;
  const nestedRaw =
    dataObj.raw && typeof dataObj.raw === 'object' && !Array.isArray(dataObj.raw)
      ? (dataObj.raw as Record<string, unknown>)
      : null;

  const merged: Record<string, unknown> = {
    ...payload,
    ...dataObj,
    ...(nestedRaw || {}),
    ...(nestedRc || {}),
  };

  const nestedNp =
    (merged.national_permit && typeof merged.national_permit === 'object' && !Array.isArray(merged.national_permit)
      ? (merged.national_permit as Record<string, unknown>)
      : null) ||
    (merged.national_permit_details &&
    typeof merged.national_permit_details === 'object' &&
    !Array.isArray(merged.national_permit_details)
      ? (merged.national_permit_details as Record<string, unknown>)
      : null) ||
    (merged.np_details && typeof merged.np_details === 'object' && !Array.isArray(merged.np_details)
      ? (merged.np_details as Record<string, unknown>)
      : null);

  const nestedPermit =
    (merged.permit && typeof merged.permit === 'object' && !Array.isArray(merged.permit)
      ? (merged.permit as Record<string, unknown>)
      : null) ||
    (merged.permit_details && typeof merged.permit_details === 'object' && !Array.isArray(merged.permit_details)
      ? (merged.permit_details as Record<string, unknown>)
      : null) ||
    (merged.rc_permit && typeof merged.rc_permit === 'object' && !Array.isArray(merged.rc_permit)
      ? (merged.rc_permit as Record<string, unknown>)
      : null);

  const hasPermitField =
    Boolean(nestedNp || nestedPermit) ||
    PERMIT_PAYLOAD_KEYS.some((key) => Object.prototype.hasOwnProperty.call(merged, key));

  // Prioritize National Permit dates before general/state permit dates
  const npDate = parseIsoDate(
    nestedNp?.valid_upto ??
      nestedNp?.valid_until ??
      nestedNp?.upto ??
      nestedNp?.expiry_date ??
      nestedNp?.np_upto ??
      merged.rc_np_upto ??
      merged.rcNpUpto ??
      merged.national_permit_upto ??
      merged.national_permit_valid_upto ??
      merged.np_upto ??
      merged.np_valid_upto ??
      merged.nationalPermitUpto ??
      merged.nationalPermitValidUpto ??
      merged.np_validity ??
      merged.national_permit_validity ??
      merged.national_permit_expiry ??
      merged.np_expiry ??
      merged.rc_np_auth_upto ??
      merged.rcNpAuthUpto ??
      merged.np_auth_upto ??
      merged.national_permit_auth_upto,
  );

  const generalPermitDate = parseIsoDate(
    nestedPermit?.valid_upto ??
      nestedPermit?.valid_until ??
      nestedPermit?.upto ??
      nestedPermit?.expiry_date ??
      merged.rc_permit_valid_upto ??
      merged.rcPermitValidUpto ??
      merged.rc_permit_upto ??
      merged.rcPermitUpto ??
      merged.permit_valid_upto ??
      merged.permit_upto ??
      merged.permit_valid_until ??
      merged.permit_validity ??
      merged.permit_expiry ??
      merged.permitValidUpto,
  );

  const validUpto = npDate || generalPermitDate;

  const permitNumber = cleanPermitText(
    nestedNp?.permit_number ??
      nestedNp?.number ??
      nestedNp?.np_no ??
      merged.rc_np_no ??
      merged.rcNpNo ??
      merged.national_permit_number ??
      merged.national_permit_no ??
      merged.np_no ??
      merged.np_number ??
      nestedPermit?.permit_number ??
      nestedPermit?.number ??
      merged.rc_permit_no ??
      merged.rcPermitNo ??
      merged.permit_number ??
      merged.permit_no,
    60,
  );

  const permitType =
    cleanPermitText(
      nestedNp?.permit_type ??
        nestedNp?.type ??
        merged.national_permit_type ??
        nestedPermit?.permit_type ??
        nestedPermit?.type ??
        merged.rc_permit_type ??
        merged.rcPermitType ??
        merged.permit_type,
      60,
    ) || (npDate || merged.rc_np_no || merged.rcNpNo || merged.national_permit_number ? 'National Permit' : undefined);

  const issuedBy = cleanPermitText(
    nestedNp?.issued_by ??
      nestedNp?.issuing_authority ??
      merged.rc_np_issued_by ??
      merged.rcNpIssuedBy ??
      merged.national_permit_issued_by ??
      merged.np_issued_by ??
      nestedPermit?.issued_by ??
      merged.permit_issued_by,
    80,
  );

  const validFrom = parseIsoDate(
    nestedNp?.valid_from ??
      merged.national_permit_valid_from ??
      merged.np_valid_from ??
      nestedPermit?.valid_from ??
      merged.rc_permit_valid_from ??
      merged.permit_valid_from ??
      merged.rc_permit_issue_dt ??
      merged.permit_issue_date,
  );

  if (!validUpto && !permitNumber && !permitType && !issuedBy) {
    return { hasPermitField };
  }

  return {
    validUpto,
    hasPermitField: true,
    permitMeta: {
      permitNumber,
      permitType,
      issuedBy,
      validFrom,
      validUpto,
      source,
      checkedAt: new Date().toISOString(),
    },
  };
}

export function normalizeVahanVehicleResponse(
  rcNo: string,
  payload: Record<string, unknown>,
  source = 'vahan_rc',
): NormalizedVahanVehicleInfo {
  const dataObj =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : payload.result && typeof payload.result === 'object' && !Array.isArray(payload.result)
        ? (payload.result as Record<string, unknown>)
        : payload;

  const nestedRc =
    dataObj.rc_details && typeof dataObj.rc_details === 'object' && !Array.isArray(dataObj.rc_details)
      ? (dataObj.rc_details as Record<string, unknown>)
      : dataObj.vehicle_details && typeof dataObj.vehicle_details === 'object' && !Array.isArray(dataObj.vehicle_details)
        ? (dataObj.vehicle_details as Record<string, unknown>)
        : null;
  const nestedRaw =
    dataObj.raw && typeof dataObj.raw === 'object' && !Array.isArray(dataObj.raw)
      ? (dataObj.raw as Record<string, unknown>)
      : null;

  const fields: Record<string, unknown> = {
    ...dataObj,
    ...(nestedRaw || {}),
    ...(nestedRc || {}),
  };

  const isLiveVahanRecord = Boolean(
    fields.rc_regn_no ||
      fields.rcRegnNo ||
      fields.reg_no ||
      fields.rc_number ||
      fields.VRNNO ||
      fields.rc_fit_upto ||
      fields.rcFitUpto ||
      fields.fit_upto ||
      fields.rc_expiry_date ||
      fields.rc_tax_upto ||
      fields.rcTaxUpto ||
      fields.tax_upto ||
      fields.rc_insurance_upto ||
      fields.rcInsuranceUpto ||
      fields.insurance_upto ||
      fields.rc_pucc_upto ||
      fields.rcPuccUpto ||
      fields.pucc_upto,
  );

  const rtoPatch: Partial<RtoComplianceDates> = {};
  const fitness = parseIsoDate(
    fields.rc_fit_upto ||
      fields.rcFitUpto ||
      fields.fit_upto ||
      fields.fitness_upto ||
      fields.fitness_valid_upto ||
      fields.rc_expiry_date,
  );
  const tax = parseTaxValidity(
    fields.rc_tax_upto ||
      fields.rcTaxUpto ||
      fields.tax_upto ||
      fields.tax_paid_upto ||
      fields.road_tax_upto ||
      fields.mv_tax_upto,
  );
  const permitExtracted = extractNationalPermitFromPayload(payload, source);
  const permit = permitExtracted.validUpto;
  const insurance = parseIsoDate(
    fields.rc_insurance_upto ||
      fields.rcInsuranceUpto ||
      fields.insurance_upto ||
      fields.insurance_valid_upto ||
      fields.insurance_validity,
  );
  const puc = parseIsoDate(
    fields.rc_pucc_upto ||
      fields.rcPuccUpto ||
      fields.rc_puc_upto ||
      fields.pucc_upto ||
      fields.puc_upto ||
      fields.puc_valid_upto ||
      fields.pollution_upto,
  );

  if (fitness) rtoPatch.fitnessValidUpto = fitness;

  if (tax) rtoPatch.taxValidUpto = tax;

  // CRITICAL: Only clear permitValidUpto if the upstream payload actually includes permit fields.
  // Both eChallan.app and API Sathi basic RC feeds omit permit/NP fields, so never wipe saved dates!
  if (permit) rtoPatch.permitValidUpto = permit;
  else if (isLiveVahanRecord && permitExtracted.hasPermitField) rtoPatch.permitValidUpto = '';

  if (insurance) rtoPatch.insuranceValidUpto = insurance;

  if (puc) rtoPatch.pucValidUpto = puc;

  const chassisRaw =
    fields.rc_chasi_no ||
    fields.rcChasiNo ||
    fields.chassis_no ||
    fields.chassis ||
    fields.vehicle_chasi_number ||
    fields.chassis_number;
  const engineRaw =
    fields.rc_eng_no ||
    fields.rcEngNo ||
    fields.engine_no ||
    fields.engine ||
    fields.vehicle_engine_number ||
    fields.engine_number;
  const regDateRaw =
    fields.rc_regn_dt || fields.rcRegnDt || fields.reg_date || fields.registration_date;
  const makerDesc =
    typeof (fields.rc_maker_desc || fields.rcMakerDesc || fields.maker) === 'string'
      ? String(fields.rc_maker_desc || fields.rcMakerDesc || fields.maker).trim()
      : '';
  const makerModel =
    typeof (fields.rc_maker_model || fields.rcMakerModel || fields.model) === 'string'
      ? String(fields.rc_maker_model || fields.rcMakerModel || fields.model).trim()
      : '';
  const makeCombined =
    makerDesc && makerModel
      ? `${makerDesc} ${makerModel}`
      : makerModel || makerDesc || fields.maker_description || fields.maker_model || fields.make;
  const rtoRaw =
    fields.rc_registered_at ||
    fields.rcRegisteredAt ||
    fields.reg_authority ||
    fields.registered_at ||
    fields.rto_name;
  const ownerRaw =
    fields.rc_owner_name || fields.rcOwnerName || fields.owner_name || fields.registered_owner;

  const cleanChassis =
    typeof chassisRaw === 'string' && chassisRaw.trim() && !chassisRaw.includes('*')
      ? chassisRaw.trim().toUpperCase().slice(0, 35)
      : undefined;
  const cleanEngine =
    typeof engineRaw === 'string' && engineRaw.trim() && !engineRaw.includes('*')
      ? engineRaw.trim().toUpperCase().slice(0, 40)
      : undefined;

  const vltd = extractVltdFromPayload(payload, source);

  return {
    rcNo,
    chassisNo: cleanChassis,
    engineNo: cleanEngine,
    regDate: typeof regDateRaw === 'string' && regDateRaw.trim() ? regDateRaw.trim().slice(0, 20) : undefined,
    make: typeof makeCombined === 'string' && makeCombined.trim() ? makeCombined.trim().slice(0, 60) : undefined,
    rtoName: typeof rtoRaw === 'string' && rtoRaw.trim() ? rtoRaw.trim().slice(0, 60) : undefined,
    ownerName: typeof ownerRaw === 'string' && ownerRaw.trim() ? ownerRaw.trim().slice(0, 80) : undefined,
    rtoPatch,
    permitMeta: permitExtracted.permitMeta,
    permitFieldPresentInPayload: permitExtracted.hasPermitField,
    vltd,
    raw: payload,
  };
}

function classifyErrorCode(status: number, body: Record<string, unknown> | null): string {
  const errObj =
    body && body.error && typeof body.error === 'object'
      ? (body.error as Record<string, unknown>)
      : null;
  const rawCode = String(errObj?.code || body?.code || body?.error_code || '').trim().toUpperCase();
  const rawMsg = String(errObj?.message || body?.message || body?.detail || '').toLowerCase();

  if (status === 402 || rawCode.includes('INSUFFICIENT') || rawMsg.includes('insufficient') || rawMsg.includes('balance') || rawMsg.includes('credit')) {
    return 'INSUFFICIENT_BALANCE';
  }
  if (status === 401) return 'INVALID_API_KEY';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 422 || status === 400) return 'INVALID_INPUT';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 504) return 'TIMEOUT';
  if (status >= 500) return 'UPSTREAM_ERROR';
  return rawCode || 'API_ERROR';
}

export class EchallanAppClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: EchallanAppClientOptions = {}) {
    this.apiKey = sanitizeApiKey(options.apiKey ?? process.env.ECHALLAN_API_KEY);
    this.baseUrl = resolveEchallanBaseUrl(options.baseUrl);
    this.timeoutMs = Math.max(10_000, options.timeoutMs ?? ECHALLAN_APP_TIMEOUT_MS);
    this.fetchFn = options.fetchFn ?? fetch;
  }

  private async requestJson(pathWithQuery: string): Promise<Record<string, unknown>> {
    if (!this.apiKey) {
      throw new EchallanAppError({
        code: 'API_KEY_NOT_CONFIGURED',
        message: 'ECHALLAN_API_KEY is not configured in server environment secrets.',
        httpStatus: 503,
      });
    }

    const url = `${this.baseUrl}${pathWithQuery}`;
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'X-API-Key': this.apiKey,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new EchallanAppError({
        code: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: isTimeout
          ? 'api.echallan.app timed out waiting for Vahan/Parivahan. Please try again shortly.'
          : 'Unable to reach api.echallan.app right now. Please try again shortly.',
        httpStatus: isTimeout ? 504 : 503,
      });
    }

    const rawText = await response.text();
    let parsed: Record<string, unknown> | null = null;
    if (rawText) {
      try {
        const json = JSON.parse(rawText) as unknown;
        if (json && typeof json === 'object') {
          parsed = Array.isArray(json) ? { data: json } : (json as Record<string, unknown>);
        }
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const code = classifyErrorCode(response.status, parsed);
      const errObj =
        parsed && parsed.error && typeof parsed.error === 'object'
          ? (parsed.error as Record<string, unknown>)
          : null;
      const message =
        (typeof errObj?.message === 'string' && errObj.message.trim()) ||
        (typeof parsed?.message === 'string' && parsed.message.trim()) ||
        (typeof parsed?.detail === 'string' && parsed.detail.trim()) ||
        (typeof parsed?.error === 'string' && parsed.error.trim()) ||
        `api.echallan.app returned HTTP ${response.status}.`;

      throw new EchallanAppError({
        code,
        message,
        httpStatus: response.status,
        rawBody: parsed ?? undefined,
      });
    }

    if (!parsed) {
      throw new EchallanAppError({
        code: 'UPSTREAM_ERROR',
        message: 'api.echallan.app returned a non-JSON response.',
        httpStatus: 502,
      });
    }

    return parsed;
  }

  /**
   * Calls GET ${ECHALLAN_BASE_URL}/vahanfin/vehicle?rc_no=...&refresh=...
   */
  public async getVehicleDetails(
    rawRcNo: string,
    refresh = false,
  ): Promise<NormalizedVahanVehicleInfo> {
    const validation = validateNormalizedRcNo(rawRcNo);
    if (!validation.valid) {
      throw new EchallanAppError({
        code: 'INVALID_INPUT',
        message: validation.error,
        httpStatus: 422,
      });
    }

    const query = new URLSearchParams({
      rc_no: validation.rcNo,
      refresh: refresh ? 'true' : 'false',
    });
    const raw = await this.requestJson(`/vahanfin/vehicle?${query.toString()}`);
    return normalizeVahanVehicleResponse(validation.rcNo, raw);
  }

  /**
   * Calls GET ${ECHALLAN_BASE_URL}/vahanfin/echallan?rc_no=...
   */
  public async checkVehicleChallans(
    rawRcNo: string,
    refresh?: boolean,
  ): Promise<{
    rcNo: string;
    challans: NormalizedEchallanAppItem[];
    raw: Record<string, unknown>;
    storedSource: boolean;
    lastRefreshedAt: string | null;
    providerUnavailable: boolean;
    providerMessage: string | null;
    portalCacheHit: boolean;
  }> {
    const validation = validateNormalizedRcNo(rawRcNo);
    if (!validation.valid) {
      throw new EchallanAppError({
        code: 'INVALID_INPUT',
        message: validation.error,
        httpStatus: 422,
      });
    }

    const query = new URLSearchParams({ rc_no: validation.rcNo });
    if (refresh !== undefined) {
      query.set('refresh', refresh ? 'true' : 'false');
    }

    const raw = await this.requestJson(`/vahanfin/echallan?${query.toString()}`);
    const challans = normalizeEchallanAppChallans(raw, validation.rcNo.slice(0, 2));
    const dataObj =
      raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)
        ? (raw.data as Record<string, unknown>)
        : null;
    const storedSource = Boolean(raw.stored_source || dataObj?.stored_source);
    const providerUnavailable = Boolean(raw.provider_unavailable || dataObj?.provider_unavailable);
    const providerMessage =
      typeof raw.message === 'string' && raw.message.trim()
        ? raw.message.trim()
        : typeof dataObj?.message === 'string' && dataObj.message.trim()
          ? dataObj.message.trim()
          : null;

    let latestRefreshMs = 0;
    const rawList = extractChallanArray(raw);
    const refreshCandidates: unknown[] = [
      raw.last_refreshed_at,
      raw.last_update,
      raw.updated_at,
      raw.updatedAt,
      dataObj?.last_refreshed_at,
      dataObj?.last_update,
      dataObj?.updatedAt,
    ];
    for (const entry of rawList) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      refreshCandidates.push(
        rec.last_update,
        rec.updatedAt,
        rec.updated_at,
        rec.last_refreshed_at,
      );
      if (rec.provider_raw_response && typeof rec.provider_raw_response === 'object') {
        const pr = rec.provider_raw_response as Record<string, unknown>;
        refreshCandidates.push(pr.updatedAt, pr.updated_at);
      }
    }
    for (const candidate of refreshCandidates) {
      if (typeof candidate === 'string' && candidate.trim()) {
        const ms = Date.parse(candidate.trim());
        if (Number.isFinite(ms) && ms > latestRefreshMs) {
          latestRefreshMs = ms;
        }
      }
    }

    const billing =
      raw._billing && typeof raw._billing === 'object'
        ? (raw._billing as Record<string, unknown>)
        : null;
    const billingCost = typeof billing?.cost === 'number' ? billing.cost : undefined;
    const lastRefreshedAt = latestRefreshMs > 0 ? new Date(latestRefreshMs).toISOString() : null;
    const isFreshUpdate = latestRefreshMs > 0 && Date.now() - latestRefreshMs <= 5 * 60_000;
    const portalCacheHit = Boolean(
      storedSource && !isFreshUpdate && (billingCost === 0 || latestRefreshMs > 0),
    );

    return {
      rcNo: validation.rcNo,
      challans,
      raw,
      storedSource,
      lastRefreshedAt,
      providerUnavailable,
      providerMessage,
      portalCacheHit,
    };
  }
}
