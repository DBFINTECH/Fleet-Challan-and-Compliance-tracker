export type ChallanStatus = 'unpaid' | 'court' | 'paid' | 'disputed';

export type PortalId = string;

export type PortalRegion =
  | 'National'
  | 'North'
  | 'West & Central'
  | 'South'
  | 'East & North-East';

export type PortalCategory =
  | 'National Hub'
  | 'Traffic & RTO'
  | 'State RTO'
  | 'Virtual Court'
  | 'Highway & Permit';

export type PaymentMode =
  | 'Parivahan e-Challan Gateway'
  | 'Virtual Court e-Pay'
  | 'State Traffic Portal Gateway'
  | 'Vahan RTO Portal'
  | 'UPI Direct QR / Link'
  | 'UPI / Bharat BillPay'
  | 'NEFT / RTGS Treasury'
  | 'Lok Adalat Settlement'
  | 'RTO Counter Cash/DD';

export type VehicleCheckState = 'clear' | 'pending_dues' | 'rto_alert' | 'missing_info' | 'unchecked';

export type FetchProviderId = 'echallan_app' | 'api_sathi';

export type WhatsAppAlertMode = 'meta_cloud' | 'webhook' | 'web_browser';

export type VltdStatusState =
  | 'active'
  | 'inactive'
  | 'expired'
  | 'not_fitted'
  | 'not_available';

export interface VltdStatusInfo {
  status: VltdStatusState;
  validUpto?: string;
  deviceImei?: string;
  manufacturer?: string;
  deviceId?: string;
  activatedOn?: string;
  lastPingAt?: string;
  source?: string;
  checkedAt?: string;
  rawStatus?: string;
}

export interface NationalPermitInfo {
  permitNumber?: string;
  permitType?: string;
  issuedBy?: string;
  validFrom?: string;
  validUpto?: string;
  source?: string;
  checkedAt?: string;
  rawStatus?: string;
}

export interface RtoComplianceDates {
  fitnessValidUpto: string;
  taxValidUpto: string;
  permitValidUpto: string;
  insuranceValidUpto: string;
  pucValidUpto: string;
}

export interface Vehicle {
  sno: number;
  regNo: string;
  yearMfg: number;
  chassisNo: string;
  engineNo: string;
  regDate: string;
  stateCode: string;
  rtoCode: string;
  rtoName: string;
  make: string;
  lastCheckedAt: string | null;
  lastCheckedPortals: PortalId[];
  liveSyncedAt?: string | null;
  rtoSyncedAt?: string | null;
  lastSyncProvider?: 'echallan_app' | 'api_sathi' | 'indian_endpoint' | 'manual' | null;
  lastSyncError?: {
    code: string;
    httpStatus: number;
    message: string;
    at: string;
  } | null;
  rto: RtoComplianceDates;
  permitMeta?: NationalPermitInfo;
  vltd?: VltdStatusInfo;
  notes?: string;
}

export type ChallanDisplayType =
  | 'Court Payable'
  | 'Court After Virtual'
  | 'Regular e-Challan'
  | 'Virtual Court'
  | 'Disputed'
  | 'Paid';

export interface ChallanRecord {
  id: string;
  challanNo: string;
  vehicleRegNo: string;
  portalId: PortalId;
  portalName: string;
  category: 'traffic' | 'rto' | 'overload' | 'court';
  offense: string;
  section: string;
  location: string;
  state: string;
  issuedDate: string;
  dueDate: string;
  amount: number;
  echallanPrice?: number;
  discountAmount?: number;
  discountPercent?: number;
  challanType?: ChallanDisplayType;
  receiptReported?: boolean;
  status: ChallanStatus;
  payUrl: string;
  paymentRef?: string;
  paymentMode?: PaymentMode;
  paidAt?: string;
  remarks?: string;
  source: 'auto_sync' | 'manual_portal';
}

export interface PortalInfo {
  id: PortalId;
  name: string;
  shortName: string;
  stateCode: string;
  region: PortalRegion;
  portalType: PortalCategory;
  authority: string;
  coverage: string;
  checkUrl: string;
  payUrl: string;
  rtoUrl?: string;
  rtoLabel?: string;
  requiresLast5: boolean;
  description: string;
  relevantStates: string[];
}

export interface PaymentTransaction {
  id: string;
  receiptNo: string;
  challanIds: string[];
  challanNumbers: string[];
  vehicleRegNos: string[];
  totalAmount: number;
  mode: PaymentMode;
  portalName: string;
  referenceNo: string;
  paidAt: string;
  remarks: string;
  savedReceiptFile?: string;
  savedReceiptPath?: string;
  originalReceiptFile?: string;
}

export interface AutoCheckConfig {
  enabled: boolean;
  intervalHours: number;
  portalsEnabled: PortalId[];
  fetchProvider?: FetchProviderId;
  lastRunAt: string | null;
  nextRunAt: string | null;
  autoPaymentSyncEnabled?: boolean;
  paymentSyncIntervalMinutes?: number;
  lastPaymentSyncAt?: string | null;
  lastNewlyPaidCount?: number;
}

export interface ScanLogEntry {
  id: string;
  ranAt: string;
  vehiclesScanned: number;
  portalsChecked: PortalId[];
  newChallansFound: number;
  rtoUpdated: number;
  paidUpdated?: number;
  mode: 'live' | 'sandbox';
  trigger: 'manual' | 'scheduled';
}

export interface EchallanAppStatus {
  configured: boolean;
  baseUrlHost: string;
}

export interface ApiSathiStatus {
  configured: boolean;
  baseUrlHost: string;
}

export interface SyncProgressSummary {
  totalVehicles: number;
  syncedCount: number;
  pendingCount: number;
  failedCount: number;
  pendingRegNos: string[];
}

export type RtoDocumentKey = keyof RtoComplianceDates;

export interface WhatsAppRecipient {
  id: string;
  label: string;
  phone: string;
  enabled: boolean;
}

export interface EmailRecipient {
  id: string;
  label: string;
  email: string;
  enabled: boolean;
}

export interface AlertConfig {
  enabled: boolean;
  leadDays: number;
  repeatEveryDays: number;
  whatsappEnabled: boolean;
  whatsappMode?: WhatsAppAlertMode;
  whatsappSender?: string;
  emailEnabled: boolean;
  whatsappNumbers: WhatsAppRecipient[];
  emails: EmailRecipient[];
  documentTypes: RtoDocumentKey[];
  lastEvaluatedAt: string | null;
}

export interface ExpiryReminderTracker {
  key: string;
  vehicleRegNo: string;
  docKey: RtoDocumentKey;
  trackedExpiryDate: string;
  firstRemindedAt: string | null;
  lastRemindedAt: string | null;
  nextReminderAt: string | null;
  reminderCount: number;
  lastChannel: ('whatsapp' | 'email')[];
}

export interface AlertDeliveryResult {
  channel: 'whatsapp' | 'email';
  recipientId: string;
  recipientLabel: string;
  destination: string;
  status: 'sent' | 'manual_ready' | 'failed';
  provider: string;
  messageId?: string;
  launchUrl?: string;
  response?: string;
  error?: string;
}

export interface AlertDispatchLog {
  id: string;
  dispatchedAt: string;
  trigger: 'scheduled' | 'manual' | 'test';
  itemCount: number;
  summary: string;
  deliveries: AlertDeliveryResult[];
}

export interface ActiveExpiryAlertItem {
  key: string;
  vehicleRegNo: string;
  rtoName: string;
  docKey: RtoDocumentKey;
  docLabel: string;
  validUpto: string;
  daysRemaining: number;
  severity: 'expired' | 'critical' | 'upcoming';
  reminderDueNow: boolean;
  reminderNumber: number;
  reminderCount: number;
  lastRemindedAt: string | null;
  nextReminderAt: string | null;
}

export interface AlertProviderStatus {
  whatsappConfigured: boolean;
  whatsappProvider: 'meta_cloud' | 'webhook' | 'local_service' | 'twilio' | 'web_browser' | 'manual_link';
  whatsappMode?: WhatsAppAlertMode;
  whatsappSender?: string;
  metaConfigured?: boolean;
  webhookConfigured?: boolean;
  localServiceConfigured?: boolean;
  emailConfigured: boolean;
  emailProvider: 'smtp' | 'resend' | 'manual_link';
}

export interface RegisteredUserProfile {
  companyName: string;
  contactName: string;
  email: string;
  phone: string;
  cityState: string;
  updatedAt: string;
}

export interface LegalConsentRecord {
  version: string;
  accepted: boolean;
  acceptedAt: string | null;
  acceptedByName: string;
  organization: string;
  email: string;
  phone: string;
  place: string;
  dependencyConsent: boolean;
  indemnificationConsent: boolean;
  userAgent?: string;
}

export interface NetworkAccessInfo {
  hostname: string;
  port: number;
  bindHost: string;
  localUrl: string;
  requestUrl: string;
  lanUrls: string[];
  connectedClients: number;
  revision: number;
  multiSystemEnabled: boolean;
}

export interface FleetApiResponse {
  vehicles: Vehicle[];
  challans: ChallanRecord[];
  payments: PaymentTransaction[];
  portals: PortalInfo[];
  autoCheck: AutoCheckConfig;
  scanLogs: ScanLogEntry[];
  echallanAppStatus: EchallanAppStatus;
  apiSathiStatus?: ApiSathiStatus;
  fetchProvider?: FetchProviderId;
  syncProgress: SyncProgressSummary;
  alertConfig: AlertConfig;
  alertActiveItems: ActiveExpiryAlertItem[];
  alertLogs: AlertDispatchLog[];
  alertProviders: AlertProviderStatus;
  registeredProfile: RegisteredUserProfile;
  legalConsent?: LegalConsentRecord | null;
  apiMode: 'live' | 'sandbox';
  storeRevision?: number;
}

export type DisplayTheme = 'light' | 'dark' | 'fantasy';

export interface DeveloperProfile {
  name: string;
  email: string;
}

export type ActiveNavSection =
  | 'overview'
  | 'challans'
  | 'rto'
  | 'alerts'
  | 'reports'
  | 'portals'
  | 'payments'
  | 'autocheck'
  | 'settings';
