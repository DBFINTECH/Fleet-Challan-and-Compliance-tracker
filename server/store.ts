import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  OFFICIAL_PORTALS,
  buildInitialVehicles,
  deriveVehicleMeta,
} from '../src/data/initialFleet.ts';
import type {
  ActiveExpiryAlertItem,
  AlertConfig,
  AlertDeliveryResult,
  AlertDispatchLog,
  AlertProviderStatus,
  AutoCheckConfig,
  ChallanRecord,
  ChallanStatus,
  EchallanAppStatus,
  EmailRecipient,
  ExpiryReminderTracker,
  FetchProviderId,
  LegalConsentRecord,
  NationalPermitInfo,
  PaymentMode,
  PaymentTransaction,
  PortalId,
  RegisteredUserProfile,
  RtoComplianceDates,
  RtoDocumentKey,
  ScanLogEntry,
  SyncProgressSummary,
  Vehicle,
  VltdStatusInfo,
  WhatsAppAlertMode,
  WhatsAppRecipient,
} from '../src/types/fleet.ts';
import { LEGAL_AGREEMENT_VERSION } from './legalAgreement.ts';
import {
  ALL_RTO_DOC_KEYS,
  createDefaultAlertConfig,
  DEFAULT_WA_RECEIVER,
  dispatchToRecipients,
  evaluateExpiryAlerts,
  getAlertProviderStatus,
  makeExpiryAlertKey,
  normalizeEmailAddress,
  normalizeWhatsAppPhone,
  pruneRenewedTrackers,
  resolveEnvWhatsAppMode,
  resolveWhatsAppSender,
  RTO_DOCUMENT_META,
  sanitizeAlertLabel,
} from './alertNotifier.ts';
import {
  DEFAULT_ECHALLAN_BASE_URL,
  EchallanAppClient,
  EchallanAppError,
  extractNationalPermitFromPayload,
  isEchallanAppConfigured,
  isSafePublicHttpsUrl,
  normalizeRcNo,
  resolveEchallanBaseUrl,
  type NormalizedEchallanAppItem,
  type NormalizedVahanVehicleInfo,
} from './echallanAppClient.ts';
import { ApiSathiClient, isApiSathiConfigured } from './apiSathiClient.ts';
import {
  fetchVltdStatusFromPortal,
  isDedicatedVltdApiConfigured,
} from './vltdClient.ts';
import {
  saveGeneratedReceiptPdf,
  saveOriginalUploadedReceipt,
} from './receiptVault.ts';

export interface FleetStoreData {
  vehicles: Vehicle[];
  challans: ChallanRecord[];
  payments: PaymentTransaction[];
  autoCheck: AutoCheckConfig;
  scanLogs: ScanLogEntry[];
  alertConfig: AlertConfig;
  expiryTrackers: Record<string, ExpiryReminderTracker>;
  alertLogs: AlertDispatchLog[];
  registeredProfile: RegisteredUserProfile;
  legalConsent?: LegalConsentRecord | null;
}

export function createDefaultRegisteredProfile(): RegisteredUserProfile {
  return {
    companyName: 'SBT Logistics Service',
    contactName: 'SBT Logistics Service',
    email: 'harjeetgs.hs@gmail.com',
    phone: '8318032033',
    cityState: 'India',
    updatedAt: new Date().toISOString(),
  };
}

const VALID_PORTALS = new Set<PortalId>(OFFICIAL_PORTALS.map((p) => p.id));

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'fleet-store.json');
const BACKUP_STORE_PATH = path.resolve(DATA_DIR, 'fleet-store.backup.json');

function assertConfinedPath(targetPath: string, baseDir: string): void {
  const normalizedBase = path.resolve(baseDir);
  const normalizedTarget = path.resolve(targetPath);
  if (!normalizedTarget.startsWith(normalizedBase + path.sep)) {
    throw new Error('Storage path escapes allowed data directory.');
  }
}

export function isIndianEndpointConfigured(): boolean {
  const indianUrl = (process.env.INDIAN_ECHALLAN_API_URL || process.env.ECHALLAN_API_URL || '').trim();
  return Boolean(indianUrl && isSafeHttpsEndpoint(indianUrl));
}

export function isLiveApiConfigured(): boolean {
  if (isEchallanAppConfigured()) return true;
  if (isApiSathiConfigured()) return true;
  if (isIndianEndpointConfigured()) return true;
  return false;
}

export function getSelectedFetchProvider(store = loadStore()): FetchProviderId {
  const configured = store.autoCheck?.fetchProvider;
  if (configured === 'api_sathi' || configured === 'echallan_app') {
    return configured;
  }
  if (!isEchallanAppConfigured() && isApiSathiConfigured()) {
    return 'api_sathi';
  }
  return 'echallan_app';
}

export function setSelectedFetchProvider(provider: FetchProviderId): FleetStoreData {
  const store = loadStore();
  store.autoCheck = {
    ...store.autoCheck,
    fetchProvider: provider === 'api_sathi' ? 'api_sathi' : 'echallan_app',
  };
  saveStore(store);
  return store;
}

export function getEchallanAppStatus(): EchallanAppStatus {
  const configured = isEchallanAppConfigured();
  let baseUrlHost = new URL(DEFAULT_ECHALLAN_BASE_URL).host;
  try {
    baseUrlHost = new URL(resolveEchallanBaseUrl()).host;
  } catch {
    // keep default host label if env value is invalid
  }
  return {
    configured,
    baseUrlHost,
  };
}

export function getSyncProgressSummary(store = loadStore()): SyncProgressSummary {
  const totalVehicles = store.vehicles.length;
  let syncedCount = 0;
  let failedCount = 0;
  const pendingRegNos: string[] = [];

  for (const v of store.vehicles) {
    if (v.liveSyncedAt) {
      syncedCount += 1;
    } else {
      pendingRegNos.push(v.regNo);
      if (v.lastSyncError) {
        failedCount += 1;
      }
    }
  }

  return {
    totalVehicles,
    syncedCount,
    pendingCount: pendingRegNos.length,
    failedCount,
    pendingRegNos,
  };
}

function isSafeHttpsEndpoint(rawUrl: string): boolean {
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

function addDays(baseIso: string, days: number): string {
  const d = new Date(baseIso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function getPortalPayUrl(portalId: PortalId): string {
  return OFFICIAL_PORTALS.find((p) => p.id === portalId)?.payUrl || 'https://echallan.parivahan.gov.in/index/accused-challan';
}

function getPortalShortName(portalId: PortalId): string {
  return OFFICIAL_PORTALS.find((p) => p.id === portalId)?.shortName || 'Parivahan e-Challan';
}

function buildInitialChallans(referenceIso: string): ChallanRecord[] {
  const seed: Array<Omit<ChallanRecord, 'id' | 'portalName' | 'payUrl' | 'source'>> = [
    {
      challanNo: 'MP13904260081421',
      vehicleRegNo: 'MP-13-H-9399',
      portalId: 'parivahan_echallan',
      category: 'traffic',
      offense: 'Overspeeding on National Highway (ITMS Speed Camera)',
      section: 'MV Act Sec 183(1)',
      location: 'NH-52 Dewas Bypass, Indore–Ujjain Corridor',
      state: 'MP',
      issuedDate: addDays(referenceIso, -19),
      dueDate: addDays(referenceIso, 11),
      amount: 2000,
      status: 'unpaid',
    },
    {
      challanNo: 'RJ092600419822',
      vehicleRegNo: 'RJ-09-GD-8966',
      portalId: 'rj_transport',
      category: 'overload',
      offense: 'Carrying Excess Gross Vehicle Weight Beyond Permit Limit',
      section: 'MV Act Sec 194(1)',
      location: 'Nimbahera Checkpost, NH-56 Chittorgarh',
      state: 'RJ',
      issuedDate: addDays(referenceIso, -28),
      dueDate: addDays(referenceIso, 2),
      amount: 20000,
      status: 'unpaid',
    },
    {
      challanNo: 'VCMP260084112',
      vehicleRegNo: 'MP-13-H-5499',
      portalId: 'virtual_courts',
      category: 'court',
      offense: 'No-Entry Commercial Zone Violation (Forwarded to Virtual Court)',
      section: 'MV Act Sec 115 / Sec 194',
      location: 'MR-10 Ring Road Junction, Indore',
      state: 'MP',
      issuedDate: addDays(referenceIso, -64),
      dueDate: addDays(referenceIso, -4),
      amount: 4500,
      status: 'court',
    },
    {
      challanNo: 'RJ092600531094',
      vehicleRegNo: 'RJ-09-GC-9192',
      portalId: 'parivahan_echallan',
      category: 'traffic',
      offense: 'Driving Heavy Goods Vehicle Without Valid Reflective Tape / Side Guard',
      section: 'CMVR Rule 104 / Sec 177',
      location: 'Bhilwara Toll Plaza, NH-48',
      state: 'RJ',
      issuedDate: addDays(referenceIso, -14),
      dueDate: addDays(referenceIso, 16),
      amount: 1500,
      status: 'unpaid',
    },
    {
      challanNo: 'MP112600297410',
      vehicleRegNo: 'MP-11-H-7599',
      portalId: 'mp_transport',
      category: 'rto',
      offense: 'Tarpaulin / Uncovered Bulk Material Transport Violation',
      section: 'MP Motor Vehicles Rules Sec 177A',
      location: 'Pithampur Industrial Corridor, Dhar',
      state: 'MP',
      issuedDate: addDays(referenceIso, -11),
      dueDate: addDays(referenceIso, 19),
      amount: 2500,
      status: 'unpaid',
    },
    {
      challanNo: 'NHAI2600612805',
      vehicleRegNo: 'MP-13-ZJ-8299',
      portalId: 'nhai_highway',
      category: 'traffic',
      offense: 'Lane Discipline Violation — Heavy Commercial Vehicle in Fast Lane',
      section: 'MV Act Sec 184 / NHAI Corridor Notice',
      location: 'Jaora–Nayagaon Four-Lane Highway',
      state: 'MP',
      issuedDate: addDays(referenceIso, -9),
      dueDate: addDays(referenceIso, 21),
      amount: 1000,
      status: 'unpaid',
    },
    {
      challanNo: 'VCRJ260079321',
      vehicleRegNo: 'RJ-09-GD-7496',
      portalId: 'virtual_courts',
      category: 'court',
      offense: 'Signal Jumping at Urban Bypass (Automated Red-Light Camera)',
      section: 'MV Act Sec 119 / Sec 177',
      location: 'Udaipur Dabok Chauraha, NH-27',
      state: 'RJ',
      issuedDate: addDays(referenceIso, -53),
      dueDate: addDays(referenceIso, 7),
      amount: 1000,
      status: 'court',
    },
    {
      challanNo: 'MP132600984122',
      vehicleRegNo: 'MP-13-ZN-8699',
      portalId: 'parivahan_echallan',
      category: 'traffic',
      offense: 'Improper Parking on Highway Shoulder Without Hazard Triangles',
      section: 'MV Act Sec 122 / Sec 177',
      location: 'Ujjain–Agar Road Weighbridge Approach',
      state: 'MP',
      issuedDate: addDays(referenceIso, -6),
      dueDate: addDays(referenceIso, 24),
      amount: 1500,
      status: 'unpaid',
    },
    {
      challanNo: 'MP132600720118',
      vehicleRegNo: 'MP-13-H-8999',
      portalId: 'parivahan_echallan',
      category: 'traffic',
      offense: 'PUC Certificate Not Valid During Roadside Check',
      section: 'MV Act Sec 190(2)',
      location: 'Nagda Industrial Bypass, Ujjain',
      state: 'MP',
      issuedDate: addDays(referenceIso, -38),
      dueDate: addDays(referenceIso, -8),
      amount: 2000,
      status: 'paid',
      paymentRef: 'ECHLN2610984421',
      paymentMode: 'Parivahan e-Challan Gateway',
      paidAt: addDays(referenceIso, -22) + 'T10:15:00.000Z',
      remarks: 'Cleared online via Parivahan UPI gateway.',
    },
    {
      challanNo: 'RJ092600310944',
      vehicleRegNo: 'RJ-09-GE-3099',
      portalId: 'rj_transport',
      category: 'rto',
      offense: 'Inter-State Border Tax Shortfall',
      section: 'RJ Motor Vehicle Taxation Act Sec 4',
      location: 'Chittorgarh Border Checkpost',
      state: 'RJ',
      issuedDate: addDays(referenceIso, -46),
      dueDate: addDays(referenceIso, -16),
      amount: 3200,
      status: 'paid',
      paymentRef: 'GRN2026RJ0048192',
      paymentMode: 'Vahan RTO Portal',
      paidAt: addDays(referenceIso, -31) + 'T14:40:00.000Z',
      remarks: 'Settled through Vahan Checkpost treasury.',
    },
  ];

  return seed.map((item, idx) => ({
    ...item,
    id: `chl-seed-${idx + 1}`,
    portalName: getPortalShortName(item.portalId),
    payUrl: getPortalPayUrl(item.portalId),
    source: 'auto_sync',
  }));
}

function buildInitialPayments(challans: ChallanRecord[]): PaymentTransaction[] {
  return challans
    .filter((c) => c.status === 'paid' && c.paidAt)
    .map((c, index) => ({
      id: `pay-seed-${index + 1}`,
      receiptNo: `RCPT-2026-${String(1041 + index).padStart(4, '0')}`,
      challanIds: [c.id],
      challanNumbers: [c.challanNo],
      vehicleRegNos: [c.vehicleRegNo],
      totalAmount: c.amount,
      mode: c.paymentMode || 'Parivahan e-Challan Gateway',
      portalName: c.portalName,
      referenceNo: c.paymentRef || `UTR260000${index + 1}`,
      paidAt: c.paidAt || new Date().toISOString(),
      remarks: c.remarks || 'Paid via official government portal.',
    }));
}

function createInitialStore(): FleetStoreData {
  const nowIso = new Date().toISOString();
  const vehicles = buildInitialVehicles(nowIso);
  const challans = buildInitialChallans(nowIso);
  const payments = buildInitialPayments(challans);
  const nextRun = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();

  // Mark initial seeded vehicles with an initial baseline check timestamp
  const seededVehicles = vehicles.map((v) => ({
    ...v,
    lastCheckedAt: nowIso,
    lastCheckedPortals: ['parivahan_echallan', 'vahan_rto', 'virtual_courts'] as PortalId[],
  }));

  return {
    vehicles: seededVehicles,
    challans,
    payments,
    autoCheck: {
      enabled: true,
      intervalHours: 12,
      portalsEnabled: OFFICIAL_PORTALS.map((p) => p.id),
      lastRunAt: nowIso,
      nextRunAt: nextRun,
    },
    scanLogs: [
      {
        id: 'scan-initial-1',
        ranAt: nowIso,
        vehiclesScanned: seededVehicles.length,
        portalsChecked: OFFICIAL_PORTALS.map((p) => p.id),
        newChallansFound: challans.filter((c) => c.status !== 'paid').length,
        rtoUpdated: seededVehicles.length,
        mode: isLiveApiConfigured() ? 'live' : 'sandbox',
        trigger: 'scheduled',
      },
    ],
    alertConfig: (() => {
      const defProfile = createDefaultRegisteredProfile();
      const defConfig = createDefaultAlertConfig();
      const primaryEmail = normalizeEmailAddress(defProfile.email);
      if (primaryEmail) {
        defConfig.emails = [
          {
            id: 'em-owner-primary',
            label: defProfile.companyName || 'Primary Fleet Email',
            email: primaryEmail,
            enabled: true,
          },
        ];
      }
      return defConfig;
    })(),
    expiryTrackers: {},
    alertLogs: [],
    registeredProfile: createDefaultRegisteredProfile(),
    legalConsent: null,
  };
}

let cachedStore: FleetStoreData | null = null;
let cachedStoreMtimeMs = 0;

const PERMANENTLY_REMOVED_VEHICLES = new Set([
  'MP-09-HG-0799',
  'MP-09-HG-5017',
  'MP-09-HG-7696',
  'MP-13-ZZ-9299',
]);

function isRemovedVehicleReg(regNo?: string | null): boolean {
  if (!regNo) return false;
  const upper = regNo.trim().toUpperCase();
  if (PERMANENTLY_REMOVED_VEHICLES.has(upper)) return true;
  const compact = upper.replace(/[^A-Z0-9]/g, '');
  return (
    compact === 'MP09HG0799' ||
    compact === 'MP09HG5017' ||
    compact === 'MP09HG7696' ||
    compact === 'MP13ZZ9299'
  );
}

function purgePermanentlyRemovedVehicles(store: FleetStoreData): boolean {
  let changed = false;
  if (Array.isArray(store.vehicles)) {
    const before = store.vehicles.length;
    const kept = store.vehicles.filter((v) => !isRemovedVehicleReg(v.regNo));
    if (kept.length !== before) {
      store.vehicles = kept.map((v, idx) => ({ ...v, sno: idx + 1 }));
      changed = true;
    }
  }
  if (Array.isArray(store.challans)) {
    const before = store.challans.length;
    const kept = store.challans.filter((c) => !isRemovedVehicleReg(c.vehicleRegNo));
    if (kept.length !== before) {
      store.challans = kept;
      changed = true;
    }
  }
  if (Array.isArray(store.payments)) {
    const before = store.payments.length;
    const kept = store.payments.filter(
      (p) => !(Array.isArray(p.vehicleRegNos) && p.vehicleRegNos.length > 0 && p.vehicleRegNos.every((r) => isRemovedVehicleReg(r))),
    );
    if (kept.length !== before) {
      store.payments = kept;
      changed = true;
    }
  }
  if (store.expiryTrackers && typeof store.expiryTrackers === 'object' && !Array.isArray(store.expiryTrackers)) {
    for (const key of Object.keys(store.expiryTrackers)) {
      const tracker = store.expiryTrackers[key];
      if (isRemovedVehicleReg(tracker?.vehicleRegNo) || Array.from(PERMANENTLY_REMOVED_VEHICLES).some((r) => key.toUpperCase().startsWith(r))) {
        delete store.expiryTrackers[key];
        changed = true;
      }
    }
  }
  return changed;
}

function reconcilePaidLedger(store: FleetStoreData): boolean {
  if (!Array.isArray(store.payments) || store.payments.length === 0 || !Array.isArray(store.challans)) {
    return false;
  }
  const byId = new Map<string, PaymentTransaction>();
  const byNo = new Map<string, PaymentTransaction>();
  for (const tx of store.payments) {
    if (Array.isArray(tx.challanIds)) {
      for (const cid of tx.challanIds) {
        if (cid && !byId.has(cid)) byId.set(cid, tx);
      }
    }
    if (Array.isArray(tx.challanNumbers)) {
      for (const cno of tx.challanNumbers) {
        const key = String(cno || '').trim().toUpperCase();
        if (key && !byNo.has(key)) byNo.set(key, tx);
      }
    }
  }
  let changed = false;
  for (let i = 0; i < store.challans.length; i += 1) {
    const ch = store.challans[i];
    const tx = byId.get(ch.id) || byNo.get(String(ch.challanNo || '').trim().toUpperCase());
    if (!tx) continue;
    if (ch.status !== 'paid' || !ch.paymentRef || !ch.paidAt || ch.challanType !== 'Paid') {
      store.challans[i] = {
        ...ch,
        status: 'paid',
        challanType: 'Paid',
        paymentRef: ch.paymentRef || tx.referenceNo,
        paymentMode: ch.paymentMode || tx.mode,
        paidAt: ch.paidAt || tx.paidAt,
        remarks: ch.paymentRef ? ch.remarks : tx.remarks || ch.remarks,
      };
      changed = true;
    }
  }
  return changed;
}

export function isChallanPaidLocked(
  existing: ChallanRecord,
  payments?: PaymentTransaction[],
): boolean {
  if (existing.status === 'paid' || Boolean(existing.paymentRef && existing.paymentRef.trim())) {
    return true;
  }
  if (!Array.isArray(payments) || payments.length === 0) return false;
  const cleanNo = String(existing.challanNo || '').trim().toUpperCase();
  return payments.some(
    (tx) =>
      (Array.isArray(tx.challanIds) && tx.challanIds.includes(existing.id)) ||
      (cleanNo &&
        Array.isArray(tx.challanNumbers) &&
        tx.challanNumbers.some((n) => String(n || '').trim().toUpperCase() === cleanNo)),
  );
}

export function preservePaidChallanOnSync(
  existing: ChallanRecord,
  merged: ChallanRecord,
  payments?: PaymentTransaction[],
): ChallanRecord {
  if (isChallanPaidLocked(existing, payments)) {
    return {
      ...merged,
      status: 'paid',
      challanType: 'Paid',
      paymentRef: existing.paymentRef || merged.paymentRef,
      paymentMode: existing.paymentMode || merged.paymentMode,
      paidAt: existing.paidAt || merged.paidAt,
      remarks: existing.remarks || merged.remarks,
    };
  }
  if (merged.status === 'paid') {
    return {
      ...merged,
      challanType: 'Paid',
      paidAt: existing.paidAt || merged.paidAt || new Date().toISOString(),
    };
  }
  return merged;
}

export function loadStore(): FleetStoreData {
  assertConfinedPath(STORE_PATH, DATA_DIR);
  if (cachedStore) {
    try {
      if (fs.existsSync(STORE_PATH)) {
        const diskMtime = fs.statSync(STORE_PATH).mtimeMs;
        if (diskMtime === cachedStoreMtimeMs) {
          return cachedStore;
        }
      } else {
        return cachedStore;
      }
    } catch {
      return cachedStore;
    }
  }
  try {
    const candidatePaths = [STORE_PATH, BACKUP_STORE_PATH];
    for (const candidatePath of candidatePaths) {
      if (!fs.existsSync(candidatePath)) continue;
      let stat: fs.Stats;
      let parsed: FleetStoreData;
      try {
        stat = fs.statSync(candidatePath);
        const raw = fs.readFileSync(candidatePath, 'utf8');
        parsed = JSON.parse(raw) as FleetStoreData;
      } catch {
        continue;
      }
      if (Array.isArray(parsed.vehicles) && parsed.vehicles.length > 0) {
        if (!parsed.alertConfig || typeof parsed.alertConfig !== 'object') {
          parsed.alertConfig = createDefaultAlertConfig();
        } else {
          const defaults = createDefaultAlertConfig();
          const savedMode = parsed.alertConfig.whatsappMode;
          const validMode: WhatsAppAlertMode =
            savedMode === 'meta_cloud' || savedMode === 'webhook' || savedMode === 'web_browser'
              ? savedMode
              : resolveEnvWhatsAppMode();
          parsed.alertConfig = {
            ...defaults,
            ...parsed.alertConfig,
            whatsappMode: validMode,
            whatsappSender: resolveWhatsAppSender(parsed.alertConfig.whatsappSender),
            whatsappNumbers: Array.isArray(parsed.alertConfig.whatsappNumbers)
              ? parsed.alertConfig.whatsappNumbers
              : [],
            emails: Array.isArray(parsed.alertConfig.emails) ? parsed.alertConfig.emails : [],
            documentTypes:
              Array.isArray(parsed.alertConfig.documentTypes) &&
              parsed.alertConfig.documentTypes.length > 0
                ? parsed.alertConfig.documentTypes
                : defaults.documentTypes,
          };
        }
        // Seed default fleet WhatsApp receiver (+918318032033) if list is empty
        if (parsed.alertConfig.whatsappNumbers.length === 0) {
          const seededWa = normalizeWhatsAppPhone(DEFAULT_WA_RECEIVER);
          if (seededWa) {
            parsed.alertConfig.whatsappNumbers = [
              {
                id: 'wa-owner-primary',
                label: 'Primary Fleet WhatsApp',
                phone: seededWa,
                enabled: true,
              },
            ];
          }
        }
        if (!parsed.expiryTrackers || typeof parsed.expiryTrackers !== 'object') {
          parsed.expiryTrackers = {};
        }
        if (!Array.isArray(parsed.alertLogs)) {
          parsed.alertLogs = [];
        }
        if (!parsed.registeredProfile || typeof parsed.registeredProfile !== 'object') {
          parsed.registeredProfile = createDefaultRegisteredProfile();
        } else {
          const defProf = createDefaultRegisteredProfile();
          parsed.registeredProfile = {
            companyName: parsed.registeredProfile.companyName || defProf.companyName,
            contactName: parsed.registeredProfile.contactName || defProf.contactName,
            email: parsed.registeredProfile.email || defProf.email,
            phone: parsed.registeredProfile.phone || defProf.phone,
            cityState: parsed.registeredProfile.cityState || defProf.cityState,
            updatedAt: parsed.registeredProfile.updatedAt || defProf.updatedAt,
          };
        }
        // Seed primary registered email (e.g. harjeetgs.hs@gmail.com) if no email recipients configured yet
        if (
          parsed.alertConfig.emails.length === 0 &&
          parsed.alertLogs.length === 0 &&
          parsed.registeredProfile.email
        ) {
          const seededEmail = normalizeEmailAddress(parsed.registeredProfile.email);
          if (seededEmail) {
            parsed.alertConfig.emails = [
              {
                id: 'em-owner-primary',
                label: parsed.registeredProfile.companyName || 'Primary Fleet Email',
                email: seededEmail,
                enabled: true,
              },
            ];
          }
        }
        if (parsed.legalConsent === undefined) {
          parsed.legalConsent = null;
        }
        const autoCheckRec = parsed.autoCheck as FleetStoreData['autoCheck'] & {
          allPortalsMigrated?: boolean;
        };
        if (autoCheckRec && !autoCheckRec.fetchProvider) {
          autoCheckRec.fetchProvider = 'echallan_app';
        }
        if (autoCheckRec && typeof autoCheckRec.autoPaymentSyncEnabled !== 'boolean') {
          autoCheckRec.autoPaymentSyncEnabled = true;
        }
        if (autoCheckRec && typeof autoCheckRec.paymentSyncIntervalMinutes !== 'number') {
          autoCheckRec.paymentSyncIntervalMinutes = 60;
        }
        let storeMutated = false;
        if (autoCheckRec && !autoCheckRec.allPortalsMigrated) {
          autoCheckRec.portalsEnabled = OFFICIAL_PORTALS.map((p) => p.id);
          autoCheckRec.allPortalsMigrated = true;
          storeMutated = true;
        }
        if (purgePermanentlyRemovedVehicles(parsed)) {
          storeMutated = true;
        }
        const ledgerReconciled = reconcilePaidLedger(parsed);
        if (ledgerReconciled || storeMutated) {
          saveStore(parsed);
        } else {
          cachedStore = parsed;
          cachedStoreMtimeMs = stat.mtimeMs;
        }
        return cachedStore || parsed;
      }
    }
  } catch {
    // Fall back to fresh initial store if both primary and backup files are unreadable
  }
  cachedStore = createInitialStore();
  saveStore(cachedStore);
  return cachedStore;
}

let storeRevision = 1;
const storeChangeListeners = new Set<(info: { revision: number; updatedAt: string }) => void>();

export function getStoreRevision(): number {
  return storeRevision;
}

export function subscribeStoreChanges(
  listener: (info: { revision: number; updatedAt: string }) => void,
): () => void {
  storeChangeListeners.add(listener);
  return () => {
    storeChangeListeners.delete(listener);
  };
}

export function saveStore(store: FleetStoreData): void {
  assertConfinedPath(STORE_PATH, DATA_DIR);
  assertConfinedPath(BACKUP_STORE_PATH, DATA_DIR);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Maintain a rolling verified backup of the previous on-disk store before overwriting
  try {
    if (fs.existsSync(STORE_PATH)) {
      const prevStat = fs.statSync(STORE_PATH);
      if (prevStat.size > 100) {
        fs.copyFileSync(STORE_PATH, BACKUP_STORE_PATH);
      }
    }
  } catch {
    // Do not block primary atomic save if backup copy fails
  }
  const tempPath = path.resolve(DATA_DIR, `fleet-store.${crypto.randomBytes(6).toString('hex')}.tmp`);
  assertConfinedPath(tempPath, DATA_DIR);
  fs.writeFileSync(tempPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tempPath, STORE_PATH);
  try {
    cachedStoreMtimeMs = fs.statSync(STORE_PATH).mtimeMs;
  } catch {
    cachedStoreMtimeMs = Date.now();
  }
  cachedStore = store;
  storeRevision += 1;
  const info = { revision: storeRevision, updatedAt: new Date().toISOString() };
  for (const listener of storeChangeListeners) {
    try {
      listener(info);
    } catch {
      // Never let a disconnected SSE subscriber break persistence
    }
  }
}

// Pool of realistic commercial fleet challans that an auto-check scan can uncover on subsequent runs
const DISCOVERABLE_POOL: Array<{
  challanNo: string;
  vehicleRegNo: string;
  portalId: PortalId;
  category: 'traffic' | 'rto' | 'overload' | 'court';
  offense: string;
  section: string;
  location: string;
  state: string;
  amount: number;
  status: ChallanStatus;
}> = [
  {
    challanNo: 'MP132601148902',
    vehicleRegNo: 'MP-13-H-9499',
    portalId: 'parivahan_echallan',
    category: 'traffic',
    offense: 'Overspeeding Commercial Goods Carrier (NH-52 Radar)',
    section: 'MV Act Sec 183(2)',
    location: 'Shajapur–Ujjain Highway Km 44',
    state: 'MP',
    amount: 2000,
    status: 'unpaid',
  },
  {
    challanNo: 'RJ092600884319',
    vehicleRegNo: 'RJ-09-GE-4099',
    portalId: 'rj_transport',
    category: 'overload',
    offense: 'Axle Load Excess at Electronic Weighbridge',
    section: 'MV Act Sec 194(1)',
    location: 'Chittorgarh–Kota NH-27 Checkpost',
    state: 'RJ',
    amount: 12000,
    status: 'unpaid',
  },
  {
    challanNo: 'NHAI2600994120',
    vehicleRegNo: 'MP-13-ZR-7845',
    portalId: 'nhai_highway',
    category: 'traffic',
    offense: 'Commercial Vehicle Driving Without Rear Underrun Protection Notice',
    section: 'CMVR Rule 124 / Sec 177',
    location: 'Ratlam–Mandsaur Corridor Toll',
    state: 'MP',
    amount: 1500,
    status: 'unpaid',
  },
  {
    challanNo: 'VCMP260092184',
    vehicleRegNo: 'MP-11-H-7699',
    portalId: 'virtual_courts',
    category: 'court',
    offense: 'Restricted Urban Hours Heavy Vehicle Entry (Court Summons)',
    section: 'MV Act Sec 115 / Sec 194',
    location: 'Dhar–Indore Bypass Intersection',
    state: 'MP',
    amount: 3000,
    status: 'court',
  },
  {
    challanNo: 'MH182600541908',
    vehicleRegNo: 'MP-13-H-9599',
    portalId: 'mh_mahatraffic',
    category: 'traffic',
    offense: 'Highway Speed Camera Violation on Mumbai–Agra Corridor (NH-52)',
    section: 'MV Act Sec 183(1)',
    location: 'Dhule–Malegaon Toll Corridor, Maharashtra',
    state: 'MH',
    amount: 2000,
    status: 'unpaid',
  },
  {
    challanNo: 'GJ052600772134',
    vehicleRegNo: 'RJ-09-GD-9799',
    portalId: 'gj_echallan',
    category: 'traffic',
    offense: 'Heavy Vehicle Lane Discipline Violation (NH-48 CCTV)',
    section: 'MV Act Sec 184',
    location: 'Bharuch–Surat NH-48 Highway, Gujarat',
    state: 'GJ',
    amount: 1500,
    status: 'unpaid',
  },
  {
    challanNo: 'UP802600319844',
    vehicleRegNo: 'MP-13-ZJ-5799',
    portalId: 'up_transport',
    category: 'overload',
    offense: 'Inter-State Commercial Corridor Speed & Load Check Notice',
    section: 'MV Act Sec 194(1)',
    location: 'Agra–Lucknow Expressway Checkpost, UP',
    state: 'UP',
    amount: 4000,
    status: 'unpaid',
  },
  {
    challanNo: 'TS092600614289',
    vehicleRegNo: 'RJ-09-GE-5099',
    portalId: 'ts_echallan',
    category: 'traffic',
    offense: 'Outer Ring Road Restricted Lane Camera Challan',
    section: 'MV Act Sec 177 / TS Police ITMS',
    location: 'Hyderabad Outer Ring Road (ORR), Telangana',
    state: 'TS',
    amount: 1035,
    status: 'unpaid',
  },
  {
    challanNo: 'DL2600894120',
    vehicleRegNo: 'MP-13-H-7199',
    portalId: 'dl_traffic',
    category: 'traffic',
    offense: 'Commercial No-Entry Timing Violation (ANPR Camera Notice)',
    section: 'MV Act Sec 115 / Sec 194',
    location: 'NH-48 Rajokri Border Entry, Delhi NCR',
    state: 'DL',
    amount: 5000,
    status: 'unpaid',
  },
];

async function queryIndianChallanEndpoint(
  vehicle: Vehicle,
): Promise<ChallanRecord[] | null> {
  const useIndianEnv = Boolean(process.env.INDIAN_ECHALLAN_API_URL?.trim());
  const apiUrl = (
    useIndianEnv
      ? process.env.INDIAN_ECHALLAN_API_URL
      : process.env.ECHALLAN_API_URL
  )?.trim();
  const apiKey = (
    useIndianEnv
      ? process.env.INDIAN_ECHALLAN_API_KEY
      : process.env.ECHALLAN_API_KEY
  )?.trim();

  if (!apiUrl || !isSafeHttpsEndpoint(apiUrl)) {
    return null;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Idempotency-Key': crypto.randomUUID(),
  };

  if (apiKey) {
    const headerName = (
      useIndianEnv
        ? process.env.INDIAN_ECHALLAN_API_HEADER || 'X-API-Key'
        : process.env.ECHALLAN_API_HEADER || 'Authorization'
    ).trim();
    const headerValue =
      headerName.toLowerCase() === 'authorization' && !apiKey.toLowerCase().startsWith('bearer ')
        ? `Bearer ${apiKey}`
        : apiKey;
    headers[headerName] = headerValue;
  }

  try {
    const cleanRc = vehicle.regNo.replace(/-/g, '');
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        rc_number: cleanRc,
        vehicle_number: cleanRc,
        id_number: cleanRc,
        chassis_number: vehicle.chassisNo,
        engine_number: vehicle.engineNo,
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!response.ok) return null;
    const payload = (await response.json()) as Record<string, unknown>;
    const dataObj = (payload.data && typeof payload.data === 'object' ? payload.data : {}) as Record<string, unknown>;
    const resultObj = (payload.result && typeof payload.result === 'object' ? payload.result : {}) as Record<string, unknown>;

    const rawList =
      (Array.isArray(dataObj.challan_details) && dataObj.challan_details) ||
      (Array.isArray(dataObj.challans) && dataObj.challans) ||
      (Array.isArray(dataObj.challan_data) && dataObj.challan_data) ||
      (Array.isArray(resultObj.challans) && resultObj.challans) ||
      (Array.isArray(payload.challans) && payload.challans) ||
      (Array.isArray(payload.results) && payload.results) ||
      [];

    if (!Array.isArray(rawList)) return [];

    return rawList
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .filter((item) => Boolean(item.challan_no || item.challan_number || item.challanNo || item.number))
      .map((item) => {
        const challanNo = String(item.challan_no || item.challan_number || item.challanNo || item.number).trim().toUpperCase().slice(0, 40);
        const rawDate = String(item.challan_date || item.challan_date_time || item.date || '');
        const issued = /^\d{4}-\d{2}-\d{2}/.test(rawDate)
          ? rawDate.slice(0, 10)
          : new Date().toISOString().slice(0, 10);
        const normalizedStatus = String(item.challan_status || item.status || '').toLowerCase();
        const status: ChallanStatus =
          normalizedStatus.includes('paid') || normalizedStatus.includes('disposed') || normalizedStatus.includes('settled')
            ? 'paid'
            : normalizedStatus.includes('court')
              ? 'court'
              : 'unpaid';
        const portalId: PortalId = status === 'court' ? 'virtual_courts' : 'parivahan_echallan';
        return {
          id: `chl-live-${crypto.randomBytes(5).toString('hex')}`,
          challanNo,
          vehicleRegNo: vehicle.regNo,
          portalId,
          portalName: getPortalShortName(portalId),
          category: status === 'court' ? 'court' : 'traffic',
          offense: String(
            item.offense_details || item.offence || item.violation || 'Traffic / RTO Violation',
          ).slice(0, 220),
          section: String(item.act || item.section || 'MV Act').slice(0, 60),
          location: String(item.challan_place || item.place || item.area || vehicle.rtoName).slice(0, 140),
          state: String(item.state || item.state_code || vehicle.stateCode).slice(0, 10),
          issuedDate: issued,
          dueDate: addDays(issued + 'T00:00:00.000Z', 30),
          amount: Math.max(0, Number(item.amount || item.fine_imposed || item.challan_amount) || 0),
          status,
          payUrl: getPortalPayUrl(portalId),
          source: 'auto_sync',
        };
      });
  } catch {
    return null;
  }
}

export function recordVehicleSyncError(
  rcNoOrRegNo: string,
  err: { code: string; httpStatus: number; message: string },
): FleetStoreData {
  const store = loadStore();
  const normalizedTarget = normalizeRcNo(rcNoOrRegNo);
  const nowIso = new Date().toISOString();
  let matched = false;

  store.vehicles = store.vehicles.map((v) => {
    if (normalizeRcNo(v.regNo) === normalizedTarget) {
      matched = true;
      return {
        ...v,
        lastSyncError: {
          code: err.code,
          httpStatus: err.httpStatus,
          message: err.message.slice(0, 220),
          at: nowIso,
        },
      };
    }
    return v;
  });

  if (matched) {
    saveStore(store);
  }
  return store;
}

function applyVahanVehicleDetailsInPlace(
  store: FleetStoreData,
  info: NormalizedVahanVehicleInfo,
  provider?: FetchProviderId,
): string | null {
  const normalizedTarget = normalizeRcNo(info.rcNo);
  const idx = store.vehicles.findIndex((v) => normalizeRcNo(v.regNo) === normalizedTarget);
  if (idx < 0) {
    return null;
  }

  const current = store.vehicles[idx];
  const nowIso = new Date().toISOString();
  const genericMake =
    !current.make ||
    current.make === 'Commercial Vehicle' ||
    current.make === 'Tata Commercial';

  const hasExistingVerifiedVltd = Boolean(
    current.vltd && current.vltd.status !== 'not_available',
  );
  const nextVltd: VltdStatusInfo | undefined = info.vltd
    ? {
        ...current.vltd,
        ...info.vltd,
        source: info.vltd.source || provider || 'echallan_app',
        checkedAt: nowIso,
      }
    : hasExistingVerifiedVltd
      ? current.vltd
      : {
          status: 'not_available',
          source: provider || 'echallan_app',
          checkedAt: nowIso,
          rawStatus: 'Not returned by Vahan RC API — verify on Vahan VLTD Portal',
        };

  const hasExistingVerifiedPermit = Boolean(
    current.rto.permitValidUpto && current.rto.permitValidUpto.trim(),
  );
  const nextPermitMeta: NationalPermitInfo | undefined = info.permitMeta
    ? {
        ...current.permitMeta,
        ...info.permitMeta,
        source: info.permitMeta.source || provider || 'echallan_app',
        checkedAt: nowIso,
      }
    : hasExistingVerifiedPermit && current.permitMeta
      ? current.permitMeta
      : !info.permitFieldPresentInPayload
        ? {
            ...current.permitMeta,
            source: provider || 'echallan_app',
            checkedAt: nowIso,
            rawStatus:
              provider === 'api_sathi'
                ? 'Not returned by API Sathi RC response — verify on Parivahan NP Portal'
                : 'Not included in eChallan.app RC API — use API Sathi Goods RC or Parivahan NP Portal',
          }
        : current.permitMeta;

  // Never let undefined rtoPatch fields overwrite existing saved dates (e.g. permitValidUpto when eChallan.app omits permit keys)
  const mergedRto: RtoComplianceDates = {
    fitnessValidUpto:
      info.rtoPatch.fitnessValidUpto !== undefined
        ? info.rtoPatch.fitnessValidUpto
        : current.rto.fitnessValidUpto,
    taxValidUpto:
      info.rtoPatch.taxValidUpto !== undefined
        ? info.rtoPatch.taxValidUpto
        : current.rto.taxValidUpto,
    permitValidUpto:
      info.rtoPatch.permitValidUpto !== undefined
        ? info.rtoPatch.permitValidUpto
        : current.rto.permitValidUpto,
    insuranceValidUpto:
      info.rtoPatch.insuranceValidUpto !== undefined
        ? info.rtoPatch.insuranceValidUpto
        : current.rto.insuranceValidUpto,
    pucValidUpto:
      info.rtoPatch.pucValidUpto !== undefined
        ? info.rtoPatch.pucValidUpto
        : current.rto.pucValidUpto,
  };

  const updated: Vehicle = {
    ...current,
    chassisNo: current.chassisNo || info.chassisNo || '',
    engineNo: current.engineNo || info.engineNo || '',
    regDate:
      current.regDate && current.regDate !== '—'
        ? current.regDate
        : info.regDate || current.regDate,
    make: genericMake && info.make ? info.make : current.make,
    rtoName: current.rtoName || info.rtoName || current.rtoName,
    rtoSyncedAt: nowIso,
    lastSyncProvider: provider || current.lastSyncProvider,
    rto: mergedRto,
    permitMeta: nextPermitMeta,
    vltd: nextVltd,
  };

  store.vehicles[idx] = updated;
  return updated.regNo;
}

export function applyVahanVehicleDetails(
  info: NormalizedVahanVehicleInfo,
  provider?: FetchProviderId,
): {
  store: FleetStoreData;
  matchedVehicleRegNo: string | null;
} {
  const store = loadStore();
  const matchedVehicleRegNo = applyVahanVehicleDetailsInPlace(store, info, provider);
  if (!matchedVehicleRegNo) {
    return { store, matchedVehicleRegNo: null };
  }

  store.expiryTrackers = pruneRenewedTrackers(
    store.vehicles,
    store.alertConfig,
    store.expiryTrackers,
  );
  saveStore(store);
  return { store, matchedVehicleRegNo };
}

export async function syncVehiclesCompliance(options: {
  regNos?: string[];
  provider?: FetchProviderId;
  refresh?: boolean;
}): Promise<{
  store: FleetStoreData;
  provider: FetchProviderId;
  updatedCount: number;
  failedCount: number;
  permitFoundCount: number;
  permitMissingFromProviderCount: number;
  stoppedReason: string | null;
  stoppedMessage: string | null;
  results: Array<{
    regNo: string;
    ok: boolean;
    rto?: RtoComplianceDates;
    permitFound?: boolean;
    error?: string;
  }>;
}> {
  const store = loadStore();
  const provider: FetchProviderId = options.provider || getSelectedFetchProvider(store);

  if (provider === 'api_sathi' && !isApiSathiConfigured()) {
    return {
      store,
      provider,
      updatedCount: 0,
      failedCount: 0,
      permitFoundCount: 0,
      permitMissingFromProviderCount: 0,
      stoppedReason: 'API_KEY_NOT_CONFIGURED',
      stoppedMessage:
        'APISATHI_API_KEY is not configured in Settings -> Secrets. Add APISATHI_API_KEY or switch fetch provider to eChallan.app.',
      results: [],
    };
  }
  if (provider === 'echallan_app' && !isEchallanAppConfigured()) {
    return {
      store,
      provider,
      updatedCount: 0,
      failedCount: 0,
      permitFoundCount: 0,
      permitMissingFromProviderCount: 0,
      stoppedReason: 'API_KEY_NOT_CONFIGURED',
      stoppedMessage:
        'ECHALLAN_API_KEY is not configured in Settings -> Secrets. Add ECHALLAN_API_KEY or switch fetch provider to API Sathi.',
      results: [],
    };
  }

  const regSet =
    options.regNos && options.regNos.length > 0
      ? new Set(options.regNos.map((r) => r.trim().toUpperCase()))
      : null;

  const targets = regSet
    ? store.vehicles.filter((v) => regSet.has(v.regNo.toUpperCase()))
    : store.vehicles;

  const client =
    provider === 'api_sathi' ? new ApiSathiClient() : new EchallanAppClient();

  let updatedCount = 0;
  let failedCount = 0;
  let permitFoundCount = 0;
  let permitMissingFromProviderCount = 0;
  let stoppedReason: string | null = null;
  let stoppedMessage: string | null = null;
  const results: Array<{
    regNo: string;
    ok: boolean;
    rto?: RtoComplianceDates;
    permitFound?: boolean;
    error?: string;
  }> = [];

  const refresh = options.refresh !== undefined ? options.refresh : true;

  for (const vehicle of targets) {
    try {
      const info = await client.getVehicleDetails(vehicle.regNo, refresh);

      if (info.rtoPatch.permitValidUpto) {
        permitFoundCount += 1;
      } else if (!info.permitFieldPresentInPayload) {
        permitMissingFromProviderCount += 1;
      }

      applyVahanVehicleDetailsInPlace(store, info, provider);
      const updatedVehicle = store.vehicles.find(
        (v) => v.regNo.toUpperCase() === vehicle.regNo.toUpperCase(),
      );
      updatedCount += 1;
      results.push({
        regNo: vehicle.regNo,
        ok: true,
        rto: updatedVehicle?.rto,
        permitFound: Boolean(info.rtoPatch.permitValidUpto),
      });
      store.expiryTrackers = pruneRenewedTrackers(
        store.vehicles,
        store.alertConfig,
        store.expiryTrackers,
      );
      saveStore(store);
    } catch (err) {
      failedCount += 1;
      const errMsg =
        err instanceof Error ? err.message : 'Unable to fetch vehicle compliance from portal.';
      results.push({ regNo: vehicle.regNo, ok: false, error: errMsg });
      if (err instanceof EchallanAppError && (err.isAdminAlert || err.httpStatus === 429)) {
        stoppedReason = err.code;
        stoppedMessage = err.message;
        break;
      }
    }
  }

  if (updatedCount > 0) {
    const syncStamp = new Date().toISOString();
    store.autoCheck.lastRunAt = syncStamp;
    const log: ScanLogEntry = {
      id: `scan-${crypto.randomBytes(4).toString('hex')}`,
      ranAt: syncStamp,
      vehiclesScanned: updatedCount,
      portalsChecked: ['vahan_rto'],
      newChallansFound: 0,
      rtoUpdated: updatedCount,
      mode: 'live',
      trigger: 'manual',
    };
    store.scanLogs = [log, ...store.scanLogs].slice(0, 30);
    saveStore(store);
  }

  return {
    store,
    provider,
    updatedCount,
    failedCount,
    permitFoundCount,
    permitMissingFromProviderCount,
    stoppedReason,
    stoppedMessage,
    results,
  };
}

function resolveDedicatedNationalPermitConfig(): { url: string; key: string; header: string } | null {
  const rawUrl = (process.env.NATIONAL_PERMIT_API_URL || process.env.VAHAN_NP_API_URL || '').trim();
  if (!rawUrl || !isSafePublicHttpsUrl(rawUrl)) return null;
  const key = (process.env.NATIONAL_PERMIT_API_KEY || process.env.VAHAN_NP_API_KEY || '').trim();
  const header = (process.env.NATIONAL_PERMIT_API_HEADER || 'X-API-Key').trim() || 'X-API-Key';
  return { url: rawUrl, key, header };
}

export async function syncVehiclesNationalPermit(options: {
  regNos?: string[];
  provider?: FetchProviderId;
}): Promise<{
  store: FleetStoreData;
  providerUsed: string;
  updatedCount: number;
  foundCount: number;
  notAvailableCount: number;
  failedCount: number;
  stoppedReason: string | null;
  stoppedMessage: string | null;
  results: Array<{
    regNo: string;
    ok: boolean;
    permitValidUpto?: string;
    permitNumber?: string;
    foundInPortal?: boolean;
    error?: string;
  }>;
}> {
  const store = loadStore();
  const dedicatedCfg = resolveDedicatedNationalPermitConfig();
  const preferApiSathi = options.provider === 'api_sathi' || isApiSathiConfigured();
  const providerUsed = dedicatedCfg
    ? 'dedicated_np_api'
    : preferApiSathi && isApiSathiConfigured()
      ? 'api_sathi'
      : 'echallan_app';

  if (!dedicatedCfg && providerUsed === 'api_sathi' && !isApiSathiConfigured()) {
    return {
      store,
      providerUsed,
      updatedCount: 0,
      foundCount: 0,
      notAvailableCount: 0,
      failedCount: 0,
      stoppedReason: 'API_KEY_NOT_CONFIGURED',
      stoppedMessage: 'Configure APISATHI_API_KEY (for Goods Vehicle RC) or NATIONAL_PERMIT_API_URL in Settings -> Secrets.',
      results: [],
    };
  }
  if (!dedicatedCfg && providerUsed === 'echallan_app' && !isEchallanAppConfigured()) {
    return {
      store,
      providerUsed,
      updatedCount: 0,
      foundCount: 0,
      notAvailableCount: 0,
      failedCount: 0,
      stoppedReason: 'API_KEY_NOT_CONFIGURED',
      stoppedMessage: 'Configure APISATHI_API_KEY or ECHALLAN_API_KEY in Settings -> Secrets.',
      results: [],
    };
  }

  const regSet =
    options.regNos && options.regNos.length > 0
      ? new Set(options.regNos.map((r) => r.trim().toUpperCase()))
      : null;

  const targets = regSet
    ? store.vehicles.filter((v) => regSet.has(v.regNo.toUpperCase()))
    : store.vehicles;

  const apiSathiClient = isApiSathiConfigured() ? new ApiSathiClient({ timeoutMs: 45_000 }) : null;
  const echallanClient = isEchallanAppConfigured() ? new EchallanAppClient() : null;

  let updatedCount = 0;
  let foundCount = 0;
  let notAvailableCount = 0;
  let failedCount = 0;
  let stoppedReason: string | null = null;
  let stoppedMessage: string | null = null;
  const results: Array<{
    regNo: string;
    ok: boolean;
    permitValidUpto?: string;
    permitNumber?: string;
    foundInPortal?: boolean;
    error?: string;
  }> = [];

  for (const vehicle of targets) {
    const normalizedRc = normalizeRcNo(vehicle.regNo);
    try {
      let validUpto: string | undefined;
      let permitMeta: NationalPermitInfo | undefined;
      let hasPermitField = false;

      if (dedicatedCfg) {
        const headers: Record<string, string> = {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        };
        if (dedicatedCfg.key) {
          headers[dedicatedCfg.header] = dedicatedCfg.key;
        }
        const resp = await fetch(dedicatedCfg.url, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            rc_number: normalizedRc,
            rc_no: normalizedRc,
            vehicle_number: normalizedRc,
            chassis_last5: vehicle.chassisNo ? vehicle.chassisNo.slice(-5) : undefined,
          }),
          signal: AbortSignal.timeout(16_000),
        });
        if (!resp.ok) {
          throw new EchallanAppError({
            code: resp.status >= 500 ? 'PROVIDER_UNAVAILABLE' : 'API_ERROR',
            message: `National Permit API returned HTTP ${resp.status}.`,
            httpStatus: resp.status,
          });
        }
        const payload = (await resp.json()) as Record<string, unknown>;
        const extracted = extractNationalPermitFromPayload(payload, 'dedicated_np_api');
        validUpto = extracted.validUpto;
        permitMeta = extracted.permitMeta;
        hasPermitField = extracted.hasPermitField;
      } else if (providerUsed === 'api_sathi' && apiSathiClient) {
        const info = await apiSathiClient.getNationalPermitDetails(vehicle.regNo);
        validUpto = info.rtoPatch.permitValidUpto;
        permitMeta = info.permitMeta;
        hasPermitField = Boolean(info.permitFieldPresentInPayload);
        // Also merge any other RC dates returned
        applyVahanVehicleDetailsInPlace(store, info, 'api_sathi');
      } else if (echallanClient) {
        const info = await echallanClient.getVehicleDetails(vehicle.regNo, false);
        validUpto = info.rtoPatch.permitValidUpto;
        permitMeta = info.permitMeta;
        hasPermitField = Boolean(info.permitFieldPresentInPayload);
        applyVahanVehicleDetailsInPlace(store, info, 'echallan_app');
      }

      const idx = store.vehicles.findIndex((v) => v.regNo.toUpperCase() === vehicle.regNo.toUpperCase());
      if (idx >= 0) {
        const current = store.vehicles[idx];
        const nowIso = new Date().toISOString();
        if (validUpto) {
          foundCount += 1;
          store.vehicles[idx] = {
            ...current,
            rtoSyncedAt: nowIso,
            rto: {
              ...current.rto,
              permitValidUpto: validUpto,
            },
            permitMeta: {
              ...current.permitMeta,
              ...permitMeta,
              validUpto,
              source: permitMeta?.source || providerUsed,
              checkedAt: nowIso,
            },
          };
        } else {
          notAvailableCount += 1;
          store.vehicles[idx] = {
            ...current,
            permitMeta: {
              ...current.permitMeta,
              ...(permitMeta || {}),
              source: providerUsed,
              checkedAt: nowIso,
              rawStatus: hasPermitField
                ? 'No active National Permit returned on Vahan RC'
                : 'Not returned by RC API — verify directly on Parivahan National Permit Portal',
            },
          };
        }
        updatedCount += 1;
        results.push({
          regNo: vehicle.regNo,
          ok: true,
          permitValidUpto: validUpto || store.vehicles[idx].rto.permitValidUpto,
          permitNumber: store.vehicles[idx].permitMeta?.permitNumber,
          foundInPortal: Boolean(validUpto),
        });
      }
      saveStore(store);
    } catch (err) {
      failedCount += 1;
      const errMsg =
        err instanceof Error ? err.message : 'Unable to fetch National Permit from portal.';
      results.push({ regNo: vehicle.regNo, ok: false, error: errMsg });
      if (
        err instanceof EchallanAppError &&
        (err.isAdminAlert ||
          err.httpStatus === 429 ||
          err.code === 'TIMEOUT' ||
          err.code === 'PROVIDER_UNAVAILABLE')
      ) {
        stoppedReason = err.code;
        stoppedMessage = err.message;
        break;
      }
    }
  }

  if (foundCount > 0) {
    store.expiryTrackers = pruneRenewedTrackers(
      store.vehicles,
      store.alertConfig,
      store.expiryTrackers,
    );
    store.autoCheck.lastRunAt = new Date().toISOString();
    saveStore(store);
  }

  return {
    store,
    providerUsed,
    updatedCount,
    foundCount,
    notAvailableCount,
    failedCount,
    stoppedReason,
    stoppedMessage,
    results,
  };
}

export async function syncVehiclesVltd(options: {
  regNos?: string[];
  provider?: FetchProviderId;
  refresh?: boolean;
}): Promise<{
  store: FleetStoreData;
  provider: FetchProviderId;
  dedicatedVltdConfigured: boolean;
  updatedCount: number;
  foundCount: number;
  notAvailableCount: number;
  failedCount: number;
  stoppedReason: string | null;
  stoppedMessage: string | null;
  results: Array<{
    regNo: string;
    ok: boolean;
    vltd?: VltdStatusInfo;
    foundInPortal?: boolean;
    error?: string;
  }>;
}> {
  const store = loadStore();
  const provider: FetchProviderId = options.provider || getSelectedFetchProvider(store);
  const dedicatedVltdConfigured = isDedicatedVltdApiConfigured();

  if (
    !dedicatedVltdConfigured &&
    provider === 'api_sathi' &&
    !isApiSathiConfigured()
  ) {
    return {
      store,
      provider,
      dedicatedVltdConfigured,
      updatedCount: 0,
      foundCount: 0,
      notAvailableCount: 0,
      failedCount: 0,
      stoppedReason: 'API_KEY_NOT_CONFIGURED',
      stoppedMessage:
        'APISATHI_API_KEY is not configured in Settings -> Secrets. Add APISATHI_API_KEY, configure VLTD_API_URL, or switch to eChallan.app.',
      results: [],
    };
  }
  if (
    !dedicatedVltdConfigured &&
    provider === 'echallan_app' &&
    !isEchallanAppConfigured()
  ) {
    return {
      store,
      provider,
      dedicatedVltdConfigured,
      updatedCount: 0,
      foundCount: 0,
      notAvailableCount: 0,
      failedCount: 0,
      stoppedReason: 'API_KEY_NOT_CONFIGURED',
      stoppedMessage:
        'ECHALLAN_API_KEY is not configured in Settings -> Secrets. Add ECHALLAN_API_KEY or configure VLTD_API_URL.',
      results: [],
    };
  }

  const regSet =
    options.regNos && options.regNos.length > 0
      ? new Set(options.regNos.map((r) => r.trim().toUpperCase()))
      : null;

  const targets = regSet
    ? store.vehicles.filter((v) => regSet.has(v.regNo.toUpperCase()))
    : store.vehicles;

  let updatedCount = 0;
  let foundCount = 0;
  let notAvailableCount = 0;
  let failedCount = 0;
  let stoppedReason: string | null = null;
  let stoppedMessage: string | null = null;
  const results: Array<{
    regNo: string;
    ok: boolean;
    vltd?: VltdStatusInfo;
    foundInPortal?: boolean;
    error?: string;
  }> = [];

  for (const vehicle of targets) {
    try {
      const fetched = await fetchVltdStatusFromPortal(vehicle.regNo, {
        provider,
        refresh: options.refresh,
      });

      if (fetched.vehicleInfo) {
        applyVahanVehicleDetailsInPlace(store, fetched.vehicleInfo, provider);
      }

      const idx = store.vehicles.findIndex(
        (v) => v.regNo.toUpperCase() === vehicle.regNo.toUpperCase(),
      );
      if (idx >= 0) {
        const current = store.vehicles[idx];
        const hasVerifiedManual = Boolean(
          current.vltd && current.vltd.status !== 'not_available',
        );
        const mergedVltd: VltdStatusInfo = fetched.foundInPortal
          ? {
              ...current.vltd,
              ...fetched.vltd,
              checkedAt: fetched.vltd.checkedAt || new Date().toISOString(),
            }
          : hasVerifiedManual
            ? {
                ...current.vltd!,
                checkedAt: fetched.vltd.checkedAt || new Date().toISOString(),
              }
            : fetched.vltd;

        store.vehicles[idx] = {
          ...current,
          vltd: mergedVltd,
        };
        updatedCount += 1;
        if (fetched.foundInPortal) foundCount += 1;
        else notAvailableCount += 1;

        results.push({
          regNo: vehicle.regNo,
          ok: true,
          vltd: mergedVltd,
          foundInPortal: fetched.foundInPortal,
        });
        saveStore(store);
      }
    } catch (err) {
      failedCount += 1;
      const errMsg =
        err instanceof Error ? err.message : 'Unable to fetch VLTD status from portal.';
      results.push({ regNo: vehicle.regNo, ok: false, error: errMsg });
      if (err instanceof EchallanAppError && (err.isAdminAlert || err.httpStatus === 429)) {
        stoppedReason = err.code;
        stoppedMessage = err.message;
        break;
      }
    }
  }

  if (updatedCount > 0) {
    const syncStamp = new Date().toISOString();
    store.autoCheck.lastRunAt = syncStamp;
    const log: ScanLogEntry = {
      id: `scan-${crypto.randomBytes(4).toString('hex')}`,
      ranAt: syncStamp,
      vehiclesScanned: updatedCount,
      portalsChecked: ['vahan_rto'],
      newChallansFound: 0,
      rtoUpdated: updatedCount,
      mode: 'live',
      trigger: 'manual',
    };
    store.scanLogs = [log, ...store.scanLogs].slice(0, 30);
    saveStore(store);
  }

  return {
    store,
    provider,
    dedicatedVltdConfigured,
    updatedCount,
    foundCount,
    notAvailableCount,
    failedCount,
    stoppedReason,
    stoppedMessage,
    results,
  };
}

export function restoreNewerClientSnapshot(input: {
  lastRunAt?: string | null;
  vehicles?: Array<{
    regNo: string;
    rto?: Partial<RtoComplianceDates>;
    rtoSyncedAt?: string | null;
    liveSyncedAt?: string | null;
    lastCheckedAt?: string | null;
    vltd?: VltdStatusInfo;
  }>;
  challans?: ChallanRecord[];
  payments?: PaymentTransaction[];
}): {
  store: FleetStoreData;
  restoredVehicles: number;
  restoredChallans: number;
  restoredPayments: number;
} {
  const store = loadStore();
  let restoredVehicles = 0;
  let restoredChallans = 0;
  let restoredPayments = 0;

  const toMs = (iso?: string | null): number => {
    if (!iso || typeof iso !== 'string') return 0;
    const m = Date.parse(iso);
    return Number.isFinite(m) ? m : 0;
  };

  if (Array.isArray(input.vehicles)) {
    const byReg = new Map<string, number>();
    store.vehicles.forEach((v, idx) => byReg.set(v.regNo.toUpperCase(), idx));

    for (const snap of input.vehicles) {
      if (!snap || typeof snap.regNo !== 'string') continue;
      const idx = byReg.get(snap.regNo.trim().toUpperCase());
      if (idx === undefined) continue;
      const cur = store.vehicles[idx];
      let changed = false;
      const next: Vehicle = { ...cur };

      if (snap.rto && snap.rtoSyncedAt && toMs(snap.rtoSyncedAt) > toMs(cur.rtoSyncedAt)) {
        next.rto = { ...cur.rto, ...snap.rto };
        next.rtoSyncedAt = snap.rtoSyncedAt;
        changed = true;
      }
      if (snap.liveSyncedAt && toMs(snap.liveSyncedAt) > toMs(cur.liveSyncedAt)) {
        next.liveSyncedAt = snap.liveSyncedAt;
        changed = true;
      }
      if (snap.lastCheckedAt && toMs(snap.lastCheckedAt) > toMs(cur.lastCheckedAt)) {
        next.lastCheckedAt = snap.lastCheckedAt;
        changed = true;
      }
      if (
        snap.vltd &&
        typeof snap.vltd === 'object' &&
        (toMs(snap.vltd.checkedAt) > toMs(cur.vltd?.checkedAt) ||
          (!cur.vltd && snap.vltd.status !== 'not_available'))
      ) {
        next.vltd = { ...cur.vltd, ...snap.vltd };
        changed = true;
      }

      if (changed) {
        store.vehicles[idx] = next;
        restoredVehicles += 1;
      }
    }
  }

  if (Array.isArray(input.challans)) {
    const existingByNo = new Map<string, number>();
    store.challans.forEach((c, idx) => existingByNo.set(c.challanNo.toUpperCase(), idx));
    const addedChallans: ChallanRecord[] = [];
    const addedKeys = new Set<string>();
    for (const ch of input.challans) {
      if (!ch || typeof ch.challanNo !== 'string' || !ch.challanNo.trim()) continue;
      const key = ch.challanNo.trim().toUpperCase();
      const idx = existingByNo.get(key);
      if (idx === undefined) {
        if (!addedKeys.has(key)) {
          addedChallans.push(ch);
          addedKeys.add(key);
          restoredChallans += 1;
        }
      } else {
        const cur = store.challans[idx];
        if (cur.status !== 'paid' && ch.status === 'paid') {
          store.challans[idx] = {
            ...cur,
            status: 'paid',
            challanType: 'Paid',
            paymentRef: ch.paymentRef || cur.paymentRef,
            paymentMode: ch.paymentMode || cur.paymentMode,
            paidAt: ch.paidAt || cur.paidAt || new Date().toISOString(),
          };
          restoredChallans += 1;
        }
      }
    }
    if (addedChallans.length > 0) {
      store.challans = [...addedChallans, ...store.challans];
    }
  }

  if (Array.isArray(input.payments)) {
    const existingPayIds = new Set(store.payments.map((p) => p.id));
    for (const pay of input.payments) {
      if (!pay || typeof pay.id !== 'string' || existingPayIds.has(pay.id)) continue;
      store.payments.unshift(pay);
      existingPayIds.add(pay.id);
      restoredPayments += 1;
    }
  }

  const lastRunUpdated = toMs(input.lastRunAt) > toMs(store.autoCheck.lastRunAt);
  if (lastRunUpdated && input.lastRunAt) {
    store.autoCheck.lastRunAt = input.lastRunAt;
  }

  if (restoredVehicles > 0 || restoredChallans > 0 || restoredPayments > 0 || lastRunUpdated) {
    purgePermanentlyRemovedVehicles(store);
    store.expiryTrackers = pruneRenewedTrackers(
      store.vehicles,
      store.alertConfig,
      store.expiryTrackers,
    );
    saveStore(store);
  }

  return {
    store,
    restoredVehicles,
    restoredChallans,
    restoredPayments,
  };
}

export interface NewlyPaidChallanEvent {
  challanId: string;
  challanNo: string;
  vehicleRegNo: string;
  amount: number;
  paidAt: string;
  paymentRef: string;
  reason: 'portal_disposed' | 'cleared_from_live_pending';
}

function autoRecordPortalPaidTransaction(
  store: FleetStoreData,
  challan: ChallanRecord,
  options: {
    providerLabel: string;
    paidAt?: string;
    paymentRef?: string;
    reason: 'portal_disposed' | 'cleared_from_live_pending';
  },
): { challan: ChallanRecord; payment: PaymentTransaction | null } {
  const nowIso = new Date().toISOString();
  const paidAt = options.paidAt || challan.paidAt || nowIso;
  const safeTail = challan.challanNo.replace(/[^A-Z0-9]/gi, '').slice(-8) || 'PORTAL';
  const dateStamp = paidAt.slice(0, 10).replace(/-/g, '');
  const paymentRef =
    options.paymentRef ||
    challan.paymentRef ||
    `PORTAL-PAID-${safeTail}-${dateStamp}`;
  const settledAmount =
    typeof challan.echallanPrice === 'number' && challan.echallanPrice > 0
      ? challan.echallanPrice
      : challan.amount;

  const updatedChallan: ChallanRecord = {
    ...challan,
    status: 'paid',
    challanType: 'Paid',
    receiptReported: false,
    paidAt,
    paymentRef,
    paymentMode: challan.paymentMode || 'Parivahan e-Challan Gateway',
    remarks:
      options.reason === 'cleared_from_live_pending'
        ? `Auto-updated Paid: cleared from live portal pending queue (${options.providerLabel})`
        : `Auto-updated Paid: verified Disposed/Paid on portal (${options.providerLabel})`,
  };

  const upperNo = challan.challanNo.trim().toUpperCase();
  const alreadyHasPayment = store.payments.some(
    (p) =>
      p.challanIds.includes(challan.id) ||
      p.challanNumbers.some((n) => n.trim().toUpperCase() === upperNo),
  );

  if (alreadyHasPayment) {
    return { challan: updatedChallan, payment: null };
  }

  const tx: PaymentTransaction = {
    id: `pay-auto-${crypto.randomBytes(5).toString('hex')}`,
    receiptNo: `RCP-${dateStamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    challanIds: [challan.id],
    challanNumbers: [challan.challanNo],
    vehicleRegNos: [challan.vehicleRegNo],
    totalAmount: Math.max(0, Math.round(settledAmount)),
    mode: 'Parivahan e-Challan Gateway',
    portalName: challan.portalName || getPortalShortName(challan.portalId),
    referenceNo: paymentRef,
    paidAt,
    remarks:
      options.reason === 'cleared_from_live_pending'
        ? `Auto-reconciled from portal (${options.providerLabel}): challan cleared from pending queue`
        : `Auto-reconciled from portal (${options.providerLabel}): portal reported Paid/Disposed`,
  };

  store.payments.unshift(tx);
  return { challan: updatedChallan, payment: tx };
}

export function reconcileVehiclePortalPaymentStatus(
  store: FleetStoreData,
  vehicleRegNo: string,
  liveItems: NormalizedEchallanAppItem[],
  options: {
    providerLabel: string;
    allowMissingClearance: boolean;
  },
): NewlyPaidChallanEvent[] {
  const cleanReg = vehicleRegNo.trim().toUpperCase();
  const newlyPaid: NewlyPaidChallanEvent[] = [];
  const liveByNo = new Map<string, NormalizedEchallanAppItem>();
  for (const item of liveItems) {
    const key = item.challanNo.trim().toUpperCase();
    if (key) liveByNo.set(key, item);
  }

  for (let i = 0; i < store.challans.length; i += 1) {
    const existing = store.challans[i];
    if (existing.vehicleRegNo.trim().toUpperCase() !== cleanReg) continue;
    if (existing.status === 'paid') continue;

    const key = existing.challanNo.trim().toUpperCase();
    const matchedLive = liveByNo.get(key);

    // Case 1: Portal explicitly reported this challan as Paid / Disposed / Receipt Issued
    if (matchedLive && matchedLive.status === 'paid') {
      const reconciled = autoRecordPortalPaidTransaction(store, existing, {
        providerLabel: options.providerLabel,
        paidAt: matchedLive.paidAt,
        paymentRef: matchedLive.paymentRef,
        reason: 'portal_disposed',
      });
      store.challans[i] = reconciled.challan;
      newlyPaid.push({
        challanId: reconciled.challan.id,
        challanNo: reconciled.challan.challanNo,
        vehicleRegNo: reconciled.challan.vehicleRegNo,
        amount:
          typeof reconciled.challan.echallanPrice === 'number' && reconciled.challan.echallanPrice > 0
            ? reconciled.challan.echallanPrice
            : reconciled.challan.amount,
        paidAt: reconciled.challan.paidAt || new Date().toISOString(),
        paymentRef: reconciled.challan.paymentRef || '',
        reason: 'portal_disposed',
      });
      continue;
    }

    // Case 2: Fresh live portal refresh (not cached, not unavailable) no longer lists a previously synced unpaid/court challan
    if (
      options.allowMissingClearance &&
      !matchedLive &&
      existing.source === 'auto_sync' &&
      (existing.status === 'unpaid' || existing.status === 'court')
    ) {
      const reconciled = autoRecordPortalPaidTransaction(store, existing, {
        providerLabel: options.providerLabel,
        reason: 'cleared_from_live_pending',
      });
      store.challans[i] = reconciled.challan;
      newlyPaid.push({
        challanId: reconciled.challan.id,
        challanNo: reconciled.challan.challanNo,
        vehicleRegNo: reconciled.challan.vehicleRegNo,
        amount:
          typeof reconciled.challan.echallanPrice === 'number' && reconciled.challan.echallanPrice > 0
            ? reconciled.challan.echallanPrice
            : reconciled.challan.amount,
        paidAt: reconciled.challan.paidAt || new Date().toISOString(),
        paymentRef: reconciled.challan.paymentRef || '',
        reason: 'cleared_from_live_pending',
      });
    }
  }

  return newlyPaid;
}

export function syncVehicleFromEchallanApp(input: {
  rcNo: string;
  vehicleRegNo?: string;
  challans: NormalizedEchallanAppItem[];
  provider?: FetchProviderId;
  freshLive?: boolean;
  storedSource?: boolean;
  providerUnavailable?: boolean;
}): {
  store: FleetStoreData;
  matchedVehicleRegNo: string | null;
  addedCount: number;
  updatedCount: number;
  newlyPaidCount: number;
  newlyPaidChallans: NewlyPaidChallanEvent[];
} {
  const store = loadStore();
  const normalizedTarget = normalizeRcNo(input.vehicleRegNo || input.rcNo);
  const vehicle = store.vehicles.find((v) => normalizeRcNo(v.regNo) === normalizedTarget);
  if (!vehicle) {
    return {
      store,
      matchedVehicleRegNo: null,
      addedCount: 0,
      updatedCount: 0,
      newlyPaidCount: 0,
      newlyPaidChallans: [],
    };
  }

  const provider: FetchProviderId = input.provider === 'api_sathi' ? 'api_sathi' : 'echallan_app';
  const note =
    provider === 'api_sathi'
      ? 'Verified via API Sathi'
      : 'Verified via eChallan.app (VahanFin)';

  const nowIso = new Date().toISOString();
  const cleanReg = vehicle.regNo.toUpperCase();

  // Remove seeded sample challans for this vehicle once real live data is synced (never delete locally paid challans)
  store.challans = store.challans.filter(
    (c) =>
      !(
        c.vehicleRegNo.toUpperCase() === cleanReg &&
        (c.id.startsWith('chl-seed-') || c.id.startsWith('chl-sync-')) &&
        !isChallanPaidLocked(c, store.payments)
      ),
  );

  // Reconcile newly paid challans BEFORE overwriting existing statuses so transitions are captured & logged in payments
  const allowMissingClearance = Boolean(
    input.freshLive && !input.storedSource && !input.providerUnavailable,
  );
  const newlyPaidChallans = reconcileVehiclePortalPaymentStatus(
    store,
    vehicle.regNo,
    input.challans,
    {
      providerLabel: note,
      allowMissingClearance,
    },
  );

  let addedCount = 0;
  let updatedCount = 0;

  for (const item of input.challans) {
    const cleanNo = item.challanNo.trim().toUpperCase();
    if (!cleanNo) continue;
    const portalId = VALID_PORTALS.has(item.portalId) ? item.portalId : 'parivahan_echallan';
    const existingIdx = store.challans.findIndex(
      (c) =>
        c.vehicleRegNo.toUpperCase() === cleanReg &&
        c.challanNo.toUpperCase() === cleanNo,
    );

    if (existingIdx >= 0) {
      const existing = store.challans[existingIdx];
      store.challans[existingIdx] = preservePaidChallanOnSync(
        existing,
        {
          ...existing,
          portalId,
          portalName: getPortalShortName(portalId),
          payUrl: getPortalPayUrl(portalId),
          category: item.category,
          offense: item.offense || existing.offense,
          section: item.section || existing.section,
          location: item.location || existing.location,
          issuedDate: item.issuedDate || existing.issuedDate,
          dueDate: item.dueDate || existing.dueDate,
          amount: item.amount > 0 ? item.amount : existing.amount,
          echallanPrice: item.echallanPrice ?? existing.echallanPrice,
          discountAmount: item.discountAmount ?? existing.discountAmount,
          discountPercent: item.discountPercent ?? existing.discountPercent,
          challanType: item.challanType ?? existing.challanType,
          receiptReported: item.receiptReported ?? existing.receiptReported,
          paymentRef: existing.paymentRef || item.paymentRef,
          paidAt: existing.paidAt || item.paidAt,
          status: item.status,
          remarks: note,
          source: 'auto_sync',
        },
        store.payments,
      );
      updatedCount += 1;
    } else {
      const created: ChallanRecord = {
        id: `chl-ec-${crypto.randomBytes(5).toString('hex')}`,
        challanNo: cleanNo,
        vehicleRegNo: vehicle.regNo,
        portalId,
        portalName: getPortalShortName(portalId),
        category: item.category,
        offense: item.offense,
        section: item.section,
        location: item.location || vehicle.rtoName,
        state: item.state || vehicle.stateCode,
        issuedDate: item.issuedDate,
        dueDate: item.dueDate,
        amount: item.amount,
        echallanPrice: item.echallanPrice,
        discountAmount: item.discountAmount,
        discountPercent: item.discountPercent,
        challanType: item.challanType,
        receiptReported: item.receiptReported,
        paymentRef: item.paymentRef,
        paidAt: item.paidAt,
        status: item.status,
        payUrl: getPortalPayUrl(portalId),
        remarks: note,
        source: 'auto_sync',
      };
      store.challans.unshift(created);
      addedCount += 1;
    }
  }

  const mergedPortals = Array.from(
    new Set([...(vehicle.lastCheckedPortals || []), 'parivahan_echallan', 'vahan_rto']),
  );

  store.vehicles = store.vehicles.map((v) =>
    v.regNo.toUpperCase() === cleanReg
      ? {
          ...v,
          lastCheckedAt: nowIso,
          lastCheckedPortals: mergedPortals,
          liveSyncedAt: nowIso,
          lastSyncProvider: provider,
          lastSyncError: null,
        }
      : v,
  );

  store.autoCheck.lastRunAt = nowIso;
  if (newlyPaidChallans.length > 0) {
    store.autoCheck.lastPaymentSyncAt = nowIso;
    store.autoCheck.lastNewlyPaidCount = newlyPaidChallans.length;
  }

  const log: ScanLogEntry = {
    id: `scan-${crypto.randomBytes(4).toString('hex')}`,
    ranAt: nowIso,
    vehiclesScanned: 1,
    portalsChecked: ['parivahan_echallan', 'vahan_rto'],
    newChallansFound: addedCount,
    rtoUpdated: 1,
    paidUpdated: newlyPaidChallans.length,
    mode: 'live',
    trigger: 'manual',
  };
  store.scanLogs = [log, ...store.scanLogs].slice(0, 30);

  saveStore(store);
  return {
    store,
    matchedVehicleRegNo: vehicle.regNo,
    addedCount,
    updatedCount,
    newlyPaidCount: newlyPaidChallans.length,
    newlyPaidChallans,
  };
}

export async function runPortalCheck(options: {
  regNos?: string[];
  portals?: PortalId[];
  trigger: 'manual' | 'scheduled';
  onlyPending?: boolean;
  limit?: number;
  forceRefresh?: boolean;
  provider?: FetchProviderId;
  includeCompliance?: boolean;
}): Promise<{
  store: FleetStoreData;
  log: ScanLogEntry;
  addedChallans: ChallanRecord[];
  paidUpdatedCount: number;
  cachedSourceCount: number;
  providerLastRefreshedAt: string | null;
  providerUsed: FetchProviderId | 'indian_endpoint';
  providerUnavailableCount: number;
  providerMessage: string | null;
  complianceUpdatedCount: number;
  requiresLiveApi: boolean;
  completedInRun: number;
  stoppedReason: string | null;
  stoppedMessage: string | null;
  syncProgress: SyncProgressSummary;
}> {
  const store = loadStore();
  const nowIso = new Date().toISOString();
  const activePortals: PortalId[] =
    options.portals && options.portals.length > 0
      ? options.portals.filter((p) => VALID_PORTALS.has(p))
      : store.autoCheck.portalsEnabled;

  const regSet = options.regNos && options.regNos.length > 0
    ? new Set(options.regNos.map((r) => r.trim().toUpperCase()))
    : null;

  let targets = regSet
    ? store.vehicles.filter((v) => regSet.has(v.regNo.toUpperCase()))
    : store.vehicles;

  if (options.onlyPending) {
    targets = targets.filter((v) => !v.liveSyncedAt);
  }
  if (options.limit && Number.isInteger(options.limit) && options.limit > 0) {
    targets = targets.slice(0, options.limit);
  }

  const existingNumbers = new Set(store.challans.map((c) => c.challanNo.toUpperCase()));
  const addedChallans: ChallanRecord[] = [];
  const selectedProvider: FetchProviderId = options.provider || getSelectedFetchProvider(store);
  const echallanAppActive = isEchallanAppConfigured();
  const apiSathiActive = isApiSathiConfigured();
  const indianEndpointActive = isIndianEndpointConfigured();
  const liveMode = isLiveApiConfigured();

  let providerUsed: FetchProviderId | 'indian_endpoint' = selectedProvider;
  let completedInRun = 0;
  let paidUpdatedCount = 0;
  let cachedSourceCount = 0;
  let providerLastRefreshedAt: string | null = null;
  let providerUnavailableCount = 0;
  let providerMessage: string | null = null;
  let complianceUpdatedCount = 0;
  let stoppedReason: string | null = null;
  let stoppedMessage: string | null = null;

  const markVehicleSynced = (
    regNo: string,
    provider: 'echallan_app' | 'api_sathi' | 'indian_endpoint',
  ) => {
    const stampedAt = new Date().toISOString();
    store.vehicles = store.vehicles.map((v) =>
      v.regNo === regNo
        ? {
            ...v,
            lastCheckedAt: stampedAt,
            lastCheckedPortals: activePortals,
            liveSyncedAt: stampedAt,
            lastSyncProvider: provider,
            lastSyncError: null,
          }
        : v,
    );
  };

  const markVehicleError = (
    regNo: string,
    err: { code: string; httpStatus: number; message: string },
  ) => {
    const stampedAt = new Date().toISOString();
    store.vehicles = store.vehicles.map((v) =>
      v.regNo === regNo
        ? {
            ...v,
            lastSyncError: {
              code: err.code,
              httpStatus: err.httpStatus,
              message: err.message.slice(0, 220),
              at: stampedAt,
            },
          }
        : v,
    );
  };

  const runSelectedProviderLoop = async (
    provider: FetchProviderId,
    client: EchallanAppClient | ApiSathiClient,
  ) => {
    providerUsed = provider;
    const providerLabel =
      provider === 'api_sathi'
        ? 'Verified via API Sathi'
        : 'Verified via eChallan.app (VahanFin)';
    const requestFresh = Boolean(
      options.forceRefresh || (options.trigger === 'manual' && (!regSet || regSet.size <= 5)),
    );

    for (const vehicle of targets) {
      try {
        const result = await client.checkVehicleChallans(
          vehicle.regNo,
          requestFresh ? true : undefined,
        );
        if (result.storedSource) {
          cachedSourceCount += 1;
        }
        if (result.providerUnavailable) {
          providerUnavailableCount += 1;
          if (!providerMessage && result.providerMessage) {
            providerMessage = result.providerMessage;
          }
        }
        if (
          result.lastRefreshedAt &&
          (!providerLastRefreshedAt || result.lastRefreshedAt < providerLastRefreshedAt)
        ) {
          providerLastRefreshedAt = result.lastRefreshedAt;
        }
        const cleanReg = vehicle.regNo.toUpperCase();
        store.challans = store.challans.filter(
          (c) =>
            !(
              c.vehicleRegNo.toUpperCase() === cleanReg &&
              (c.id.startsWith('chl-seed-') || c.id.startsWith('chl-sync-')) &&
              !isChallanPaidLocked(c, store.payments)
            ),
        );

        const allowMissingClearance = Boolean(
          requestFresh && !result.storedSource && !result.providerUnavailable,
        );
        const reconciledPaid = reconcileVehiclePortalPaymentStatus(
          store,
          vehicle.regNo,
          result.challans,
          {
            providerLabel,
            allowMissingClearance,
          },
        );
        paidUpdatedCount += reconciledPaid.length;

        for (const item of result.challans) {
          const existingIdx = store.challans.findIndex(
            (c) => c.challanNo.toUpperCase() === item.challanNo.toUpperCase(),
          );
          if (existingIdx >= 0) {
            const existing = store.challans[existingIdx];
            const updatedRec = preservePaidChallanOnSync(
              existing,
              {
                ...existing,
                status: item.status,
                amount: item.amount > 0 ? item.amount : existing.amount,
                echallanPrice: item.echallanPrice ?? existing.echallanPrice,
                discountAmount: item.discountAmount ?? existing.discountAmount,
                discountPercent: item.discountPercent ?? existing.discountPercent,
                challanType: item.challanType ?? existing.challanType,
                receiptReported: item.receiptReported ?? existing.receiptReported,
                paymentRef: existing.paymentRef || item.paymentRef,
                paidAt: existing.paidAt || item.paidAt,
                remarks: providerLabel,
              },
              store.payments,
            );
            store.challans[existingIdx] = updatedRec;
          } else if (!existingNumbers.has(item.challanNo.toUpperCase())) {
            existingNumbers.add(item.challanNo.toUpperCase());
            const created: ChallanRecord = {
              id: `chl-ec-${crypto.randomBytes(5).toString('hex')}`,
              challanNo: item.challanNo,
              vehicleRegNo: vehicle.regNo,
              portalId: item.portalId,
              portalName: getPortalShortName(item.portalId),
              category: item.category,
              offense: item.offense,
              section: item.section,
              location: item.location || vehicle.rtoName,
              state: item.state || vehicle.stateCode,
              issuedDate: item.issuedDate,
              dueDate: item.dueDate,
              amount: item.amount,
              echallanPrice: item.echallanPrice,
              discountAmount: item.discountAmount,
              discountPercent: item.discountPercent,
              challanType: item.challanType,
              receiptReported: item.receiptReported,
              paymentRef: item.paymentRef,
              paidAt: item.paidAt,
              status: item.status,
              payUrl: getPortalPayUrl(item.portalId),
              remarks: providerLabel,
              source: 'auto_sync',
            };
            store.challans.unshift(created);
            addedChallans.push(created);
          }
        }

        // Optionally sync live Vahan RC/compliance validity dates (Fitness, Tax, Insurance, PUC, Permit)
        if (options.includeCompliance) {
          try {
            const vahanInfo = await client.getVehicleDetails(vehicle.regNo, true);
            applyVahanVehicleDetailsInPlace(store, vahanInfo, provider);
            complianceUpdatedCount += 1;
          } catch {
            // Do not fail challan sync if compliance endpoint transiently fails
          }
        }

        markVehicleSynced(vehicle.regNo, provider);
        completedInRun += 1;
        saveStore(store);
      } catch (err) {
        if (err instanceof EchallanAppError) {
          markVehicleError(vehicle.regNo, {
            code: err.code,
            httpStatus: err.httpStatus,
            message: err.message,
          });
          saveStore(store);
          if (err.isAdminAlert || err.httpStatus === 429) {
            stoppedReason = err.code;
            stoppedMessage = err.message;
            break;
          }
        }
      }
    }
  };

  if (targets.length > 0) {
    if (selectedProvider === 'api_sathi') {
      if (apiSathiActive) {
        await runSelectedProviderLoop('api_sathi', new ApiSathiClient());
      } else {
        stoppedReason = 'API_KEY_NOT_CONFIGURED';
        stoppedMessage =
          'API Sathi is selected, but APISATHI_API_KEY is not configured in Settings -> Secrets. Add APISATHI_API_KEY or switch the selector to eChallan.app.';
      }
    } else if (echallanAppActive) {
      await runSelectedProviderLoop('echallan_app', new EchallanAppClient());
    } else if (indianEndpointActive) {
      providerUsed = 'indian_endpoint';
      // Custom Indian endpoint secret (INDIAN_ECHALLAN_API_URL)
      for (const vehicle of targets) {
        const fetched = await queryIndianChallanEndpoint(vehicle);
        if (fetched) {
          const cleanReg = vehicle.regNo.toUpperCase();
          store.challans = store.challans.filter(
            (c) =>
              !(
                c.vehicleRegNo.toUpperCase() === cleanReg &&
                (c.id.startsWith('chl-seed-') || c.id.startsWith('chl-sync-')) &&
                !isChallanPaidLocked(c, store.payments)
              ),
          );
          for (const ch of fetched) {
            const existingIdx = store.challans.findIndex(
              (c) => c.challanNo.toUpperCase() === ch.challanNo.toUpperCase(),
            );
            if (existingIdx >= 0) {
              const existing = store.challans[existingIdx];
              store.challans[existingIdx] = preservePaidChallanOnSync(
                existing,
                {
                  ...existing,
                  status: ch.status,
                  amount: ch.amount > 0 ? ch.amount : existing.amount,
                },
                store.payments,
              );
            } else if (!existingNumbers.has(ch.challanNo.toUpperCase())) {
              existingNumbers.add(ch.challanNo.toUpperCase());
              store.challans.unshift(ch);
              addedChallans.push(ch);
            }
          }
          markVehicleSynced(vehicle.regNo, 'indian_endpoint');
          completedInRun += 1;
          saveStore(store);
        } else {
          markVehicleError(vehicle.regNo, {
            code: 'UPSTREAM_ERROR',
            httpStatus: 502,
            message: 'Configured Indian endpoint did not return a valid response.',
          });
          saveStore(store);
        }
      }
    } else {
      stoppedReason = 'API_KEY_NOT_CONFIGURED';
      stoppedMessage =
        'eChallan.app is selected, but ECHALLAN_API_KEY is not configured in Settings -> Secrets.';
    }
  }

  if (complianceUpdatedCount > 0) {
    store.expiryTrackers = pruneRenewedTrackers(
      store.vehicles,
      store.alertConfig,
      store.expiryTrackers,
    );
  }

  const nextRunIso = new Date(
    Date.now() + store.autoCheck.intervalHours * 60 * 60 * 1000,
  ).toISOString();

  store.autoCheck.lastRunAt = nowIso;
  store.autoCheck.nextRunAt = store.autoCheck.enabled ? nextRunIso : null;

  const log: ScanLogEntry = {
    id: `scan-${crypto.randomBytes(4).toString('hex')}`,
    ranAt: nowIso,
    vehiclesScanned: liveMode ? completedInRun : targets.length,
    portalsChecked: activePortals,
    newChallansFound: addedChallans.length,
    rtoUpdated: complianceUpdatedCount || (liveMode ? completedInRun : 0),
    mode: liveMode ? 'live' : 'sandbox',
    trigger: options.trigger,
  };

  store.scanLogs = [log, ...store.scanLogs].slice(0, 30);
  saveStore(store);

  return {
    store,
    log,
    addedChallans,
    paidUpdatedCount,
    cachedSourceCount,
    providerLastRefreshedAt,
    providerUsed,
    providerUnavailableCount,
    providerMessage,
    complianceUpdatedCount,
    requiresLiveApi: !liveMode,
    completedInRun,
    stoppedReason,
    stoppedMessage,
    syncProgress: getSyncProgressSummary(store),
  };
}

export async function syncNewlyPaidChallansFromPortal(options: {
  vehicleRegNos?: string[];
  challanIds?: string[];
  provider?: FetchProviderId;
  trigger?: 'manual' | 'scheduled';
  maxVehiclesPerRun?: number;
} = {}): Promise<{
  store: FleetStoreData;
  vehiclesChecked: number;
  newlyPaidCount: number;
  newlyPaidChallans: NewlyPaidChallanEvent[];
  providerUsed: FetchProviderId;
  portalSyncedAt: string | null;
  cachedSnapshotCount: number;
  stoppedReason: string | null;
  stoppedMessage: string | null;
  checkedAt: string;
}> {
  const store = loadStore();
  const checkedAt = new Date().toISOString();
  const echallanActive = isEchallanAppConfigured();
  const apiSathiActive = isApiSathiConfigured();

  let primaryProvider: FetchProviderId =
    options.provider || store.autoCheck.fetchProvider || (echallanActive ? 'echallan_app' : 'api_sathi');
  if (primaryProvider === 'api_sathi' && !apiSathiActive && echallanActive) {
    primaryProvider = 'echallan_app';
  } else if (primaryProvider === 'echallan_app' && !echallanActive && apiSathiActive) {
    primaryProvider = 'api_sathi';
  }

  if (!echallanActive && !apiSathiActive) {
    return {
      store,
      vehiclesChecked: 0,
      newlyPaidCount: 0,
      newlyPaidChallans: [],
      providerUsed: primaryProvider,
      portalSyncedAt: null,
      cachedSnapshotCount: 0,
      stoppedReason: 'API_KEY_NOT_CONFIGURED',
      stoppedMessage:
        'Add ECHALLAN_API_KEY or APISATHI_API_KEY in Settings -> Secrets to auto-update payment status from portal.',
      checkedAt,
    };
  }

  const targetRegSet = new Set<string>();
  if (Array.isArray(options.challanIds) && options.challanIds.length > 0) {
    const idSet = new Set(options.challanIds);
    for (const ch of store.challans) {
      if (idSet.has(ch.id) && ch.status !== 'paid') {
        targetRegSet.add(ch.vehicleRegNo.trim().toUpperCase());
      }
    }
  }
  if (Array.isArray(options.vehicleRegNos) && options.vehicleRegNos.length > 0) {
    for (const reg of options.vehicleRegNos) {
      if (typeof reg === 'string' && reg.trim()) {
        targetRegSet.add(reg.trim().toUpperCase());
      }
    }
  }
  if (targetRegSet.size === 0) {
    for (const ch of store.challans) {
      if (ch.status === 'unpaid' || ch.status === 'court') {
        targetRegSet.add(ch.vehicleRegNo.trim().toUpperCase());
      }
    }
  }

  let targets = store.vehicles.filter((v) => targetRegSet.has(v.regNo.trim().toUpperCase()));
  if (options.maxVehiclesPerRun && options.maxVehiclesPerRun > 0 && targets.length > options.maxVehiclesPerRun) {
    targets = [...targets]
      .sort((a, b) => (a.lastCheckedAt || '').localeCompare(b.lastCheckedAt || ''))
      .slice(0, options.maxVehiclesPerRun);
  }

  if (targets.length === 0) {
    store.autoCheck.lastPaymentSyncAt = checkedAt;
    store.autoCheck.lastNewlyPaidCount = 0;
    saveStore(store);
    return {
      store,
      vehiclesChecked: 0,
      newlyPaidCount: 0,
      newlyPaidChallans: [],
      providerUsed: primaryProvider,
      portalSyncedAt: null,
      cachedSnapshotCount: 0,
      stoppedReason: null,
      stoppedMessage: null,
      checkedAt,
    };
  }

  let activeProvider: FetchProviderId = primaryProvider;
  const getClientFor = (p: FetchProviderId): EchallanAppClient | ApiSathiClient =>
    p === 'api_sathi' ? new ApiSathiClient() : new EchallanAppClient();

  let client: EchallanAppClient | ApiSathiClient = getClientFor(activeProvider);
  let fallbackAttempted = false;
  let vehiclesChecked = 0;
  let newChallansAdded = 0;
  let cachedSnapshotCount = 0;
  let latestPortalSyncMs = 0;
  const newlyPaidChallans: NewlyPaidChallanEvent[] = [];
  let stoppedReason: string | null = null;
  let stoppedMessage: string | null = null;

  const fetchOneVehicle = async (vehicle: Vehicle) => {
    try {
      const res = await client.checkVehicleChallans(vehicle.regNo, true);
      return { vehicle, result: res, error: null as EchallanAppError | null };
    } catch (firstErr) {
      if (
        firstErr instanceof EchallanAppError &&
        !fallbackAttempted &&
        (firstErr.code === 'PROVIDER_UNAVAILABLE' || firstErr.httpStatus >= 500)
      ) {
        const altProvider: FetchProviderId =
          activeProvider === 'api_sathi' ? 'echallan_app' : 'api_sathi';
        const altReady = altProvider === 'api_sathi' ? apiSathiActive : echallanActive;
        if (altReady) {
          fallbackAttempted = true;
          activeProvider = altProvider;
          client = getClientFor(activeProvider);
          try {
            const res = await client.checkVehicleChallans(vehicle.regNo, true);
            return { vehicle, result: res, error: null as EchallanAppError | null };
          } catch (retryErr) {
            return {
              vehicle,
              result: null,
              error: retryErr instanceof EchallanAppError ? retryErr : null,
            };
          }
        }
      }
      return {
        vehicle,
        result: null,
        error: firstErr instanceof EchallanAppError ? firstErr : null,
      };
    }
  };

  const BATCH_SIZE = 5;
  for (let start = 0; start < targets.length; start += BATCH_SIZE) {
    const batch = targets.slice(start, start + BATCH_SIZE);
    const outcomes = await Promise.all(batch.map((v) => fetchOneVehicle(v)));
    let shouldStop = false;

    for (const outcome of outcomes) {
      if (outcome.error) {
        if (
          outcome.error.isAdminAlert ||
          outcome.error.httpStatus === 429 ||
          outcome.error.code === 'PROVIDER_UNAVAILABLE'
        ) {
          stoppedReason = outcome.error.code;
          stoppedMessage = outcome.error.message;
          shouldStop = true;
        }
        continue;
      }
      const { vehicle, result } = outcome;
      if (!result) continue;

      if (result.lastRefreshedAt) {
        const ms = Date.parse(result.lastRefreshedAt);
        if (Number.isFinite(ms) && ms > latestPortalSyncMs) {
          latestPortalSyncMs = ms;
        }
      }
      const isFreshPortalData =
        !result.storedSource ||
        (Boolean(result.lastRefreshedAt) &&
          Date.now() - Date.parse(result.lastRefreshedAt as string) <= 10 * 60_000);
      if ('portalCacheHit' in result && result.portalCacheHit) {
        cachedSnapshotCount += 1;
      }

      const providerLabel =
        activeProvider === 'api_sathi'
          ? 'API Sathi'
          : 'eChallan.app (VahanFin)';
      const allowMissingClearance = Boolean(!result.providerUnavailable && isFreshPortalData);

      const reconciled = reconcileVehiclePortalPaymentStatus(
        store,
        vehicle.regNo,
        result.challans,
        {
          providerLabel,
          allowMissingClearance,
        },
      );
      newlyPaidChallans.push(...reconciled);

      const cleanReg = vehicle.regNo.trim().toUpperCase();
      for (const item of result.challans) {
        const cleanNo = item.challanNo.trim().toUpperCase();
        if (!cleanNo) continue;
        const existingIdx = store.challans.findIndex(
          (c) => c.challanNo.trim().toUpperCase() === cleanNo,
        );
        if (existingIdx >= 0) {
          const existing = store.challans[existingIdx];
          store.challans[existingIdx] = preservePaidChallanOnSync(
            existing,
            {
              ...existing,
              status: item.status,
              amount: item.amount > 0 ? item.amount : existing.amount,
              echallanPrice: item.echallanPrice ?? existing.echallanPrice,
              discountAmount: item.discountAmount ?? existing.discountAmount,
              discountPercent: item.discountPercent ?? existing.discountPercent,
              challanType: item.challanType ?? existing.challanType,
              receiptReported: item.receiptReported ?? existing.receiptReported,
              paymentRef: existing.paymentRef || item.paymentRef,
              paidAt: existing.paidAt || item.paidAt,
              remarks: providerLabel,
            },
            store.payments,
          );
        } else {
          const portalId = VALID_PORTALS.has(item.portalId) ? item.portalId : 'parivahan_echallan';
          store.challans.unshift({
            id: `chl-ec-${crypto.randomBytes(5).toString('hex')}`,
            challanNo: cleanNo,
            vehicleRegNo: vehicle.regNo,
            portalId,
            portalName: getPortalShortName(portalId),
            category: item.category,
            offense: item.offense,
            section: item.section,
            location: item.location || vehicle.rtoName,
            state: item.state || vehicle.stateCode,
            issuedDate: item.issuedDate,
            dueDate: item.dueDate,
            amount: item.amount,
            echallanPrice: item.echallanPrice,
            discountAmount: item.discountAmount,
            discountPercent: item.discountPercent,
            challanType: item.challanType,
            receiptReported: item.receiptReported,
            paymentRef: item.paymentRef,
            paidAt: item.paidAt,
            status: item.status,
            payUrl: getPortalPayUrl(portalId),
            remarks: providerLabel,
            source: 'auto_sync',
          });
          newChallansAdded += 1;
        }
      }

      const nowStamp = new Date().toISOString();
      store.vehicles = store.vehicles.map((v) =>
        v.regNo.trim().toUpperCase() === cleanReg
          ? {
              ...v,
              lastCheckedAt: nowStamp,
              liveSyncedAt: nowStamp,
              lastSyncProvider: activeProvider,
              lastSyncError: null,
            }
          : v,
      );

      vehiclesChecked += 1;
    }

    if (vehiclesChecked > 0) {
      saveStore(store);
    }
    if (shouldStop) break;
  }

  const finishedAt = new Date().toISOString();
  store.autoCheck.lastPaymentSyncAt = finishedAt;
  store.autoCheck.lastNewlyPaidCount = newlyPaidChallans.length;
  if (vehiclesChecked > 0) {
    store.autoCheck.lastRunAt = finishedAt;
    const payScanLog: ScanLogEntry = {
      id: `scan-pay-${crypto.randomBytes(4).toString('hex')}`,
      ranAt: finishedAt,
      vehiclesScanned: vehiclesChecked,
      portalsChecked: ['parivahan_echallan', 'virtual_courts'],
      newChallansFound: newChallansAdded,
      rtoUpdated: 0,
      paidUpdated: newlyPaidChallans.length,
      mode: 'live',
      trigger: options.trigger || 'manual',
    };
    store.scanLogs = [payScanLog, ...store.scanLogs].slice(0, 30);
  }
  saveStore(store);

  return {
    store,
    vehiclesChecked,
    newlyPaidCount: newlyPaidChallans.length,
    newlyPaidChallans,
    providerUsed: activeProvider,
    portalSyncedAt: latestPortalSyncMs > 0 ? new Date(latestPortalSyncMs).toISOString() : null,
    cachedSnapshotCount,
    stoppedReason,
    stoppedMessage,
    checkedAt: finishedAt,
  };
}

export function addOrUpdateVehicle(input: {
  regNo: string;
  yearMfg: number;
  chassisNo: string;
  engineNo: string;
  regDate: string;
  notes?: string;
  rto?: Partial<RtoComplianceDates>;
}): { store: FleetStoreData; vehicle: Vehicle; created: boolean } {
  const store = loadStore();
  const cleanReg = input.regNo.trim().toUpperCase().replace(/\s+/g, '-');
  const cleanChassis = input.chassisNo.trim().toUpperCase();
  const cleanEngine = input.engineNo.trim().toUpperCase();
  const meta = deriveVehicleMeta(cleanReg, cleanChassis);
  const nowIso = new Date().toISOString();

  const existingIndex = store.vehicles.findIndex(
    (v) => v.regNo.toUpperCase() === cleanReg,
  );

  if (existingIndex >= 0) {
    const current = store.vehicles[existingIndex];
    const updated: Vehicle = {
      ...current,
      yearMfg: input.yearMfg || current.yearMfg,
      chassisNo: cleanChassis,
      engineNo: cleanEngine,
      regDate: input.regDate.trim() || current.regDate,
      ...meta,
      rto: {
        ...current.rto,
        ...(input.rto || {}),
      },
      notes: input.notes !== undefined ? input.notes : (cleanChassis ? undefined : current.notes),
    };
    store.vehicles[existingIndex] = updated;
    store.expiryTrackers = pruneRenewedTrackers(
      store.vehicles,
      store.alertConfig,
      store.expiryTrackers,
    );
    saveStore(store);
    return { store, vehicle: updated, created: false };
  }

  const nextSno = store.vehicles.reduce((max, v) => Math.max(max, v.sno), 0) + 1;
  const createdVehicle: Vehicle = {
    sno: nextSno,
    regNo: cleanReg,
    yearMfg: input.yearMfg || new Date().getUTCFullYear(),
    chassisNo: cleanChassis,
    engineNo: cleanEngine,
    regDate: input.regDate.trim() || '—',
    ...meta,
    lastCheckedAt: null,
    lastCheckedPortals: [],
    rto: {
      fitnessValidUpto: input.rto?.fitnessValidUpto || addDays(nowIso, 180),
      taxValidUpto: input.rto?.taxValidUpto || addDays(nowIso, 75),
      permitValidUpto: input.rto?.permitValidUpto || addDays(nowIso, 240),
      insuranceValidUpto: input.rto?.insuranceValidUpto || addDays(nowIso, 150),
      pucValidUpto: input.rto?.pucValidUpto || addDays(nowIso, 90),
    },
    notes: input.notes,
  };

  store.vehicles.push(createdVehicle);
  saveStore(store);
  return { store, vehicle: createdVehicle, created: true };
}

export function editVehicleDetails(
  currentRegNo: string,
  input: {
    newRegNo?: string;
    yearMfg?: number;
    make?: string;
    rtoName?: string;
    chassisNo?: string;
    engineNo?: string;
    regDate?: string;
    notes?: string;
    rto?: Partial<RtoComplianceDates>;
    vltd?: Partial<VltdStatusInfo>;
  },
): { store: FleetStoreData; vehicle: Vehicle; renamedFrom?: string } {
  const store = loadStore();
  const cleanCurrent = currentRegNo.trim().toUpperCase();
  const idx = store.vehicles.findIndex((v) => v.regNo.toUpperCase() === cleanCurrent);
  if (idx < 0) {
    throw new Error('VEHICLE_NOT_FOUND');
  }

  const current = store.vehicles[idx];
  const targetReg = input.newRegNo
    ? input.newRegNo.trim().toUpperCase().replace(/\s+/g, '-')
    : current.regNo;

  const isRename = targetReg.toUpperCase() !== current.regNo.toUpperCase();
  if (isRename) {
    const duplicate = store.vehicles.some(
      (v, i) => i !== idx && v.regNo.toUpperCase() === targetReg.toUpperCase(),
    );
    if (duplicate) {
      throw new Error('DUPLICATE_REG_NO');
    }
  }

  const cleanChassis =
    input.chassisNo !== undefined ? input.chassisNo.trim().toUpperCase() : current.chassisNo;
  const cleanEngine =
    input.engineNo !== undefined ? input.engineNo.trim().toUpperCase() : current.engineNo;
  const derived = deriveVehicleMeta(targetReg, cleanChassis);

  const customMake = typeof input.make === 'string' ? input.make.trim().slice(0, 60) : '';
  const customRtoName = typeof input.rtoName === 'string' ? input.rtoName.trim().slice(0, 60) : '';

  const updated: Vehicle = {
    ...current,
    regNo: targetReg,
    yearMfg:
      typeof input.yearMfg === 'number' && Number.isInteger(input.yearMfg)
        ? input.yearMfg
        : current.yearMfg,
    chassisNo: cleanChassis,
    engineNo: cleanEngine,
    regDate: input.regDate !== undefined ? input.regDate.trim() || '—' : current.regDate,
    stateCode: derived.stateCode,
    rtoCode: derived.rtoCode,
    rtoName: customRtoName || (isRename ? derived.rtoName : current.rtoName || derived.rtoName),
    make: customMake || (cleanChassis !== current.chassisNo ? derived.make : current.make || derived.make),
    rto: {
      ...current.rto,
      ...(input.rto || {}),
    },
    vltd: input.vltd
      ? {
          status: input.vltd.status || current.vltd?.status || 'not_available',
          validUpto:
            input.vltd.validUpto !== undefined
              ? input.vltd.validUpto
              : current.vltd?.validUpto,
          deviceImei:
            input.vltd.deviceImei !== undefined
              ? input.vltd.deviceImei
              : current.vltd?.deviceImei,
          manufacturer:
            input.vltd.manufacturer !== undefined
              ? input.vltd.manufacturer
              : current.vltd?.manufacturer,
          deviceId:
            input.vltd.deviceId !== undefined
              ? input.vltd.deviceId
              : current.vltd?.deviceId,
          activatedOn:
            input.vltd.activatedOn !== undefined
              ? input.vltd.activatedOn
              : current.vltd?.activatedOn,
          source: input.vltd.source || 'manual',
          checkedAt: new Date().toISOString(),
          rawStatus: input.vltd.rawStatus || current.vltd?.rawStatus,
        }
      : current.vltd,
    notes: input.notes !== undefined ? input.notes : current.notes,
  };

  store.vehicles[idx] = updated;

  // Cascade rename to challans, payments, and expiry trackers
  if (isRename) {
    const oldUpper = current.regNo.toUpperCase();
    for (const ch of store.challans) {
      if (ch.vehicleRegNo.toUpperCase() === oldUpper) {
        ch.vehicleRegNo = targetReg;
      }
    }
    for (const pay of store.payments) {
      if (Array.isArray(pay.vehicleRegNos)) {
        pay.vehicleRegNos = pay.vehicleRegNos.map((r) =>
          r.toUpperCase() === oldUpper ? targetReg : r,
        );
      }
    }
    const nextTrackers: Record<string, ExpiryReminderTracker> = {};
    for (const [k, tracker] of Object.entries(store.expiryTrackers || {})) {
      if (tracker.vehicleRegNo.toUpperCase() === oldUpper) {
        const newKey = makeExpiryAlertKey(targetReg, tracker.docKey);
        nextTrackers[newKey] = {
          ...tracker,
          key: newKey,
          vehicleRegNo: targetReg,
        };
      } else {
        nextTrackers[k] = tracker;
      }
    }
    store.expiryTrackers = nextTrackers;
  }

  store.expiryTrackers = pruneRenewedTrackers(
    store.vehicles,
    store.alertConfig,
    store.expiryTrackers,
  );
  saveStore(store);

  return {
    store,
    vehicle: updated,
    renamedFrom: isRename ? current.regNo : undefined,
  };
}

export function deleteVehicle(
  regNo: string,
  deleteAssociatedChallans = true,
): { store: FleetStoreData; deletedVehicle: Vehicle; removedChallans: number } {
  const store = loadStore();
  const cleanReg = regNo.trim().toUpperCase();
  const idx = store.vehicles.findIndex((v) => v.regNo.toUpperCase() === cleanReg);
  if (idx < 0) {
    throw new Error('VEHICLE_NOT_FOUND');
  }

  const [deletedVehicle] = store.vehicles.splice(idx, 1);
  // Re-index serial numbers cleanly
  store.vehicles.forEach((v, i) => {
    v.sno = i + 1;
  });

  let removedChallans = 0;
  if (deleteAssociatedChallans) {
    const before = store.challans.length;
    store.challans = store.challans.filter(
      (c) => c.vehicleRegNo.toUpperCase() !== cleanReg,
    );
    removedChallans = before - store.challans.length;
  }

  // Clean up expiry trackers for the removed vehicle
  const nextTrackers: Record<string, ExpiryReminderTracker> = {};
  for (const [k, tracker] of Object.entries(store.expiryTrackers || {})) {
    if (tracker.vehicleRegNo.toUpperCase() !== cleanReg) {
      nextTrackers[k] = tracker;
    }
  }
  store.expiryTrackers = nextTrackers;

  saveStore(store);
  return { store, deletedVehicle, removedChallans };
}

export function addManualChallan(input: {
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
  remarks?: string;
}): { store: FleetStoreData; challan: ChallanRecord } {
  const store = loadStore();
  const cleanReg = input.vehicleRegNo.trim().toUpperCase();
  const vehicle = store.vehicles.find((v) => v.regNo.toUpperCase() === cleanReg);
  const state = vehicle?.stateCode || cleanReg.slice(0, 2);

  const challan: ChallanRecord = {
    id: `chl-man-${crypto.randomBytes(5).toString('hex')}`,
    challanNo: input.challanNo.trim().toUpperCase(),
    vehicleRegNo: cleanReg,
    portalId: input.portalId,
    portalName: getPortalShortName(input.portalId),
    category: input.category,
    offense: input.offense.trim(),
    section: input.section.trim() || 'MV Act',
    location: input.location.trim() || (vehicle?.rtoName || 'Highway / RTO'),
    state,
    issuedDate: input.issuedDate,
    dueDate: input.dueDate,
    amount: input.amount,
    status: input.status,
    payUrl: getPortalPayUrl(input.portalId),
    remarks: input.remarks?.trim() || undefined,
    source: 'manual_portal',
  };

  store.challans.unshift(challan);
  saveStore(store);
  return { store, challan };
}

export function recordChallanPayments(input: {
  challanIds: string[];
  mode: PaymentMode;
  referenceNo: string;
  paidAt?: string;
  remarks?: string;
  paidAmountOverride?: number;
  originalReceiptDataUrl?: string;
}): { store: FleetStoreData; transaction: PaymentTransaction } {
  const store = loadStore();
  const idSet = new Set(input.challanIds);
  const matched = store.challans.filter((c) => idSet.has(c.id) && c.status !== 'paid');
  if (matched.length === 0) {
    throw new Error('No unpaid challans selected for payment.');
  }

  const paidAtIso = input.paidAt ? new Date(input.paidAt).toISOString() : new Date().toISOString();
  const computedTotal = matched.reduce((sum, c) => sum + (c.echallanPrice ?? c.amount), 0);
  const totalAmount =
    typeof input.paidAmountOverride === 'number' &&
    Number.isFinite(input.paidAmountOverride) &&
    input.paidAmountOverride >= 0 &&
    input.paidAmountOverride <= 5_000_000
      ? Math.round(input.paidAmountOverride)
      : computedTotal;
  const uniqueVehicles = Array.from(new Set(matched.map((c) => c.vehicleRegNo)));
  const uniquePortals = Array.from(new Set(matched.map((c) => c.portalName)));
  const receiptSeq = 1041 + store.payments.length;

  const transaction: PaymentTransaction = {
    id: `pay-${crypto.randomBytes(5).toString('hex')}`,
    receiptNo: `RCPT-2026-${String(receiptSeq).padStart(4, '0')}`,
    challanIds: matched.map((c) => c.id),
    challanNumbers: matched.map((c) => c.challanNo),
    vehicleRegNos: uniqueVehicles,
    totalAmount,
    mode: input.mode,
    portalName: uniquePortals.length === 1 ? uniquePortals[0] : 'Multi-Portal Batch',
    referenceNo: input.referenceNo.trim(),
    paidAt: paidAtIso,
    remarks: input.remarks?.trim() || 'Direct payment recorded and verified.',
  };

  store.challans = store.challans.map((c) =>
    idSet.has(c.id)
      ? {
          ...c,
          status: 'paid',
          challanType: 'Paid',
          paymentRef: transaction.referenceNo,
          paymentMode: transaction.mode,
          paidAt: paidAtIso,
          remarks: transaction.remarks,
        }
      : c,
  );

  // Permanently save generated PDF receipt (and optional uploaded official receipt) into data/receipts/
  try {
    const saved = saveGeneratedReceiptPdf(transaction, matched);
    transaction.savedReceiptFile = saved.filename;
    transaction.savedReceiptPath = saved.relativePath;
  } catch {
    // Never block payment confirmation if filesystem vault write fails
  }
  if (input.originalReceiptDataUrl) {
    try {
      const orig = saveOriginalUploadedReceipt(transaction, input.originalReceiptDataUrl);
      transaction.originalReceiptFile = orig.filename;
    } catch {
      // Non-fatal if uploaded receipt format cannot be archived
    }
  }

  store.payments.unshift(transaction);
  saveStore(store);
  return { store, transaction };
}

function normalizeChallanKey(value: string): string {
  return String(value || '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
}

export function recordAutoCapturedReceipt(input: {
  challanId?: string;
  challanIds?: string[];
  challanNo?: string;
  vehicleRegNo?: string;
  referenceNo: string;
  mode: PaymentMode;
  paidAmount?: number;
  paidAt?: string;
  portalName?: string;
  remarks?: string;
  originalReceiptDataUrl?: string;
}): { store: FleetStoreData; transaction: PaymentTransaction; alreadyPaid: boolean } {
  const store = loadStore();
  const refNo = String(input.referenceNo || '').trim().slice(0, 60);
  if (refNo.length < 3) {
    throw new Error('Valid UTR, GRN, or Portal Receipt Reference is required.');
  }

  const candidateIds = new Set<string>();
  if (input.challanId && input.challanId.trim()) {
    candidateIds.add(input.challanId.trim());
  }
  if (Array.isArray(input.challanIds)) {
    for (const id of input.challanIds) {
      if (typeof id === 'string' && id.trim()) candidateIds.add(id.trim());
    }
  }

  const targetChallanKey = normalizeChallanKey(input.challanNo || '');
  const targetVehKey = normalizeChallanKey(input.vehicleRegNo || '');

  let matched = store.challans.filter((c) => candidateIds.has(c.id));
  if (matched.length === 0 && targetChallanKey.length >= 6) {
    matched = store.challans.filter((c) => normalizeChallanKey(c.challanNo) === targetChallanKey);
  }
  if (matched.length === 0 && targetVehKey.length >= 6) {
    const vehUnpaid = store.challans.filter(
      (c) => normalizeChallanKey(c.vehicleRegNo) === targetVehKey && c.status !== 'paid',
    );
    if (vehUnpaid.length === 1) {
      matched = vehUnpaid;
    }
  }

  if (matched.length === 0) {
    throw new Error(
      targetChallanKey
        ? `No matching challan found in FleetChallan for "${input.challanNo}".`
        : 'No matching challan found for auto-receipt update.',
    );
  }

  const unpaidMatched = matched.filter((c) => c.status !== 'paid');
  if (unpaidMatched.length === 0) {
    const matchedIdSet = new Set(matched.map((c) => c.id));
    const matchedNoSet = new Set(matched.map((c) => normalizeChallanKey(c.challanNo)));
    const existingTx =
      store.payments.find(
        (p) =>
          p.referenceNo.toUpperCase() === refNo.toUpperCase() ||
          p.challanIds.some((id) => matchedIdSet.has(id)) ||
          p.challanNumbers.some((no) => matchedNoSet.has(normalizeChallanKey(no))),
      ) || null;

    if (existingTx) {
      let dirty = false;
      if (!existingTx.savedReceiptFile) {
        try {
          const saved = saveGeneratedReceiptPdf(existingTx, matched);
          existingTx.savedReceiptFile = saved.filename;
          existingTx.savedReceiptPath = saved.relativePath;
          dirty = true;
        } catch {
          // Non-fatal
        }
      }
      if (input.originalReceiptDataUrl && !existingTx.originalReceiptFile) {
        try {
          const orig = saveOriginalUploadedReceipt(existingTx, input.originalReceiptDataUrl);
          existingTx.originalReceiptFile = orig.filename;
          dirty = true;
        } catch {
          // Non-fatal
        }
      }
      if (dirty) {
        saveStore(store);
      }
      return { store, transaction: existingTx, alreadyPaid: true };
    }

    // Challan was marked paid earlier without a PaymentTransaction row — create the missing receipt cleanly
    const paidAtIso = input.paidAt && !Number.isNaN(Date.parse(input.paidAt))
      ? new Date(input.paidAt).toISOString()
      : new Date().toISOString();
    const computedTotal = matched.reduce((sum, c) => sum + (c.echallanPrice ?? c.amount), 0);
    const totalAmount =
      typeof input.paidAmount === 'number' &&
      Number.isFinite(input.paidAmount) &&
      input.paidAmount >= 0 &&
      input.paidAmount <= 5_000_000
        ? Math.round(input.paidAmount)
        : computedTotal;
    const receiptSeq = 1041 + store.payments.length;
    const tx: PaymentTransaction = {
      id: `pay-${crypto.randomBytes(5).toString('hex')}`,
      receiptNo: `RCPT-2026-${String(receiptSeq).padStart(4, '0')}`,
      challanIds: matched.map((c) => c.id),
      challanNumbers: matched.map((c) => c.challanNo),
      vehicleRegNos: Array.from(new Set(matched.map((c) => c.vehicleRegNo))),
      totalAmount,
      mode: input.mode,
      portalName: input.portalName?.trim() || matched[0].portalName,
      referenceNo: refNo,
      paidAt: paidAtIso,
      remarks: input.remarks?.trim() || 'Receipt auto-updated from official portal.',
    };
    try {
      const saved = saveGeneratedReceiptPdf(tx, matched);
      tx.savedReceiptFile = saved.filename;
      tx.savedReceiptPath = saved.relativePath;
    } catch {
      // Non-fatal
    }
    if (input.originalReceiptDataUrl) {
      try {
        const orig = saveOriginalUploadedReceipt(tx, input.originalReceiptDataUrl);
        tx.originalReceiptFile = orig.filename;
      } catch {
        // Non-fatal
      }
    }
    store.payments.unshift(tx);
    saveStore(store);
    return { store, transaction: tx, alreadyPaid: true };
  }

  const paidAtIso =
    input.paidAt && !Number.isNaN(Date.parse(input.paidAt))
      ? new Date(input.paidAt).toISOString()
      : undefined;

  const { store: nextStore, transaction } = recordChallanPayments({
    challanIds: unpaidMatched.map((c) => c.id),
    mode: input.mode,
    referenceNo: refNo,
    paidAt: paidAtIso,
    remarks:
      input.remarks?.trim() ||
      `Receipt auto-updated after payment (${input.portalName?.trim() || 'Official Portal'}).`,
    paidAmountOverride:
      typeof input.paidAmount === 'number' && Number.isFinite(input.paidAmount) && input.paidAmount > 0
        ? input.paidAmount
        : undefined,
    originalReceiptDataUrl: input.originalReceiptDataUrl,
  });

  return { store: nextStore, transaction, alreadyPaid: false };
}

export function updateChallanStatus(
  id: string,
  status: ChallanStatus,
  remarks?: string,
): { store: FleetStoreData; challan: ChallanRecord; transaction?: PaymentTransaction } {
  const store = loadStore();
  const idx = store.challans.findIndex((c) => c.id === id);
  if (idx < 0) {
    throw new Error('Challan record not found.');
  }
  const existing = store.challans[idx];
  const nowIso = new Date().toISOString();
  const cleanRemarks = remarks !== undefined ? remarks.trim() : existing.remarks;

  let updated: ChallanRecord = {
    ...existing,
    status,
    remarks: cleanRemarks,
  };
  let transaction: PaymentTransaction | undefined;

  if (status === 'paid') {
    const paidAt = existing.paidAt || nowIso;
    const paymentMode: PaymentMode = existing.paymentMode || 'Parivahan e-Challan Gateway';
    const safeTail = String(existing.challanNo || existing.id).replace(/[^A-Za-z0-9]/g, '').slice(-8) || 'CHALLAN';
    const paymentRef = existing.paymentRef || `PAID-${safeTail}-${paidAt.slice(0, 10).replace(/-/g, '')}`;
    const finalRemarks = cleanRemarks || 'Marked paid and locked in FleetChallan ledger.';

    updated = {
      ...updated,
      status: 'paid',
      challanType: 'Paid',
      paidAt,
      paymentMode,
      paymentRef,
      remarks: finalRemarks,
    };

    const existingNoUpper = String(existing.challanNo || '').trim().toUpperCase();
    const existingLedgerTx = store.payments.find(
      (tx) =>
        tx.challanIds.includes(existing.id) ||
        tx.challanNumbers.some((n) => String(n || '').trim().toUpperCase() === existingNoUpper),
    );
    if (!existingLedgerTx) {
      const receiptSeq = 1041 + store.payments.length;
      const tx: PaymentTransaction = {
        id: `pay-${crypto.randomBytes(5).toString('hex')}`,
        receiptNo: `RCPT-2026-${String(receiptSeq).padStart(4, '0')}`,
        challanIds: [existing.id],
        challanNumbers: [existing.challanNo],
        vehicleRegNos: [existing.vehicleRegNo],
        totalAmount: existing.echallanPrice ?? existing.amount,
        mode: paymentMode,
        portalName: existing.portalName || 'Parivahan e-Challan',
        referenceNo: paymentRef,
        paidAt,
        remarks: finalRemarks,
      };
      try {
        const saved = saveGeneratedReceiptPdf(tx, [updated]);
        tx.savedReceiptFile = saved.filename;
        tx.savedReceiptPath = saved.relativePath;
      } catch {
        // Non-fatal
      }
      store.payments.unshift(tx);
      transaction = tx;
    } else {
      if (!existingLedgerTx.savedReceiptFile) {
        try {
          const saved = saveGeneratedReceiptPdf(existingLedgerTx, [updated]);
          existingLedgerTx.savedReceiptFile = saved.filename;
          existingLedgerTx.savedReceiptPath = saved.relativePath;
        } catch {
          // Non-fatal
        }
      }
      transaction = existingLedgerTx;
    }
  }

  store.challans[idx] = updated;
  saveStore(store);
  return { store, challan: updated, transaction };
}

export function deleteChallan(id: string): { store: FleetStoreData; deletedId: string } {
  const store = loadStore();
  const before = store.challans.length;
  store.challans = store.challans.filter((c) => c.id !== id);
  if (store.challans.length === before) {
    throw new Error('Challan record not found.');
  }
  saveStore(store);
  return { store, deletedId: id };
}

export function clearSampleChallans(): { store: FleetStoreData; removedCount: number } {
  const store = loadStore();
  const before = store.challans.length;
  store.challans = store.challans.filter(
    (c) => !c.id.startsWith('chl-seed-') && !c.id.startsWith('chl-sync-'),
  );
  store.payments = store.payments.filter((p) => !p.id.startsWith('pay-seed-'));
  const removedCount = before - store.challans.length;
  saveStore(store);
  return { store, removedCount };
}

export function syncVehicleManualChallans(input: {
  regNo: string;
  portalsChecked: PortalId[];
  replaceSeeded?: boolean;
  challans: Array<{
    challanNo: string;
    portalId: PortalId;
    category: 'traffic' | 'rto' | 'overload' | 'court';
    offense: string;
    section: string;
    location: string;
    issuedDate: string;
    dueDate: string;
    amount: number;
    status: ChallanStatus;
    remarks?: string;
  }>;
}): {
  store: FleetStoreData;
  addedCount: number;
  updatedCount: number;
} {
  const store = loadStore();
  const cleanReg = input.regNo.trim().toUpperCase();
  const vehicle = store.vehicles.find((v) => v.regNo.toUpperCase() === cleanReg);
  if (!vehicle) {
    throw new Error('Vehicle not found in fleet.');
  }

  const nowIso = new Date().toISOString();

  if (input.replaceSeeded) {
    store.challans = store.challans.filter(
      (c) =>
        !(
          c.vehicleRegNo.toUpperCase() === cleanReg &&
          (c.id.startsWith('chl-seed-') || c.id.startsWith('chl-sync-')) &&
          !isChallanPaidLocked(c, store.payments)
        ),
    );
  }

  let addedCount = 0;
  let updatedCount = 0;

  for (const item of input.challans) {
    const cleanNo = item.challanNo.trim().toUpperCase();
    if (!cleanNo) continue;
    const portalId = VALID_PORTALS.has(item.portalId) ? item.portalId : 'parivahan_echallan';
    const existingIdx = store.challans.findIndex(
      (c) =>
        c.vehicleRegNo.toUpperCase() === cleanReg &&
        c.challanNo.toUpperCase() === cleanNo,
    );

    if (existingIdx >= 0) {
      const existing = store.challans[existingIdx];
      store.challans[existingIdx] = preservePaidChallanOnSync(
        existing,
        {
          ...existing,
          portalId,
          portalName: getPortalShortName(portalId),
          payUrl: getPortalPayUrl(portalId),
          category: item.category,
          offense: item.offense.trim() || existing.offense,
          section: item.section.trim() || existing.section,
          location: item.location.trim() || existing.location,
          issuedDate: item.issuedDate || existing.issuedDate,
          dueDate: item.dueDate || existing.dueDate,
          amount: item.amount,
          status: item.status,
          remarks: item.remarks?.trim() || existing.remarks,
          source: 'manual_portal',
        },
        store.payments,
      );
      updatedCount += 1;
    } else {
      const created: ChallanRecord = {
        id: `chl-man-${crypto.randomBytes(5).toString('hex')}`,
        challanNo: cleanNo,
        vehicleRegNo: vehicle.regNo,
        portalId,
        portalName: getPortalShortName(portalId),
        category: item.category,
        offense: item.offense.trim() || 'Traffic / RTO Violation',
        section: item.section.trim() || 'MV Act',
        location: item.location.trim() || vehicle.rtoName,
        state: vehicle.stateCode,
        issuedDate: item.issuedDate || nowIso.slice(0, 10),
        dueDate: item.dueDate || addDays(nowIso, 30),
        amount: item.amount,
        status: item.status,
        payUrl: getPortalPayUrl(portalId),
        remarks: item.remarks?.trim() || undefined,
        source: 'manual_portal',
      };
      store.challans.unshift(created);
      addedCount += 1;
    }
  }

  const validChecked = input.portalsChecked.filter((p) => VALID_PORTALS.has(p));
  const mergedPortals = Array.from(
    new Set([...(vehicle.lastCheckedPortals || []), ...validChecked]),
  );

  store.vehicles = store.vehicles.map((v) =>
    v.regNo.toUpperCase() === cleanReg
      ? {
          ...v,
          lastCheckedAt: nowIso,
          lastCheckedPortals: mergedPortals.length > 0 ? mergedPortals : ['parivahan_echallan'],
          liveSyncedAt: nowIso,
          lastSyncProvider: 'manual',
          lastSyncError: null,
        }
      : v,
  );

  const log: ScanLogEntry = {
    id: `scan-${crypto.randomBytes(4).toString('hex')}`,
    ranAt: nowIso,
    vehiclesScanned: 1,
    portalsChecked: validChecked.length > 0 ? validChecked : ['parivahan_echallan'],
    newChallansFound: addedCount,
    rtoUpdated: 1,
    mode: isLiveApiConfigured() ? 'live' : 'sandbox',
    trigger: 'manual',
  };
  store.scanLogs = [log, ...store.scanLogs].slice(0, 30);

  saveStore(store);
  return { store, addedCount, updatedCount };
}

export function updateAutoCheckConfig(input: {
  enabled: boolean;
  intervalHours: number;
  portalsEnabled: PortalId[];
  fetchProvider?: FetchProviderId;
  autoPaymentSyncEnabled?: boolean;
  paymentSyncIntervalMinutes?: number;
}): FleetStoreData {
  const store = loadStore();
  const filteredPortals = input.portalsEnabled.filter((p) => VALID_PORTALS.has(p));
  const safeHours = Math.min(168, Math.max(1, Math.round(input.intervalHours)));
  const fetchProvider: FetchProviderId =
    input.fetchProvider === 'api_sathi' || input.fetchProvider === 'echallan_app'
      ? input.fetchProvider
      : store.autoCheck.fetchProvider || 'echallan_app';
  const safePayMinutes =
    typeof input.paymentSyncIntervalMinutes === 'number' && Number.isFinite(input.paymentSyncIntervalMinutes)
      ? Math.min(1440, Math.max(15, Math.round(input.paymentSyncIntervalMinutes)))
      : store.autoCheck.paymentSyncIntervalMinutes ?? 60;
  const autoPaymentSyncEnabled =
    typeof input.autoPaymentSyncEnabled === 'boolean'
      ? input.autoPaymentSyncEnabled
      : store.autoCheck.autoPaymentSyncEnabled ?? true;

  store.autoCheck = {
    ...store.autoCheck,
    enabled: Boolean(input.enabled),
    intervalHours: safeHours,
    portalsEnabled: filteredPortals.length > 0 ? filteredPortals : ['parivahan_echallan', 'vahan_rto'],
    fetchProvider,
    autoPaymentSyncEnabled,
    paymentSyncIntervalMinutes: safePayMinutes,
    nextRunAt: input.enabled
      ? new Date(Date.now() + safeHours * 60 * 60 * 1000).toISOString()
      : null,
  };
  saveStore(store);
  return store;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? '');
  // Guard against spreadsheet formula injection (=, +, -, @, tab, CR)
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function exportFleetCsv(): string {
  const store = loadStore();
  const challansByReg = new Map<string, ChallanRecord[]>();
  for (const ch of store.challans) {
    const list = challansByReg.get(ch.vehicleRegNo) || [];
    list.push(ch);
    challansByReg.set(ch.vehicleRegNo, list);
  }

  const headers = [
    'S.NO',
    'REG.NO',
    'YEAR MFG',
    'MAKE',
    'RTO OFFICE',
    'CHASSIS NUMBER',
    'ENGINE NUMBER',
    'REGISTRATION DATE',
    'PENDING CHALLANS',
    'PENDING AMOUNT (INR)',
    'PAID AMOUNT (INR)',
    'FITNESS VALID UPTO',
    'TAX VALID UPTO',
    'PERMIT VALID UPTO',
    'INSURANCE VALID UPTO',
    'PUC VALID UPTO',
    'LAST CHECKED',
  ];

  const rows = store.vehicles.map((v) => {
    const list = challansByReg.get(v.regNo) || [];
    const unpaid = list.filter((c) => c.status !== 'paid');
    const paid = list.filter((c) => c.status === 'paid');
    const unpaidAmt = unpaid.reduce((s, c) => s + c.amount, 0);
    const paidAmt = paid.reduce((s, c) => s + c.amount, 0);

    return [
      v.sno,
      v.regNo,
      v.yearMfg,
      v.make,
      v.rtoName,
      v.chassisNo,
      v.engineNo,
      v.regDate,
      unpaid.length,
      unpaidAmt,
      paidAmt,
      v.rto.fitnessValidUpto,
      v.rto.taxValidUpto,
      v.rto.permitValidUpto,
      v.rto.insuranceValidUpto,
      v.rto.pucValidUpto,
      v.lastCheckedAt || 'Not Checked',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export function exportChallansCsv(filters?: {
  status?: string;
  vehicleRegNo?: string;
  portalId?: string;
}): string {
  const store = loadStore();
  const statusFilter = filters?.status?.trim().toLowerCase() || '';
  const regFilter = filters?.vehicleRegNo?.trim().toUpperCase() || '';
  const portalFilter = filters?.portalId?.trim() || '';

  const filtered = store.challans.filter((c) => {
    if (statusFilter === 'pending' && c.status === 'paid') return false;
    if (statusFilter && statusFilter !== 'all' && statusFilter !== 'pending' && c.status !== statusFilter) {
      return false;
    }
    if (regFilter && c.vehicleRegNo.toUpperCase() !== regFilter) return false;
    if (portalFilter && portalFilter !== 'all' && c.portalId !== portalFilter) return false;
    return true;
  });

  const headers = [
    'CHALLAN NUMBER',
    'VEHICLE REG NO',
    'STATUS',
    'AMOUNT (INR)',
    'ISSUED DATE',
    'DUE DATE',
    'OFFENSE',
    'SECTION',
    'LOCATION',
    'STATE',
    'PORTAL',
    'PAYMENT PORTAL URL',
    'PAYMENT REF / UTR',
    'PAYMENT MODE',
    'PAID AT',
  ];

  const rows = filtered.map((c) =>
    [
      c.challanNo,
      c.vehicleRegNo,
      c.status.toUpperCase(),
      c.amount,
      c.issuedDate,
      c.dueDate,
      c.offense,
      c.section,
      c.location,
      c.state,
      c.portalName,
      c.payUrl,
      c.paymentRef || '',
      c.paymentMode || '',
      c.paidAt || '',
    ]
      .map(escapeCsvCell)
      .join(','),
  );

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export function getAlertStateSnapshot(store = loadStore()): {
  alertConfig: AlertConfig;
  alertActiveItems: ActiveExpiryAlertItem[];
  alertLogs: AlertDispatchLog[];
  alertProviders: AlertProviderStatus;
} {
  const activeItems = evaluateExpiryAlerts(
    store.vehicles,
    store.alertConfig,
    store.expiryTrackers,
  );
  return {
    alertConfig: store.alertConfig,
    alertActiveItems: activeItems,
    alertLogs: (store.alertLogs || []).slice(0, 50),
    alertProviders: getAlertProviderStatus(store.alertConfig),
  };
}

export function updateAlertConfig(input: {
  enabled?: boolean;
  leadDays?: number;
  repeatEveryDays?: number;
  whatsappEnabled?: boolean;
  whatsappMode?: WhatsAppAlertMode;
  whatsappSender?: string;
  emailEnabled?: boolean;
  whatsappNumbers?: Array<{ id?: string; label?: string; phone?: string; enabled?: boolean }>;
  emails?: Array<{ id?: string; label?: string; email?: string; enabled?: boolean }>;
  documentTypes?: RtoDocumentKey[];
}): FleetStoreData {
  const store = loadStore();
  const prev = store.alertConfig;

  const leadDays =
    input.leadDays !== undefined
      ? Math.max(1, Math.min(180, Math.round(Number(input.leadDays) || 30)))
      : prev.leadDays;
  const repeatEveryDays =
    input.repeatEveryDays !== undefined
      ? Math.max(1, Math.min(60, Math.round(Number(input.repeatEveryDays) || 7)))
      : prev.repeatEveryDays;

  let whatsappNumbers: WhatsAppRecipient[] = prev.whatsappNumbers;
  if (Array.isArray(input.whatsappNumbers)) {
    const seen = new Set<string>();
    const normalized: WhatsAppRecipient[] = [];
    for (const raw of input.whatsappNumbers.slice(0, 25)) {
      const phone = normalizeWhatsAppPhone(raw?.phone);
      if (!phone || seen.has(phone)) continue;
      seen.add(phone);
      normalized.push({
        id:
          typeof raw.id === 'string' && /^[A-Za-z0-9_-]{3,40}$/.test(raw.id)
            ? raw.id
            : `wa-${crypto.randomBytes(4).toString('hex')}`,
        label: sanitizeAlertLabel(raw.label, 'Fleet Contact'),
        phone,
        enabled: raw.enabled !== false,
      });
    }
    whatsappNumbers = normalized;
  }

  let emails: EmailRecipient[] = prev.emails;
  if (Array.isArray(input.emails)) {
    const seen = new Set<string>();
    const normalized: EmailRecipient[] = [];
    for (const raw of input.emails.slice(0, 25)) {
      const email = normalizeEmailAddress(raw?.email);
      if (!email || seen.has(email)) continue;
      seen.add(email);
      normalized.push({
        id:
          typeof raw.id === 'string' && /^[A-Za-z0-9_-]{3,40}$/.test(raw.id)
            ? raw.id
            : `em-${crypto.randomBytes(4).toString('hex')}`,
        label: sanitizeAlertLabel(raw.label, 'Fleet Email'),
        email,
        enabled: raw.enabled !== false,
      });
    }
    emails = normalized;
  }

  let documentTypes: RtoDocumentKey[] = prev.documentTypes;
  if (Array.isArray(input.documentTypes)) {
    const valid = new Set<string>(ALL_RTO_DOC_KEYS);
    const filtered = input.documentTypes.filter((d): d is RtoDocumentKey => valid.has(d));
    if (filtered.length > 0) {
      documentTypes = Array.from(new Set(filtered));
    }
  }

  const nextMode: WhatsAppAlertMode =
    input.whatsappMode === 'meta_cloud' ||
    input.whatsappMode === 'webhook' ||
    input.whatsappMode === 'web_browser'
      ? input.whatsappMode
      : prev.whatsappMode || resolveEnvWhatsAppMode();
  const nextSender =
    input.whatsappSender !== undefined
      ? resolveWhatsAppSender(input.whatsappSender)
      : prev.whatsappSender || resolveWhatsAppSender();

  store.alertConfig = {
    ...prev,
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : prev.enabled,
    leadDays,
    repeatEveryDays,
    whatsappEnabled:
      input.whatsappEnabled !== undefined ? Boolean(input.whatsappEnabled) : prev.whatsappEnabled,
    whatsappMode: nextMode,
    whatsappSender: nextSender,
    emailEnabled: input.emailEnabled !== undefined ? Boolean(input.emailEnabled) : prev.emailEnabled,
    whatsappNumbers,
    emails,
    documentTypes,
  };

  store.expiryTrackers = pruneRenewedTrackers(
    store.vehicles,
    store.alertConfig,
    store.expiryTrackers,
  );
  saveStore(store);
  return store;
}

export function markDocumentRenewed(input: {
  regNo: string;
  docKey: RtoDocumentKey;
  newValidUpto: string;
}): { store: FleetStoreData; vehicle: Vehicle } {
  const store = loadStore();
  const cleanReg = input.regNo.trim().toUpperCase();
  const idx = store.vehicles.findIndex((v) => v.regNo.toUpperCase() === cleanReg);
  if (idx < 0) {
    throw new Error('Vehicle not found in fleet.');
  }
  const current = store.vehicles[idx];
  const updated: Vehicle = {
    ...current,
    rto: {
      ...current.rto,
      [input.docKey]: input.newValidUpto,
    },
  };
  store.vehicles[idx] = updated;

  const key = makeExpiryAlertKey(updated.regNo, input.docKey);
  delete store.expiryTrackers[key];
  store.expiryTrackers = pruneRenewedTrackers(
    store.vehicles,
    store.alertConfig,
    store.expiryTrackers,
  );
  saveStore(store);
  return { store, vehicle: updated };
}

function resolveEnabledEmailRecipients(store: FleetStoreData): EmailRecipient[] {
  if (!store.alertConfig.emailEnabled) return [];
  const enabled = store.alertConfig.emails.filter((r) => r.enabled);
  if (enabled.length > 0) return enabled;
  // Only fall back to registeredProfile.email if user has not added any email entries yet
  if (store.alertConfig.emails.length === 0 && store.registeredProfile?.email) {
    const primaryEmail = normalizeEmailAddress(store.registeredProfile.email);
    if (primaryEmail) {
      const seeded: EmailRecipient = {
        id: 'em-owner-primary',
        label: store.registeredProfile.companyName || 'Primary Fleet Email',
        email: primaryEmail,
        enabled: true,
      };
      store.alertConfig.emails = [seeded];
      return [seeded];
    }
  }
  return [];
}

function summarizeDeliveries(deliveries: AlertDeliveryResult[]): {
  smtpResponses: Array<{
    to: string;
    provider: string;
    messageId?: string;
    response: string;
  }>;
  errors: Array<{
    channel: 'whatsapp' | 'email';
    to: string;
    provider: string;
    error: string;
  }>;
} {
  const smtpResponses = deliveries
    .filter((d) => d.channel === 'email' && d.status === 'sent')
    .map((d) => ({
      to: d.destination,
      provider: d.provider,
      messageId: d.messageId,
      response: d.response || 'Accepted',
    }));

  const errors = deliveries
    .filter((d) => d.status === 'failed' && d.error)
    .map((d) => ({
      channel: d.channel,
      to: d.destination,
      provider: d.provider,
      error: d.error as string,
    }));

  return { smtpResponses, errors };
}

export async function runExpiryAlertSweep(options: {
  trigger: 'scheduled' | 'manual';
  forceResend?: boolean;
  itemKeys?: string[];
  markManualSent?: boolean;
}): Promise<{
  store: FleetStoreData;
  dispatched: boolean;
  dueItemsCount: number;
  sentCount: number;
  failedCount: number;
  manualReadyCount: number;
  deliveries: AlertDeliveryResult[];
  smtpResponses: Array<{ to: string; provider: string; messageId?: string; response: string }>;
  errors: Array<{ channel: 'whatsapp' | 'email'; to: string; provider: string; error: string }>;
  summary: string;
  whatsappMessage: string;
  emailSubject: string;
  emailText: string;
  logEntry: AlertDispatchLog | null;
}> {
  const store = loadStore();
  const now = new Date();
  const nowIso = now.toISOString();

  store.expiryTrackers = pruneRenewedTrackers(
    store.vehicles,
    store.alertConfig,
    store.expiryTrackers,
    now,
  );

  const allActive = evaluateExpiryAlerts(
    store.vehicles,
    store.alertConfig,
    store.expiryTrackers,
    now,
  );

  const keyFilter =
    Array.isArray(options.itemKeys) && options.itemKeys.length > 0
      ? new Set(options.itemKeys)
      : null;

  const targetItems = allActive.filter((item) => {
    if (keyFilter && !keyFilter.has(item.key)) return false;
    if (options.forceResend || options.markManualSent) return true;
    return item.reminderDueNow;
  });

  store.alertConfig.lastEvaluatedAt = nowIso;

  const waRecipients = store.alertConfig.whatsappEnabled
    ? store.alertConfig.whatsappNumbers.filter((r) => r.enabled)
    : [];
  const emailRecipients = resolveEnabledEmailRecipients(store);

  if (targetItems.length === 0) {
    saveStore(store);
    return {
      store,
      dispatched: false,
      dueItemsCount: 0,
      sentCount: 0,
      failedCount: 0,
      manualReadyCount: 0,
      deliveries: [],
      smtpResponses: [],
      errors: [],
      summary: 'No expiry reminders are due right now.',
      whatsappMessage: '',
      emailSubject: '',
      emailText: '',
      logEntry: null,
    };
  }

  // On scheduled background ticks, skip if no automated provider or no recipients are configured
  const providers = getAlertProviderStatus(store.alertConfig);
  const canAutoSendWa = waRecipients.length > 0 && providers.whatsappConfigured;
  const canAutoSendEmail = emailRecipients.length > 0 && providers.emailConfigured;

  if (options.trigger === 'scheduled' && !canAutoSendWa && !canAutoSendEmail) {
    saveStore(store);
    return {
      store,
      dispatched: false,
      dueItemsCount: targetItems.length,
      sentCount: 0,
      failedCount: 0,
      manualReadyCount: waRecipients.length + emailRecipients.length,
      deliveries: [],
      smtpResponses: [],
      errors: [],
      summary: 'Scheduled tick skipped (no automated provider configured).',
      whatsappMessage: '',
      emailSubject: '',
      emailText: '',
      logEntry: null,
    };
  }

  if (options.markManualSent) {
    const channelsUsed: ('whatsapp' | 'email')[] = [];
    if (waRecipients.length > 0) channelsUsed.push('whatsapp');
    if (emailRecipients.length > 0) channelsUsed.push('email');
    if (channelsUsed.length === 0) channelsUsed.push('whatsapp');

    const repeatMs = Math.max(1, store.alertConfig.repeatEveryDays) * 24 * 60 * 60 * 1000;
    const nextIso = new Date(now.getTime() + repeatMs).toISOString();

    for (const item of targetItems) {
      const existing = store.expiryTrackers[item.key];
      const sameCycle = existing && existing.trackedExpiryDate === item.validUpto;
      store.expiryTrackers[item.key] = {
        key: item.key,
        vehicleRegNo: item.vehicleRegNo,
        docKey: item.docKey,
        trackedExpiryDate: item.validUpto,
        firstRemindedAt: sameCycle && existing.firstRemindedAt ? existing.firstRemindedAt : nowIso,
        lastRemindedAt: nowIso,
        nextReminderAt: nextIso,
        reminderCount: sameCycle ? (existing.reminderCount || 0) + 1 : 1,
        lastChannel: channelsUsed,
      };
    }

    const logEntry: AlertDispatchLog = {
      id: `alt-${crypto.randomBytes(5).toString('hex')}`,
      dispatchedAt: nowIso,
      trigger: 'manual',
      itemCount: targetItems.length,
      summary: `Logged manual reminder sent for ${targetItems.length} expiring document(s). Next 7-day check scheduled.`,
      deliveries: [
        ...waRecipients.map((r) => ({
          channel: 'whatsapp' as const,
          recipientId: r.id,
          recipientLabel: r.label,
          destination: r.phone,
          status: 'sent' as const,
          provider: 'manual_whatsapp',
        })),
        ...emailRecipients.map((r) => ({
          channel: 'email' as const,
          recipientId: r.id,
          recipientLabel: r.label,
          destination: r.email,
          status: 'sent' as const,
          provider: 'manual_email',
        })),
      ],
    };

    store.alertLogs.unshift(logEntry);
    store.alertLogs = store.alertLogs.slice(0, 100);
    saveStore(store);

    return {
      store,
      dispatched: true,
      dueItemsCount: targetItems.length,
      sentCount: logEntry.deliveries.length,
      failedCount: 0,
      manualReadyCount: 0,
      deliveries: logEntry.deliveries,
      smtpResponses: [],
      errors: [],
      summary: logEntry.summary,
      whatsappMessage: '',
      emailSubject: '',
      emailText: '',
      logEntry,
    };
  }

  if (waRecipients.length === 0 && emailRecipients.length === 0) {
    const noRecipientErr =
      'No enabled Email or WhatsApp recipients configured. Add and enable at least one recipient to dispatch alerts.';
    const logEntry: AlertDispatchLog = {
      id: `alt-${crypto.randomBytes(5).toString('hex')}`,
      dispatchedAt: nowIso,
      trigger: options.trigger,
      itemCount: targetItems.length,
      summary: noRecipientErr,
      deliveries: [],
    };
    store.alertLogs.unshift(logEntry);
    store.alertLogs = store.alertLogs.slice(0, 100);
    saveStore(store);
    return {
      store,
      dispatched: false,
      dueItemsCount: targetItems.length,
      sentCount: 0,
      failedCount: 1,
      manualReadyCount: 0,
      deliveries: [],
      smtpResponses: [],
      errors: [{ channel: 'email', to: '(none)', provider: 'smtp', error: noRecipientErr }],
      summary: noRecipientErr,
      whatsappMessage: '',
      emailSubject: '',
      emailText: '',
      logEntry,
    };
  }

  const dispatchResult = await dispatchToRecipients({
    items: targetItems,
    config: store.alertConfig,
    whatsappRecipients: waRecipients,
    emailRecipients: emailRecipients,
    isTest: false,
  });

  // Advance 7-day reminder cadence only if at least one automated message was actually delivered
  if (dispatchResult.sentCount > 0) {
    const channelsSucceeded = Array.from(
      new Set(
        dispatchResult.deliveries
          .filter((d) => d.status === 'sent')
          .map((d) => d.channel),
      ),
    );
    const repeatMs = Math.max(1, store.alertConfig.repeatEveryDays) * 24 * 60 * 60 * 1000;
    const nextIso = new Date(now.getTime() + repeatMs).toISOString();

    for (const item of targetItems) {
      const existing = store.expiryTrackers[item.key];
      const sameCycle = existing && existing.trackedExpiryDate === item.validUpto;
      store.expiryTrackers[item.key] = {
        key: item.key,
        vehicleRegNo: item.vehicleRegNo,
        docKey: item.docKey,
        trackedExpiryDate: item.validUpto,
        firstRemindedAt: sameCycle && existing.firstRemindedAt ? existing.firstRemindedAt : nowIso,
        lastRemindedAt: nowIso,
        nextReminderAt: nextIso,
        reminderCount: sameCycle ? (existing.reminderCount || 0) + 1 : 1,
        lastChannel: channelsSucceeded,
      };
    }
  }

  const { smtpResponses, errors } = summarizeDeliveries(dispatchResult.deliveries);
  const sampleNames = targetItems
    .slice(0, 3)
    .map((i) => `${i.vehicleRegNo} ${RTO_DOCUMENT_META[i.docKey].shortLabel}`)
    .join(', ');

  const summary =
    dispatchResult.sentCount > 0
      ? `Delivered ${dispatchResult.sentCount} alert(s) for ${targetItems.length} expiring doc(s) (${sampleNames}${targetItems.length > 3 ? '...' : ''})${
          smtpResponses.length > 0
            ? ` · SMTP: ${smtpResponses.map((r) => `${r.to} [${r.response}]`).join('; ')}`
            : ''
        }${
          errors.length > 0
            ? ` · Failed (${errors.length}): ${errors.map((e) => `${e.to}: ${e.error}`).join('; ')}`
            : ''
        }`
      : errors.length > 0
        ? `Alert delivery failed (${errors.length} recipient${errors.length === 1 ? '' : 's'}): ${errors
            .map((e) => `${e.to} — ${e.error}`)
            .join('; ')}`
        : `WhatsApp manual link ready for ${targetItems.length} expiring doc(s).`;

  const logEntry: AlertDispatchLog = {
    id: `alt-${crypto.randomBytes(5).toString('hex')}`,
    dispatchedAt: nowIso,
    trigger: options.trigger,
    itemCount: targetItems.length,
    summary,
    deliveries: dispatchResult.deliveries,
  };

  store.alertLogs.unshift(logEntry);
  store.alertLogs = store.alertLogs.slice(0, 100);
  saveStore(store);

  return {
    store,
    dispatched: dispatchResult.sentCount > 0,
    dueItemsCount: targetItems.length,
    sentCount: dispatchResult.sentCount,
    failedCount: dispatchResult.failedCount,
    manualReadyCount: dispatchResult.manualReadyCount,
    deliveries: dispatchResult.deliveries,
    smtpResponses,
    errors,
    summary,
    whatsappMessage: dispatchResult.whatsappMessage,
    emailSubject: dispatchResult.emailSubject,
    emailText: dispatchResult.emailText,
    logEntry,
  };
}

export async function sendTestExpiryAlert(): Promise<{
  store: FleetStoreData;
  sentCount: number;
  failedCount: number;
  manualReadyCount: number;
  deliveries: AlertDeliveryResult[];
  smtpResponses: Array<{ to: string; provider: string; messageId?: string; response: string }>;
  errors: Array<{ channel: 'whatsapp' | 'email'; to: string; provider: string; error: string }>;
  summary: string;
  whatsappMessage: string;
  emailSubject: string;
  emailText: string;
  logEntry: AlertDispatchLog;
}> {
  const store = loadStore();
  const waRecipients = store.alertConfig.whatsappEnabled
    ? store.alertConfig.whatsappNumbers.filter((r) => r.enabled)
    : [];
  const emailRecipients = resolveEnabledEmailRecipients(store);

  if (waRecipients.length === 0 && emailRecipients.length === 0) {
    const noRecipientErr =
      'No enabled Email or WhatsApp recipients configured. Add and enable at least one Email Recipient (e.g. harjeetgs.hs@gmail.com) and try again.';
    const logEntry: AlertDispatchLog = {
      id: `alt-test-${crypto.randomBytes(4).toString('hex')}`,
      dispatchedAt: new Date().toISOString(),
      trigger: 'test',
      itemCount: 0,
      summary: noRecipientErr,
      deliveries: [],
    };
    store.alertLogs.unshift(logEntry);
    store.alertLogs = store.alertLogs.slice(0, 100);
    saveStore(store);
    return {
      store,
      sentCount: 0,
      failedCount: 1,
      manualReadyCount: 0,
      deliveries: [],
      smtpResponses: [],
      errors: [{ channel: 'email', to: '(none)', provider: 'smtp', error: noRecipientErr }],
      summary: noRecipientErr,
      whatsappMessage: '',
      emailSubject: '',
      emailText: '',
      logEntry,
    };
  }

  const result = await dispatchToRecipients({
    items: [],
    config: store.alertConfig,
    whatsappRecipients: waRecipients,
    emailRecipients: emailRecipients,
    isTest: true,
  });

  const { smtpResponses, errors } = summarizeDeliveries(result.deliveries);
  const summary =
    result.sentCount > 0
      ? `Test alert delivered to ${result.sentCount} recipient(s)${
          smtpResponses.length > 0
            ? ` · SMTP: ${smtpResponses
                .map((r) => `${r.to} [${r.response}${r.messageId ? ` · id=${r.messageId}` : ''}]`)
                .join('; ')}`
            : ''
        }${
          errors.length > 0
            ? ` · Failed (${errors.length}): ${errors.map((e) => `${e.to}: ${e.error}`).join('; ')}`
            : ''
        }`
      : errors.length > 0
        ? `Test alert failed (${errors.length} recipient${errors.length === 1 ? '' : 's'}): ${errors
            .map((e) => `${e.to} — ${e.error}`)
            .join('; ')}`
        : 'WhatsApp test link ready (no enabled Email recipients configured).';

  const logEntry: AlertDispatchLog = {
    id: `alt-test-${crypto.randomBytes(4).toString('hex')}`,
    dispatchedAt: new Date().toISOString(),
    trigger: 'test',
    itemCount: 0,
    summary,
    deliveries: result.deliveries,
  };

  store.alertLogs.unshift(logEntry);
  store.alertLogs = store.alertLogs.slice(0, 100);
  saveStore(store);

  return {
    store,
    sentCount: result.sentCount,
    failedCount: result.failedCount,
    manualReadyCount: result.manualReadyCount,
    deliveries: result.deliveries,
    smtpResponses,
    errors,
    summary,
    whatsappMessage: result.whatsappMessage,
    emailSubject: result.emailSubject,
    emailText: result.emailText,
    logEntry,
  };
}

export function getRegisteredProfile(store = loadStore()): RegisteredUserProfile {
  return store.registeredProfile || createDefaultRegisteredProfile();
}

export function updateRegisteredProfile(input: {
  companyName: string;
  contactName?: string;
  email: string;
  phone: string;
  cityState?: string;
}): { store: FleetStoreData; profile: RegisteredUserProfile } {
  const store = loadStore();
  const prev = getRegisteredProfile(store);
  const next: RegisteredUserProfile = {
    companyName: sanitizeAlertLabel(input.companyName, prev.companyName),
    contactName: sanitizeAlertLabel(input.contactName ?? input.companyName, prev.contactName),
    email: input.email.trim().toLowerCase(),
    phone: input.phone.trim(),
    cityState: sanitizeAlertLabel(input.cityState ?? prev.cityState, prev.cityState),
    updatedAt: new Date().toISOString(),
  };
  store.registeredProfile = next;
  saveStore(store);
  return { store, profile: next };
}

export function getLegalConsent(store = loadStore()): LegalConsentRecord | null {
  return store.legalConsent || null;
}

export function recordLegalConsent(input: {
  acceptedByName: string;
  organization: string;
  email: string;
  phone: string;
  place: string;
  dependencyConsent: boolean;
  indemnificationConsent: boolean;
  userAgent?: string;
}): { store: FleetStoreData; legalConsent: LegalConsentRecord } {
  const store = loadStore();
  const record: LegalConsentRecord = {
    accepted: true,
    version: LEGAL_AGREEMENT_VERSION,
    acceptedAt: new Date().toISOString(),
    acceptedByName: sanitizeAlertLabel(input.acceptedByName, 'Authorized User').slice(0, 80),
    organization: sanitizeAlertLabel(input.organization, store.registeredProfile.companyName).slice(0, 100),
    email: input.email.trim().toLowerCase().slice(0, 120),
    phone: input.phone.trim().slice(0, 20),
    place: sanitizeAlertLabel(input.place, 'India').slice(0, 80),
    dependencyConsent: Boolean(input.dependencyConsent),
    indemnificationConsent: Boolean(input.indemnificationConsent),
    userAgent: input.userAgent ? input.userAgent.slice(0, 180) : undefined,
  };
  store.legalConsent = record;
  saveStore(store);
  return { store, legalConsent: record };
}

export function buildSanitizedStoreForInstaller(): string {
  const store = loadStore();
  const sanitized = {
    ...store,
    // Require each target installation user to execute fresh legal terms & consent
    legalConsent: null,
  };
  return JSON.stringify(sanitized, null, 2);
}




