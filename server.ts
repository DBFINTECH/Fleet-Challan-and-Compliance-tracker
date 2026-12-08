import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OFFICIAL_PORTALS } from './src/data/initialFleet.ts';
import type {
  ChallanStatus,
  FetchProviderId,
  PaymentMode,
  PortalId,
  RtoDocumentKey,
  VltdStatusInfo,
  VltdStatusState,
  WhatsAppAlertMode,
} from './src/types/fleet.ts';
import {
  addManualChallan,
  addOrUpdateVehicle,
  applyVahanVehicleDetails,
  buildSanitizedStoreForInstaller,
  clearSampleChallans,
  deleteChallan,
  deleteVehicle,
  editVehicleDetails,
  exportChallansCsv,
  exportFleetCsv,
  getAlertStateSnapshot,
  getEchallanAppStatus,
  getLegalConsent,
  getRegisteredProfile,
  getSelectedFetchProvider,
  getStoreRevision,
  getSyncProgressSummary,
  isLiveApiConfigured,
  loadStore,
  markDocumentRenewed,
  recordAutoCapturedReceipt,
  recordChallanPayments,
  recordLegalConsent,
  recordVehicleSyncError,
  restoreNewerClientSnapshot,
  runExpiryAlertSweep,
  runPortalCheck,
  sendTestExpiryAlert,
  setSelectedFetchProvider,
  subscribeStoreChanges,
  syncVehicleFromEchallanApp,
  syncVehicleManualChallans,
  syncVehiclesCompliance,
  syncVehiclesNationalPermit,
  syncVehiclesVltd,
  syncNewlyPaidChallansFromPortal,
  updateAlertConfig,
  updateAutoCheckConfig,
  updateChallanStatus,
  updateRegisteredProfile,
} from './server/store.ts';
import {
  normalizePaymentMode,
  parsePaymentReceiptWithAi,
  readPortalCaptchaWithAi,
} from './server/paymentAutomation.ts';
import {
  ALL_RTO_DOC_KEYS,
  normalizeEmailAddress,
  normalizeWhatsAppPhone,
} from './server/alertNotifier.ts';
import { buildZipArchive, generateOfflineInstallerPackage } from './server/offlineInstaller.ts';
import { buildWhatsAppLocalPackageZip } from './server/waLocalPackage.ts';
import { renderLegalAgreementPdf } from './server/legalAgreement.ts';
import {
  buildWindowsAutoPayLauncherBat,
  resolveOfficialPayPortal,
} from './server/portalAutoPayLauncher.ts';
import { buildAutoCaptchaExtensionZip } from './server/autoCaptchaExtension.ts';
import {
  buildReportDataset,
  renderReportCsv,
  renderReportExcel,
  renderReportPdf,
  type ReportFormat,
  type ReportViewType,
} from './server/reportGenerator.ts';
import {
  buildChallanSlipPdf,
  buildPaymentReceiptPdf,
  safePdfFilename,
} from './server/challanPdf.ts';
import {
  listSavedReceiptFiles,
  readSavedReceiptBuffer,
  saveGeneratedReceiptPdf,
} from './server/receiptVault.ts';
import { prepareZeroExtensionGateway } from './server/portalGatewayBridge.ts';
import {
  requestParivahanOtp,
  startParivahanOtpSession,
  verifyParivahanOtpAndFetch,
} from './server/parivahanOtp.ts';
import {
  EchallanAppClient,
  EchallanAppError,
  validateNormalizedRcNo,
} from './server/echallanAppClient.ts';
import { ApiSathiClient, getApiSathiStatus } from './server/apiSathiClient.ts';

const VALID_PORTAL_IDS = new Set<string>(OFFICIAL_PORTALS.map((p) => p.id));
const VALID_STATUSES = new Set<string>(['unpaid', 'court', 'paid', 'disputed']);
const VALID_CATEGORIES = new Set<string>(['traffic', 'rto', 'overload', 'court']);
const VALID_REPORT_VIEWS = new Set<string>([
  'executive_summary',
  'challans',
  'rto_compliance',
  'payments',
  'vehicle_liability',
]);
const VALID_PAYMENT_MODES = new Set<string>([
  'Parivahan e-Challan Gateway',
  'Virtual Court e-Pay',
  'State Traffic Portal Gateway',
  'Vahan RTO Portal',
  'UPI Direct QR / Link',
  'UPI / Bharat BillPay',
  'NEFT / RTGS Treasury',
  'Lok Adalat Settlement',
  'RTO Counter Cash/DD',
]);

const REG_NO_PATTERN = /^[A-Z0-9-]{5,20}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const VALID_RTO_DOC_KEYS = new Set<string>(ALL_RTO_DOC_KEYS);

function getLanNetworkUrls(port: number): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (
        info.family === 'IPv4' &&
        !info.internal &&
        info.address &&
        !info.address.startsWith('169.254.')
      ) {
        const u = `http://${info.address}:${port}`;
        if (!seen.has(u)) {
          seen.add(u);
          urls.push(u);
        }
      }
    }
  }
  return urls;
}

function parseFetchProvider(raw: unknown): FetchProviderId | undefined {
  if (raw === 'api_sathi' || raw === 'echallan_app') return raw;
  return undefined;
}

function buildResponsePayload(store = loadStore()) {
  return {
    vehicles: store.vehicles,
    challans: store.challans,
    payments: store.payments,
    portals: OFFICIAL_PORTALS,
    autoCheck: store.autoCheck,
    scanLogs: store.scanLogs,
    echallanAppStatus: getEchallanAppStatus(),
    apiSathiStatus: getApiSathiStatus(),
    fetchProvider: getSelectedFetchProvider(store),
    syncProgress: getSyncProgressSummary(store),
    ...getAlertStateSnapshot(store),
    registeredProfile: getRegisteredProfile(store),
    legalConsent: getLegalConsent(store),
    apiMode: isLiveApiConfigured() ? 'live' : 'sandbox',
    storeRevision: getStoreRevision(),
  };
}

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  // Multi-system LAN & cross-origin headers (compatible with AI Studio iframe & office LAN browsers)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.path.startsWith('/api/') && req.path !== '/api/events') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Real-time multi-system sync via Server-Sent Events (SSE)
  const sseClients = new Set<express.Response>();
  const broadcastSse = (event: string, data: Record<string, unknown>) => {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(chunk);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  subscribeStoreChanges((info) => {
    broadcastSse('store:updated', {
      revision: info.revision,
      updatedAt: info.updatedAt,
      connectedClients: sseClients.size,
    });
  });

  setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(': keepalive\n\n');
      } catch {
        sseClients.delete(client);
      }
    }
  }, 25_000);

  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    sseClients.add(res);
    const connectedPayload = {
      revision: getStoreRevision(),
      connectedClients: sseClients.size,
      updatedAt: new Date().toISOString(),
    };
    res.write(`event: connected\ndata: ${JSON.stringify(connectedPayload)}\n\n`);
    broadcastSse('presence', { connectedClients: sseClients.size });

    req.on('close', () => {
      sseClients.delete(res);
      broadcastSse('presence', { connectedClients: sseClients.size });
    });
  });

  // GET network access URLs & live connected multi-system count
  app.get('/api/network/info', (req, res) => {
    const protoHeader = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const hostHeader = (req.headers['x-forwarded-host'] as string) || req.get('host') || `127.0.0.1:${PORT}`;
    const proto = protoHeader.split(',')[0].trim();
    const host = hostHeader.split(',')[0].trim();
    res.json({
      hostname: os.hostname(),
      port: PORT,
      bindHost: '0.0.0.0',
      localUrl: `http://127.0.0.1:${PORT}`,
      requestUrl: `${proto}://${host}`,
      lanUrls: getLanNetworkUrls(PORT),
      connectedClients: sseClients.size,
      revision: getStoreRevision(),
      multiSystemEnabled: true,
    });
  });

  // GET full fleet & challan dashboard payload
  app.get('/api/fleet', (_req, res) => {
    res.json(buildResponsePayload());
  });

  // POST add single vehicle
  app.post('/api/vehicles', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const regNo = typeof body.regNo === 'string' ? body.regNo.trim().toUpperCase() : '';
    const yearMfg = Number(body.yearMfg);
    const chassisNo = typeof body.chassisNo === 'string' ? body.chassisNo.trim().toUpperCase() : '';
    const engineNo = typeof body.engineNo === 'string' ? body.engineNo.trim().toUpperCase() : '';
    const regDate = typeof body.regDate === 'string' ? body.regDate.trim().slice(0, 20) : '—';
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : undefined;

    if (!REG_NO_PATTERN.test(regNo)) {
      res.status(400).json({ error: 'Enter a valid registration number (e.g. MP-13-AN-8099).' });
      return;
    }
    if (!Number.isInteger(yearMfg) || yearMfg < 1990 || yearMfg > 2035) {
      res.status(400).json({ error: 'Enter a valid manufacturing year between 1990 and 2035.' });
      return;
    }
    if (chassisNo.length > 35 || engineNo.length > 40) {
      res.status(400).json({ error: 'Chassis or Engine number exceeds maximum allowed length.' });
      return;
    }

    const { store, vehicle, created } = addOrUpdateVehicle({
      regNo,
      yearMfg,
      chassisNo,
      engineNo,
      regDate,
      notes,
    });
    res.status(created ? 201 : 200).json({ vehicle, created, ...buildResponsePayload(store) });
  });

  // PUT update existing vehicle details, registration rename, or RTO compliance dates
  app.put('/api/vehicles/:regNo', (req, res) => {
    const regNo = decodeURIComponent(req.params.regNo).trim().toUpperCase();
    if (!REG_NO_PATTERN.test(regNo)) {
      res.status(400).json({ error: 'Invalid registration number.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const current = loadStore().vehicles.find((v) => v.regNo.toUpperCase() === regNo);
    if (!current) {
      res.status(404).json({ error: 'Vehicle not found in fleet.' });
      return;
    }

    const rawNewReg =
      typeof body.newRegNo === 'string'
        ? body.newRegNo.trim().toUpperCase().replace(/\s+/g, '-')
        : typeof body.regNo === 'string'
          ? body.regNo.trim().toUpperCase().replace(/\s+/g, '-')
          : undefined;
    if (rawNewReg !== undefined && !REG_NO_PATTERN.test(rawNewReg)) {
      res.status(400).json({ error: 'Enter a valid registration number (e.g. MP-13-AN-8099).' });
      return;
    }

    const yearMfg = body.yearMfg !== undefined ? Number(body.yearMfg) : current.yearMfg;
    if (!Number.isInteger(yearMfg) || yearMfg < 1990 || yearMfg > 2035) {
      res.status(400).json({ error: 'Invalid manufacturing year (1990–2035).' });
      return;
    }

    const chassisNo = typeof body.chassisNo === 'string' ? body.chassisNo.trim().slice(0, 35) : current.chassisNo;
    const engineNo = typeof body.engineNo === 'string' ? body.engineNo.trim().slice(0, 40) : current.engineNo;
    const regDate = typeof body.regDate === 'string' ? body.regDate.trim().slice(0, 20) : current.regDate;
    const make = typeof body.make === 'string' ? body.make.trim().slice(0, 60) : undefined;
    const rtoName = typeof body.rtoName === 'string' ? body.rtoName.trim().slice(0, 60) : undefined;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : current.notes;

    const rtoRaw = (body.rto && typeof body.rto === 'object' ? body.rto : {}) as Record<string, unknown>;
    const rtoPatch: Record<string, string> = {};
    for (const key of [
      'fitnessValidUpto',
      'taxValidUpto',
      'permitValidUpto',
      'insuranceValidUpto',
      'pucValidUpto',
    ]) {
      const val = rtoRaw[key];
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed === '' || trimmed.toUpperCase() === 'LIFETIME' || DATE_PATTERN.test(trimmed)) {
          rtoPatch[key] = trimmed.toUpperCase() === 'LIFETIME' ? 'LIFETIME' : trimmed;
        }
      }
    }

    const VALID_VLTD_STATES = new Set<VltdStatusState>([
      'active',
      'inactive',
      'expired',
      'not_fitted',
      'not_available',
    ]);
    let vltdPatch: Partial<VltdStatusInfo> | undefined;
    if (body.vltd && typeof body.vltd === 'object') {
      const vltdRaw = body.vltd as Record<string, unknown>;
      const statusCandidate = typeof vltdRaw.status === 'string' ? vltdRaw.status.trim().toLowerCase() : '';
      const validUptoCandidate = typeof vltdRaw.validUpto === 'string' ? vltdRaw.validUpto.trim() : undefined;
      const cleanValidUpto =
        validUptoCandidate === ''
          ? ''
          : validUptoCandidate && DATE_PATTERN.test(validUptoCandidate)
            ? validUptoCandidate
            : undefined;
      vltdPatch = {
        status: VALID_VLTD_STATES.has(statusCandidate as VltdStatusState)
          ? (statusCandidate as VltdStatusState)
          : undefined,
        validUpto: cleanValidUpto,
        deviceImei:
          typeof vltdRaw.deviceImei === 'string'
            ? vltdRaw.deviceImei.trim().replace(/[^a-zA-Z0-9-]/g, '').slice(0, 32)
            : undefined,
        manufacturer:
          typeof vltdRaw.manufacturer === 'string'
            ? vltdRaw.manufacturer.trim().slice(0, 80)
            : undefined,
        deviceId:
          typeof vltdRaw.deviceId === 'string'
            ? vltdRaw.deviceId.trim().slice(0, 60)
            : undefined,
        source: 'manual',
      };
    }

    try {
      const { store, vehicle, renamedFrom } = editVehicleDetails(regNo, {
        newRegNo: rawNewReg,
        yearMfg,
        make,
        rtoName,
        chassisNo,
        engineNo,
        regDate,
        notes,
        rto: rtoPatch,
        vltd: vltdPatch,
      });
      res.json({ vehicle, renamedFrom, ...buildResponsePayload(store) });
    } catch (err) {
      if (err instanceof Error && err.message === 'DUPLICATE_REG_NO') {
        res.status(409).json({ error: `Vehicle ${rawNewReg} already exists in the fleet register.` });
        return;
      }
      if (err instanceof Error && err.message === 'VEHICLE_NOT_FOUND') {
        res.status(404).json({ error: 'Vehicle not found in fleet.' });
        return;
      }
      res.status(500).json({ error: 'Unable to update vehicle details.' });
    }
  });

  // DELETE remove a vehicle (and optionally its challans) from the fleet register
  app.delete('/api/vehicles/:regNo', (req, res) => {
    const regNo = decodeURIComponent(req.params.regNo).trim().toUpperCase();
    if (!REG_NO_PATTERN.test(regNo)) {
      res.status(400).json({ error: 'Invalid registration number.' });
      return;
    }
    const keepChallans = req.query.keepChallans === 'true';
    try {
      const { store, deletedVehicle, removedChallans } = deleteVehicle(regNo, !keepChallans);
      res.json({
        deletedRegNo: deletedVehicle.regNo,
        removedChallans,
        ...buildResponsePayload(store),
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'VEHICLE_NOT_FOUND') {
        res.status(404).json({ error: 'Vehicle not found in fleet.' });
        return;
      }
      res.status(500).json({ error: 'Unable to delete vehicle.' });
    }
  });

  // POST bulk import vehicles from parsed spreadsheet/CSV rows
  app.post('/api/vehicles/import', (req, res) => {
    const body = req.body as { rows?: unknown };
    if (!Array.isArray(body.rows) || body.rows.length === 0 || body.rows.length > 500) {
      res.status(400).json({ error: 'Provide between 1 and 500 vehicle rows to import.' });
      return;
    }

    let createdCount = 0;
    let updatedCount = 0;
    let latestStore = loadStore();

    for (const raw of body.rows) {
      if (!raw || typeof raw !== 'object') continue;
      const row = raw as Record<string, unknown>;
      const regNo = typeof row.regNo === 'string' ? row.regNo.trim().toUpperCase().replace(/\s+/g, '-') : '';
      if (!REG_NO_PATTERN.test(regNo)) continue;
      const yearNum = Number(row.yearMfg);
      const yearMfg = Number.isInteger(yearNum) && yearNum >= 1990 && yearNum <= 2035 ? yearNum : 2024;
      const chassisNo = typeof row.chassisNo === 'string' ? row.chassisNo.trim().slice(0, 35) : '';
      const engineNo = typeof row.engineNo === 'string' ? row.engineNo.trim().slice(0, 40) : '';
      const regDate = typeof row.regDate === 'string' ? row.regDate.trim().slice(0, 20) : '—';

      const result = addOrUpdateVehicle({ regNo, yearMfg, chassisNo, engineNo, regDate });
      latestStore = result.store;
      if (result.created) createdCount += 1;
      else updatedCount += 1;
    }

    res.json({
      createdCount,
      updatedCount,
      ...buildResponsePayload(latestStore),
    });
  });

  // POST select active live fetch provider (eChallan.app vs API Sathi)
  app.post('/api/providers/select', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const provider = parseFetchProvider(body.provider);
    if (!provider) {
      res.status(400).json({ error: 'Select a valid provider: echallan_app or api_sathi.' });
      return;
    }
    const store = setSelectedFetchProvider(provider);
    res.json({ ok: true, provider, ...buildResponsePayload(store) });
  });

  // POST live-sync RTO vehicle compliance dates (Fitness, Road Tax, Insurance, PUC, Permit) from Vahan portal
  app.post('/api/compliance/sync', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const regNos = Array.isArray(body.regNos)
      ? body.regNos.filter(
          (r): r is string => typeof r === 'string' && REG_NO_PATTERN.test(r.trim().toUpperCase()),
        )
      : undefined;
    const provider = parseFetchProvider(body.provider);
    const refresh = body.refresh === false ? false : true;

    try {
      const result = await syncVehiclesCompliance({ regNos, provider, refresh });
      res.json({
        ok: result.updatedCount > 0 || !result.stoppedReason,
        providerUsed: result.provider,
        updatedCount: result.updatedCount,
        failedCount: result.failedCount,
        permitFoundCount: result.permitFoundCount,
        permitMissingFromProviderCount: result.permitMissingFromProviderCount,
        stoppedReason: result.stoppedReason,
        stoppedMessage: result.stoppedMessage,
        results: result.results,
        ...buildResponsePayload(result.store),
      });
    } catch {
      res.status(500).json({ ok: false, error: 'Unable to sync vehicle compliance from portal right now.' });
    }
  });

  // POST auto-fetch National Permit validity & permit details from Goods Vehicle RC / Permit API
  app.post('/api/permit/sync', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const regNos = Array.isArray(body.regNos)
      ? body.regNos.filter(
          (r): r is string => typeof r === 'string' && REG_NO_PATTERN.test(r.trim().toUpperCase()),
        )
      : undefined;
    const provider = parseFetchProvider(body.provider);

    try {
      const result = await syncVehiclesNationalPermit({ regNos, provider });
      res.json({
        ok: result.updatedCount > 0 || !result.stoppedReason,
        providerUsed: result.providerUsed,
        updatedCount: result.updatedCount,
        foundCount: result.foundCount,
        notAvailableCount: result.notAvailableCount,
        failedCount: result.failedCount,
        stoppedReason: result.stoppedReason,
        stoppedMessage: result.stoppedMessage,
        results: result.results,
        ...buildResponsePayload(result.store),
      });
    } catch {
      res.status(500).json({ ok: false, error: 'Unable to fetch National Permit status from portal right now.' });
    }
  });

  // POST auto-fetch AIS-140 VLTD (Vehicle Location Tracking Device) status from portal
  app.post('/api/vltd/sync', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const regNos = Array.isArray(body.regNos)
      ? body.regNos.filter(
          (r): r is string => typeof r === 'string' && REG_NO_PATTERN.test(r.trim().toUpperCase()),
        )
      : undefined;
    const provider = parseFetchProvider(body.provider);
    const refresh = body.refresh === true;

    try {
      const result = await syncVehiclesVltd({ regNos, provider, refresh });
      res.json({
        ok: result.updatedCount > 0 || !result.stoppedReason,
        providerUsed: result.provider,
        dedicatedVltdConfigured: result.dedicatedVltdConfigured,
        updatedCount: result.updatedCount,
        foundCount: result.foundCount,
        notAvailableCount: result.notAvailableCount,
        failedCount: result.failedCount,
        stoppedReason: result.stoppedReason,
        stoppedMessage: result.stoppedMessage,
        results: result.results,
        ...buildResponsePayload(result.store),
      });
    } catch {
      res.status(500).json({ ok: false, error: 'Unable to fetch VLTD status from portal right now.' });
    }
  });

  // POST safely restore strictly newer vehicle/challan/payment sync state from browser backup after a server restart
  app.post('/api/fleet/restore-snapshot', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const vehicles = Array.isArray(body.vehicles) ? body.vehicles.slice(0, 500) : [];
    const challans = Array.isArray(body.challans) ? body.challans.slice(0, 5000) : [];
    const payments = Array.isArray(body.payments) ? body.payments.slice(0, 2000) : [];
    const lastRunAt = typeof body.lastRunAt === 'string' ? body.lastRunAt.slice(0, 40) : null;

    try {
      const result = restoreNewerClientSnapshot({
        lastRunAt,
        vehicles: vehicles as Parameters<typeof restoreNewerClientSnapshot>[0]['vehicles'],
        challans: challans as Parameters<typeof restoreNewerClientSnapshot>[0]['challans'],
        payments: payments as Parameters<typeof restoreNewerClientSnapshot>[0]['payments'],
      });
      res.json({
        ok: true,
        restoredVehicles: result.restoredVehicles,
        restoredChallans: result.restoredChallans,
        restoredPayments: result.restoredPayments,
        ...buildResponsePayload(result.store),
      });
    } catch {
      res.status(500).json({ ok: false, error: 'Unable to restore backup snapshot.' });
    }
  });

  // POST auto-update payment status from live portal for newly paid challans (unpaid/court -> paid + Payment Ledger)
  app.post('/api/payments/sync-status', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const vehicleRegNos = Array.isArray(body.vehicleRegNos)
      ? body.vehicleRegNos
          .filter((r): r is string => typeof r === 'string' && REG_NO_PATTERN.test(r.trim().toUpperCase()))
          .slice(0, 100)
      : undefined;
    const challanIds = Array.isArray(body.challanIds)
      ? body.challanIds
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0 && id.length <= 80)
          .slice(0, 200)
      : undefined;
    const provider = parseFetchProvider(body.provider);

    try {
      const result = await syncNewlyPaidChallansFromPortal({
        vehicleRegNos,
        challanIds,
        provider,
        trigger: 'manual',
      });
      res.status(200).json({
        ok: true,
        vehiclesChecked: result.vehiclesChecked,
        newlyPaidCount: result.newlyPaidCount,
        newlyPaidChallans: result.newlyPaidChallans,
        providerUsed: result.providerUsed,
        portalSyncedAt: result.portalSyncedAt,
        cachedSnapshotCount: result.cachedSnapshotCount,
        stoppedReason: result.stoppedReason,
        stoppedMessage: result.stoppedMessage,
        checkedAt: result.checkedAt,
        ...buildResponsePayload(result.store),
      });
    } catch {
      res.status(500).json({
        ok: false,
        error: 'Unable to sync newly paid challan status from portal right now.',
      });
    }
  });

  // POST run auto-check across all, selected, or only-pending vehicles & portals
  app.post('/api/check/run', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const regNos = Array.isArray(body.regNos)
      ? body.regNos.filter((r): r is string => typeof r === 'string' && REG_NO_PATTERN.test(r.trim().toUpperCase()))
      : undefined;
    const portals = Array.isArray(body.portals)
      ? body.portals.filter((p): p is PortalId => typeof p === 'string' && VALID_PORTAL_IDS.has(p))
      : undefined;
    const onlyPending = Boolean(body.onlyPending);
    const rawLimit = Number(body.limit);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 && rawLimit <= 500 ? rawLimit : undefined;
    const provider = parseFetchProvider(body.provider);
    const includeCompliance = Boolean(body.includeCompliance);

    const forceRefresh = Boolean(body.forceRefresh);
    try {
      const result = await runPortalCheck({
        regNos,
        portals,
        onlyPending,
        limit,
        forceRefresh,
        provider,
        includeCompliance,
        trigger: 'manual',
      });
      res.json({
        scanLog: result.log,
        addedChallans: result.addedChallans,
        paidUpdatedCount: result.paidUpdatedCount,
        cachedSourceCount: result.cachedSourceCount,
        providerLastRefreshedAt: result.providerLastRefreshedAt,
        providerUsed: result.providerUsed,
        providerUnavailableCount: result.providerUnavailableCount,
        providerMessage: result.providerMessage,
        complianceUpdatedCount: result.complianceUpdatedCount,
        requiresLiveApi: result.requiresLiveApi,
        completedInRun: result.completedInRun,
        stoppedReason: result.stoppedReason,
        stoppedMessage: result.stoppedMessage,
        ...buildResponsePayload(result.store),
      });
    } catch {
      res.status(500).json({ error: 'Unable to complete portal check right now.' });
    }
  });

  // POST resume checking only vehicles that have not been live-synced yet
  app.post('/api/check/resume-pending', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const portals = Array.isArray(body.portals)
      ? body.portals.filter((p): p is PortalId => typeof p === 'string' && VALID_PORTAL_IDS.has(p))
      : undefined;
    const rawLimit = Number(body.limit);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 && rawLimit <= 500 ? rawLimit : undefined;
    const provider = parseFetchProvider(body.provider);
    const includeCompliance = Boolean(body.includeCompliance);

    try {
      const result = await runPortalCheck({
        portals,
        onlyPending: true,
        limit,
        provider,
        includeCompliance,
        trigger: 'manual',
      });
      res.json({
        scanLog: result.log,
        addedChallans: result.addedChallans,
        paidUpdatedCount: result.paidUpdatedCount,
        cachedSourceCount: result.cachedSourceCount,
        providerLastRefreshedAt: result.providerLastRefreshedAt,
        providerUsed: result.providerUsed,
        providerUnavailableCount: result.providerUnavailableCount,
        providerMessage: result.providerMessage,
        complianceUpdatedCount: result.complianceUpdatedCount,
        requiresLiveApi: result.requiresLiveApi,
        completedInRun: result.completedInRun,
        stoppedReason: result.stoppedReason,
        stoppedMessage: result.stoppedMessage,
        ...buildResponsePayload(result.store),
      });
    } catch {
      res.status(500).json({ error: 'Unable to resume pending vehicle checks right now.' });
    }
  });

  // GET /api/echallan/vehicle?rc_no=...&provider=echallan_app|api_sathi
  app.get('/api/echallan/vehicle', async (req, res) => {
    const rawRc = typeof req.query.rc_no === 'string' ? req.query.rc_no : '';
    const refresh = req.query.refresh === 'true';
    const provider: FetchProviderId =
      parseFetchProvider(req.query.provider) || getSelectedFetchProvider();

    const validation = validateNormalizedRcNo(rawRc);
    if (!validation.valid) {
      res.status(422).json({
        ok: false,
        error: {
          code: 'INVALID_INPUT',
          message: validation.error,
          httpStatus: 422,
          isAdminAlert: false,
        },
      });
      return;
    }

    try {
      const client =
        provider === 'api_sathi' ? new ApiSathiClient() : new EchallanAppClient();
      const vehicleInfo = await client.getVehicleDetails(validation.rcNo, refresh);
      const { store, matchedVehicleRegNo } = applyVahanVehicleDetails(vehicleInfo, provider);

      res.status(200).json({
        ok: true,
        providerUsed: provider,
        rc_no: vehicleInfo.rcNo,
        vehicle: vehicleInfo,
        matchedVehicleRegNo,
        ...buildResponsePayload(store),
      });
    } catch (err) {
      if (err instanceof EchallanAppError) {
        // Return HTTP 200 with structured upstream error so preview/Cloud Run proxy never swaps JSON for HTML
        res.status(200).json({
          ok: false,
          providerUsed: provider,
          rc_no: validation.rcNo,
          error: {
            code: err.code,
            message: err.message,
            httpStatus: err.httpStatus,
            isAdminAlert: err.isAdminAlert,
          },
        });
        return;
      }

      res.status(200).json({
        ok: false,
        providerUsed: provider,
        rc_no: validation.rcNo,
        error: {
          code: 'UPSTREAM_ERROR',
          message:
            provider === 'api_sathi'
              ? 'Unexpected error communicating with API Sathi.'
              : 'Unexpected error communicating with api.echallan.app.',
          httpStatus: 502,
          isAdminAlert: false,
        },
      });
    }
  });

  // GET /api/echallan/check?rc_no=...&provider=echallan_app|api_sathi
  app.get('/api/echallan/check', async (req, res) => {
    const rawRc = typeof req.query.rc_no === 'string' ? req.query.rc_no : '';
    const vehicleRegNo =
      typeof req.query.vehicleRegNo === 'string' ? req.query.vehicleRegNo.trim().toUpperCase() : undefined;
    const refresh =
      req.query.refresh === 'true' ? true : req.query.refresh === 'false' ? false : undefined;
    const provider: FetchProviderId =
      parseFetchProvider(req.query.provider) || getSelectedFetchProvider();

    const validation = validateNormalizedRcNo(rawRc);
    if (!validation.valid) {
      res.status(422).json({
        ok: false,
        error: {
          code: 'INVALID_INPUT',
          message: validation.error,
          httpStatus: 422,
          isAdminAlert: false,
        },
      });
      return;
    }

    try {
      const client =
        provider === 'api_sathi' ? new ApiSathiClient() : new EchallanAppClient();
      const result = await client.checkVehicleChallans(validation.rcNo, refresh);
      const synced = syncVehicleFromEchallanApp({
        rcNo: result.rcNo,
        vehicleRegNo,
        challans: result.challans,
        provider,
        freshLive: refresh !== false,
        storedSource: result.storedSource,
        providerUnavailable: result.providerUnavailable,
      });

      res.status(200).json({
        ok: true,
        providerUsed: provider,
        rc_no: result.rcNo,
        challanCount: result.challans.length,
        fetchedChallans: result.challans,
        storedSource: result.storedSource,
        lastRefreshedAt: result.lastRefreshedAt,
        providerUnavailable: result.providerUnavailable,
        providerMessage: result.providerMessage,
        persistedToLedger: Boolean(synced.matchedVehicleRegNo),
        matchedVehicleRegNo: synced.matchedVehicleRegNo,
        addedCount: synced.addedCount,
        updatedCount: synced.updatedCount,
        newlyPaidCount: synced.newlyPaidCount,
        newlyPaidChallans: synced.newlyPaidChallans,
        raw: result.raw,
        ...buildResponsePayload(synced.store),
      });
    } catch (err) {
      if (err instanceof EchallanAppError) {
        const store = recordVehicleSyncError(vehicleRegNo || validation.rcNo, {
          code: err.code,
          httpStatus: err.httpStatus,
          message: err.message,
        });
        res.status(200).json({
          ok: false,
          providerUsed: provider,
          rc_no: validation.rcNo,
          error: {
            code: err.code,
            message: err.message,
            httpStatus: err.httpStatus,
            isAdminAlert: err.isAdminAlert,
          },
          ...buildResponsePayload(store),
        });
        return;
      }

      res.status(200).json({
        ok: false,
        providerUsed: provider,
        rc_no: validation.rcNo,
        error: {
          code: 'UPSTREAM_ERROR',
          message:
            provider === 'api_sathi'
              ? 'Unexpected error communicating with API Sathi.'
              : 'Unexpected error communicating with api.echallan.app.',
          httpStatus: 502,
          isAdminAlert: false,
        },
      });
    }
  });

  // POST individual vehicle manual sync (batch upsert challans or mark verified clear)
  app.post('/api/vehicles/:regNo/manual-sync', (req, res) => {
    const regNo = decodeURIComponent(req.params.regNo).trim().toUpperCase();
    if (!REG_NO_PATTERN.test(regNo)) {
      res.status(400).json({ error: 'Invalid vehicle registration number.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const portalsChecked = Array.isArray(body.portalsChecked)
      ? body.portalsChecked.filter((p): p is PortalId => typeof p === 'string' && VALID_PORTAL_IDS.has(p))
      : ['parivahan_echallan'];
    const replaceSeeded = Boolean(body.replaceSeeded);
    const rawChallans = Array.isArray(body.challans) ? body.challans : [];

    if (rawChallans.length > 50) {
      res.status(400).json({ error: 'You can sync up to 50 challans per vehicle at once.' });
      return;
    }

    const validatedChallans: Array<{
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
    }> = [];

    const todayIso = new Date().toISOString().slice(0, 10);

    for (const raw of rawChallans) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const challanNo = typeof item.challanNo === 'string' ? item.challanNo.trim().toUpperCase() : '';
      const amount = Number(item.amount);
      if (challanNo.length < 3 || challanNo.length > 40) {
        res.status(400).json({ error: `Invalid Challan Number "${challanNo || '(empty)'}".` });
        return;
      }
      if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) {
        res.status(400).json({ error: `Invalid amount for challan ${challanNo}.` });
        return;
      }
      const portalId = typeof item.portalId === 'string' && VALID_PORTAL_IDS.has(item.portalId)
        ? item.portalId
        : 'parivahan_echallan';
      const category = typeof item.category === 'string' && VALID_CATEGORIES.has(item.category)
        ? (item.category as 'traffic' | 'rto' | 'overload' | 'court')
        : 'traffic';
      const status = typeof item.status === 'string' && VALID_STATUSES.has(item.status)
        ? (item.status as ChallanStatus)
        : 'unpaid';
      const issuedDate = typeof item.issuedDate === 'string' && DATE_PATTERN.test(item.issuedDate)
        ? item.issuedDate
        : todayIso;
      const dueDate = typeof item.dueDate === 'string' && DATE_PATTERN.test(item.dueDate)
        ? item.dueDate
        : issuedDate;

      validatedChallans.push({
        challanNo,
        portalId,
        category,
        offense: typeof item.offense === 'string' && item.offense.trim()
          ? item.offense.trim().slice(0, 220)
          : 'Traffic / RTO Violation',
        section: typeof item.section === 'string' && item.section.trim()
          ? item.section.trim().slice(0, 60)
          : 'MV Act',
        location: typeof item.location === 'string' ? item.location.trim().slice(0, 140) : '',
        issuedDate,
        dueDate,
        amount: Math.round(amount),
        status,
        remarks: typeof item.remarks === 'string' ? item.remarks.trim().slice(0, 280) : undefined,
      });
    }

    try {
      const { store, addedCount, updatedCount } = syncVehicleManualChallans({
        regNo,
        portalsChecked,
        replaceSeeded,
        challans: validatedChallans,
      });
      res.json({
        addedCount,
        updatedCount,
        ...buildResponsePayload(store),
      });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Vehicle not found.' });
    }
  });

  // POST clear seeded sample challans so user tracks only real synced records
  app.post('/api/fleet/clear-sample', (_req, res) => {
    const { store, removedCount } = clearSampleChallans();
    res.json({ removedCount, ...buildResponsePayload(store) });
  });

  // POST start live Parivahan CAPTCHA / OTP session for an individual vehicle
  app.post('/api/parivahan/session/start', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const regNo = typeof body.regNo === 'string' ? body.regNo.trim().toUpperCase() : '';
    if (!REG_NO_PATTERN.test(regNo)) {
      res.status(400).json({ error: 'Invalid vehicle registration number.' });
      return;
    }
    const result = await startParivahanOtpSession(regNo);
    res.json(result);
  });

  // POST submit CAPTCHA + Last 5 Chassis/Engine to trigger SMS OTP on Vahan-registered mobile
  app.post('/api/parivahan/session/send-otp', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const regNo = typeof body.regNo === 'string' ? body.regNo.trim().toUpperCase() : '';
    const last5 = typeof body.last5 === 'string' ? body.last5.trim().toUpperCase() : '';
    const idType = body.idType === 'engine' ? 'engine' : 'chassis';
    const captcha = typeof body.captcha === 'string' ? body.captcha.trim().slice(0, 16) : undefined;

    if (!sessionId || sessionId.length > 64) {
      res.status(400).json({ error: 'Invalid OTP session ID.' });
      return;
    }
    if (!REG_NO_PATTERN.test(regNo)) {
      res.status(400).json({ error: 'Invalid vehicle registration number.' });
      return;
    }
    if (!/^[A-Z0-9]{4,8}$/.test(last5)) {
      res.status(400).json({ error: 'Enter the last 5 alphanumeric characters of Chassis or Engine.' });
      return;
    }

    const result = await requestParivahanOtp({ sessionId, regNo, last5, idType, captcha });
    res.status(result.ok ? 200 : 400).json(result);
  });

  // POST verify user-entered SMS OTP and automatically sync fetched live challans into fleet DB
  app.post('/api/parivahan/session/verify-otp', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const regNo = typeof body.regNo === 'string' ? body.regNo.trim().toUpperCase() : '';
    const otp = typeof body.otp === 'string' ? body.otp.trim() : '';

    if (!sessionId || sessionId.length > 64) {
      res.status(400).json({ error: 'Invalid OTP session ID.' });
      return;
    }
    if (!REG_NO_PATTERN.test(regNo)) {
      res.status(400).json({ error: 'Invalid vehicle registration number.' });
      return;
    }
    if (!/^\d{4,8}$/.test(otp)) {
      res.status(400).json({ error: 'Enter a valid 4 to 8 digit numeric OTP.' });
      return;
    }

    const result = await verifyParivahanOtpAndFetch({ sessionId, regNo, otp });
    if (!result.ok) {
      res.status(400).json({ error: result.message });
      return;
    }

    try {
      const synced = syncVehicleManualChallans({
        regNo,
        portalsChecked: ['parivahan_echallan', 'virtual_courts'],
        replaceSeeded: true,
        challans: result.challans || [],
      });

      res.json({
        message: result.message,
        fetchedCount: (result.challans || []).length,
        addedCount: synced.addedCount,
        updatedCount: synced.updatedCount,
        ...buildResponsePayload(synced.store),
      });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Vehicle not found in fleet.' });
    }
  });

  // POST manually log a challan discovered on an official portal
  app.post('/api/challans', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const challanNo = typeof body.challanNo === 'string' ? body.challanNo.trim().toUpperCase() : '';
    const vehicleRegNo = typeof body.vehicleRegNo === 'string' ? body.vehicleRegNo.trim().toUpperCase() : '';
    const portalId = typeof body.portalId === 'string' ? body.portalId : '';
    const category = typeof body.category === 'string' ? body.category : 'traffic';
    const offense = typeof body.offense === 'string' ? body.offense.trim() : '';
    const section = typeof body.section === 'string' ? body.section.trim().slice(0, 60) : 'MV Act';
    const location = typeof body.location === 'string' ? body.location.trim().slice(0, 140) : '';
    const issuedDate = typeof body.issuedDate === 'string' && DATE_PATTERN.test(body.issuedDate)
      ? body.issuedDate
      : new Date().toISOString().slice(0, 10);
    const dueDate = typeof body.dueDate === 'string' && DATE_PATTERN.test(body.dueDate)
      ? body.dueDate
      : issuedDate;
    const amount = Number(body.amount);
    const status = typeof body.status === 'string' ? body.status : 'unpaid';
    const remarks = typeof body.remarks === 'string' ? body.remarks.trim().slice(0, 280) : undefined;

    if (challanNo.length < 4 || challanNo.length > 40) {
      res.status(400).json({ error: 'Enter a valid Challan Number (4–40 characters).' });
      return;
    }
    if (!REG_NO_PATTERN.test(vehicleRegNo)) {
      res.status(400).json({ error: 'Select a valid vehicle registration number.' });
      return;
    }
    if (!VALID_PORTAL_IDS.has(portalId)) {
      res.status(400).json({ error: 'Select a valid government portal.' });
      return;
    }
    if (!VALID_CATEGORIES.has(category)) {
      res.status(400).json({ error: 'Invalid challan category.' });
      return;
    }
    if (!VALID_STATUSES.has(status)) {
      res.status(400).json({ error: 'Invalid challan status.' });
      return;
    }
    if (offense.length < 3 || offense.length > 220) {
      res.status(400).json({ error: 'Enter an offense description (3–220 characters).' });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
      res.status(400).json({ error: 'Enter a valid fine amount between ₹1 and ₹10,00,000.' });
      return;
    }

    const { store, challan } = addManualChallan({
      challanNo,
      vehicleRegNo,
      portalId: portalId as PortalId,
      category: category as 'traffic' | 'rto' | 'overload' | 'court',
      offense,
      section,
      location,
      issuedDate,
      dueDate,
      amount: Math.round(amount),
      status: status as ChallanStatus,
      remarks,
    });

    res.status(201).json({ challan, ...buildResponsePayload(store) });
  });

  // PATCH update single challan status (e.g. mark Court / Disputed / Unpaid)
  app.patch('/api/challans/:id/status', (req, res) => {
    const id = req.params.id;
    const body = req.body as Record<string, unknown>;
    const status = typeof body.status === 'string' ? body.status : '';
    const remarks = typeof body.remarks === 'string' ? body.remarks.slice(0, 280) : undefined;

    if (!VALID_STATUSES.has(status)) {
      res.status(400).json({ error: 'Invalid status value.' });
      return;
    }

    try {
      const { store, challan, transaction } = updateChallanStatus(id, status as ChallanStatus, remarks);
      res.json({
        challan,
        transaction: transaction || null,
        receiptPdfUrl: transaction ? `/api/payments/${encodeURIComponent(transaction.id)}/receipt` : null,
        ...buildResponsePayload(store),
      });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Challan not found.' });
    }
  });

  // GET export filtered challans CSV
  app.get('/api/challans/export/csv', (req, res) => {
    const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : '';
    const status =
      rawStatus === 'pending' || rawStatus === 'all' || VALID_STATUSES.has(rawStatus)
        ? rawStatus
        : undefined;
    const rawReg = typeof req.query.vehicleRegNo === 'string' ? req.query.vehicleRegNo.trim().toUpperCase() : '';
    const vehicleRegNo = rawReg && REG_NO_PATTERN.test(rawReg) ? rawReg : undefined;
    const rawPortal = typeof req.query.portalId === 'string' ? req.query.portalId.trim() : '';
    const portalId = rawPortal && VALID_PORTAL_IDS.has(rawPortal) ? rawPortal : undefined;

    const csv = exportChallansCsv({ status, vehicleRegNo, portalId });
    const suffix = vehicleRegNo ? vehicleRegNo.replace(/[^A-Z0-9-]/g, '') : status || 'all';
    const filename = `challans-${suffix}-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  });

  // GET download individual challan slip / receipt PDF
  app.get('/api/challans/:id/download', (req, res) => {
    const id = req.params.id.trim();
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(id)) {
      res.status(400).json({ error: 'Invalid challan identifier.' });
      return;
    }
    const store = loadStore();
    const challan = store.challans.find((c) => c.id === id);
    if (!challan) {
      res.status(404).json({ error: 'Challan record not found.' });
      return;
    }
    const vehicle = store.vehicles.find(
      (v) => v.regNo.toUpperCase() === challan.vehicleRegNo.toUpperCase(),
    );
    const pdfBuffer = buildChallanSlipPdf(challan, vehicle);
    const filename = safePdfFilename(
      challan.status === 'paid' ? 'Challan-Receipt' : 'Challan-Slip',
      challan.challanNo,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.send(pdfBuffer);
  });

  // GET/POST download multiple challan slips/receipts together as a ZIP archive of individual PDFs
  const handleDownloadChallanBundle = (req: express.Request, res: express.Response) => {
    const store = loadStore();
    const rawIdsParam =
      typeof req.query.ids === 'string'
        ? req.query.ids.split(',').map((s) => s.trim()).filter(Boolean)
        : Array.isArray(req.body?.challanIds)
          ? (req.body.challanIds as unknown[])
              .filter((id): id is string => typeof id === 'string')
              .map((s) => s.trim())
              .filter(Boolean)
          : [];

    const statusParam = String(req.query.status || req.body?.status || '').trim().toLowerCase();
    const categoryParam = String(req.query.category || req.body?.category || '').trim().toLowerCase();
    const stateParam = String(req.query.state || req.body?.state || '').trim().toUpperCase();
    const vehicleParam = String(req.query.vehicleRegNo || req.body?.vehicleRegNo || '')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase();

    let targetChallans = store.challans;
    if (rawIdsParam.length > 0) {
      const idSet = new Set(rawIdsParam.slice(0, 200));
      targetChallans = targetChallans.filter((c) => idSet.has(c.id));
    } else {
      if (statusParam === 'pending') {
        targetChallans = targetChallans.filter((c) => c.status !== 'paid');
      } else if (statusParam && statusParam !== 'all' && VALID_STATUSES.has(statusParam)) {
        targetChallans = targetChallans.filter((c) => c.status === statusParam);
      }
      if (categoryParam && categoryParam !== 'all' && VALID_CATEGORIES.has(categoryParam)) {
        targetChallans = targetChallans.filter((c) => c.category === categoryParam);
      }
      if (stateParam && stateParam !== 'ALL') {
        targetChallans = targetChallans.filter((c) => c.state.toUpperCase() === stateParam);
      }
      if (vehicleParam) {
        targetChallans = targetChallans.filter(
          (c) => c.vehicleRegNo.replace(/[^A-Za-z0-9]/g, '').toUpperCase() === vehicleParam,
        );
      }
      targetChallans = targetChallans.slice(0, 150);
    }

    if (targetChallans.length === 0) {
      res.status(404).json({ error: 'No matching challans found to download.' });
      return;
    }

    // Single challan shortcut: stream PDF directly instead of wrapping 1 file in a ZIP
    if (targetChallans.length === 1) {
      const single = targetChallans[0];
      const vehicle = store.vehicles.find(
        (v) => v.regNo.toUpperCase() === single.vehicleRegNo.toUpperCase(),
      );
      const pdfBuffer = buildChallanSlipPdf(single, vehicle);
      const filename = safePdfFilename(
        single.status === 'paid' ? 'Challan-Receipt' : 'Challan-Slip',
        single.challanNo,
      );
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Content-Length', String(pdfBuffer.length));
      res.send(pdfBuffer);
      return;
    }

    const usedNames = new Set<string>();
    const entries = targetChallans.map((ch) => {
      const vehicle = store.vehicles.find(
        (v) => v.regNo.toUpperCase() === ch.vehicleRegNo.toUpperCase(),
      );
      const pdfBuf = buildChallanSlipPdf(ch, vehicle);
      const regCompact = ch.vehicleRegNo.replace(/[^A-Za-z0-9]/g, '');
      const baseName = safePdfFilename(
        `${regCompact}-${ch.status === 'paid' ? 'Receipt' : 'Challan'}`,
        ch.challanNo,
      );
      let finalName = baseName;
      let idx = 2;
      while (usedNames.has(finalName)) {
        finalName = baseName.replace(/\.pdf$/i, `-${idx}.pdf`);
        idx++;
      }
      usedNames.add(finalName);
      return {
        name: `FleetChallan-Challans/${finalName}`,
        data: pdfBuf,
      };
    });

    const zipBuffer = buildZipArchive(entries);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const zipFilename = `FleetChallan-Challans-${targetChallans.length}-${stamp}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  };

  app.get('/api/challans/download-bundle', handleDownloadChallanBundle);
  app.post('/api/challans/download-bundle', handleDownloadChallanBundle);

  // DELETE remove single challan record
  app.delete('/api/challans/:id', (req, res) => {
    const id = req.params.id;
    try {
      const { store, deletedId } = deleteChallan(id);
      res.json({ deletedId, ...buildResponsePayload(store) });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Challan not found.' });
    }
  });

  // GET list all receipts permanently archived on disk in data/receipts/
  app.get('/api/receipts/saved', (_req, res) => {
    const files = listSavedReceiptFiles();
    res.json({
      ok: true,
      directory: 'data/receipts',
      count: files.length,
      files,
    });
  });

  // POST zero-extension all-browser payment gateway handoff (works on Chrome, Edge, Firefox, Safari)
  app.post('/api/payments/gateway-prepare', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const challanId = typeof body.challanId === 'string' ? body.challanId.trim() : '';
    const challanNo = typeof body.challanNo === 'string' ? body.challanNo.trim().toUpperCase() : '';
    if (!challanId && !challanNo) {
      res.status(400).json({ ok: false, error: 'Provide challanId or challanNo.' });
      return;
    }
    const store = loadStore();
    const challan = store.challans.find(
      (c) => (challanId && c.id === challanId) || (challanNo && c.challanNo.toUpperCase() === challanNo),
    );
    if (!challan) {
      res.status(404).json({ ok: false, error: 'Challan not found.' });
      return;
    }
    const vehicle = store.vehicles.find(
      (v) => v.regNo.toUpperCase() === challan.vehicleRegNo.toUpperCase(),
    );
    try {
      const prep = await prepareZeroExtensionGateway(challan, vehicle);
      res.json(prep);
    } catch {
      res.status(500).json({ ok: false, error: 'Unable to prepare official payment gateway handoff.' });
    }
  });

  // GET download payment transaction receipt PDF (serves saved file from data/receipts/ or generates & archives)
  app.get('/api/payments/:id/receipt', (req, res) => {
    const id = req.params.id.trim();
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(id)) {
      res.status(400).json({ error: 'Invalid payment identifier.' });
      return;
    }
    const store = loadStore();
    const tx = store.payments.find((p) => p.id === id);
    if (!tx) {
      res.status(404).json({ error: 'Payment receipt not found.' });
      return;
    }
    let pdfBuffer: Buffer | null = null;
    if (tx.savedReceiptFile) {
      const saved = readSavedReceiptBuffer(tx.savedReceiptFile);
      if (saved) pdfBuffer = saved.buffer;
    }
    if (!pdfBuffer) {
      const matched = store.challans.filter(
        (c) => tx.challanIds.includes(c.id) || tx.challanNumbers.includes(c.challanNo),
      );
      try {
        const archived = saveGeneratedReceiptPdf(tx, matched);
        tx.savedReceiptFile = archived.filename;
        tx.savedReceiptPath = archived.relativePath;
        const reread = readSavedReceiptBuffer(archived.filename);
        pdfBuffer = reread ? reread.buffer : buildPaymentReceiptPdf(tx, matched);
      } catch {
        pdfBuffer = buildPaymentReceiptPdf(tx, matched);
      }
    }
    const filename = safePdfFilename('Payment-Receipt', tx.receiptNo);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.send(pdfBuffer);
  });

  // GET download original uploaded government portal receipt archived in data/receipts/
  app.get('/api/payments/:id/original-receipt', (req, res) => {
    const id = req.params.id.trim();
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(id)) {
      res.status(400).json({ error: 'Invalid payment identifier.' });
      return;
    }
    const store = loadStore();
    const tx = store.payments.find((p) => p.id === id);
    if (!tx || !tx.originalReceiptFile) {
      res.status(404).json({ error: 'Original government receipt not found for this payment.' });
      return;
    }
    const saved = readSavedReceiptBuffer(tx.originalReceiptFile);
    if (!saved) {
      res.status(404).json({ error: 'Saved receipt file is missing from system archive.' });
      return;
    }
    res.setHeader('Content-Type', saved.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${saved.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(saved.buffer.length));
    res.send(saved.buffer);
  });

  // POST record payment for one or more challans
  app.post('/api/payments/pay', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const challanIds = Array.isArray(body.challanIds)
      ? body.challanIds.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length < 64)
      : [];
    const mode = typeof body.mode === 'string' ? body.mode : '';
    const referenceNo = typeof body.referenceNo === 'string' ? body.referenceNo.trim() : '';
    const paidAt = typeof body.paidAt === 'string' ? body.paidAt : undefined;
    const remarks = typeof body.remarks === 'string' ? body.remarks.trim().slice(0, 280) : undefined;
    const originalReceiptDataUrl =
      typeof body.originalReceiptDataUrl === 'string' ? body.originalReceiptDataUrl : undefined;

    if (challanIds.length === 0) {
      res.status(400).json({ error: 'Select at least one pending challan to pay.' });
      return;
    }
    if (!VALID_PAYMENT_MODES.has(mode)) {
      res.status(400).json({ error: 'Select a valid payment mode.' });
      return;
    }
    if (referenceNo.length < 3 || referenceNo.length > 60) {
      res.status(400).json({ error: 'Enter a valid Transaction / UTR / GRN receipt reference.' });
      return;
    }

    const paidAmountOverride =
      body.paidAmountOverride !== undefined && body.paidAmountOverride !== null && body.paidAmountOverride !== ''
        ? Number(body.paidAmountOverride)
        : undefined;

    try {
      const { store, transaction } = recordChallanPayments({
        challanIds,
        mode: mode as PaymentMode,
        referenceNo,
        paidAt,
        remarks,
        paidAmountOverride:
          paidAmountOverride !== undefined && Number.isFinite(paidAmountOverride)
            ? paidAmountOverride
            : undefined,
        originalReceiptDataUrl,
      });
      res.status(201).json({
        transaction,
        receiptPdfUrl: `/api/payments/${encodeURIComponent(transaction.id)}/receipt`,
        originalReceiptUrl: transaction.originalReceiptFile
          ? `/api/payments/${encodeURIComponent(transaction.id)}/original-receipt`
          : null,
        ...buildResponsePayload(store),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not record payment.' });
    }
  });

  // POST automatically update challan status & payment receipt from portal extension or gateway callback
  app.post('/api/payments/auto-receipt', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const challanId = typeof body.challanId === 'string' ? body.challanId.trim() : '';
    const challanIds = Array.isArray(body.challanIds)
      ? body.challanIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0 && id.length < 64)
      : [];
    const challanNo = typeof body.challanNo === 'string' ? body.challanNo.trim().slice(0, 48) : '';
    const vehicleRegNo = typeof body.vehicleRegNo === 'string' ? body.vehicleRegNo.trim().slice(0, 24) : '';
    const referenceNo = typeof body.referenceNo === 'string' ? body.referenceNo.trim().slice(0, 60) : '';
    const portalName = typeof body.portalName === 'string' ? body.portalName.trim().slice(0, 80) : '';
    const rawMode = typeof body.mode === 'string' ? body.mode.trim() : '';
    const paidAt = typeof body.paidAt === 'string' ? body.paidAt.trim() : undefined;
    const remarks = typeof body.remarks === 'string' ? body.remarks.trim().slice(0, 280) : undefined;
    const originalReceiptDataUrl =
      typeof body.originalReceiptDataUrl === 'string' ? body.originalReceiptDataUrl : undefined;
    const rawAmt = body.paidAmount !== undefined && body.paidAmount !== null && body.paidAmount !== ''
      ? Number(body.paidAmount)
      : undefined;

    if (!challanId && challanIds.length === 0 && !challanNo) {
      res.status(400).json({ ok: false, error: 'Challan ID or Challan Number is required.' });
      return;
    }
    if (referenceNo.length < 3) {
      res.status(400).json({ ok: false, error: 'Valid UTR, GRN, or Receipt Reference is required.' });
      return;
    }

    const mode = VALID_PAYMENT_MODES.has(rawMode)
      ? (rawMode as PaymentMode)
      : normalizePaymentMode(rawMode, portalName);

    try {
      const { store, transaction, alreadyPaid } = recordAutoCapturedReceipt({
        challanId: challanId || undefined,
        challanIds: challanIds.length > 0 ? challanIds : undefined,
        challanNo: challanNo || undefined,
        vehicleRegNo: vehicleRegNo || undefined,
        referenceNo,
        mode,
        paidAmount: rawAmt !== undefined && Number.isFinite(rawAmt) ? rawAmt : undefined,
        paidAt,
        portalName: portalName || undefined,
        remarks,
        originalReceiptDataUrl,
      });
      res.status(alreadyPaid ? 200 : 201).json({
        ok: true,
        alreadyPaid,
        transaction,
        receiptPdfUrl: `/api/payments/${encodeURIComponent(transaction.id)}/receipt`,
        originalReceiptUrl: transaction.originalReceiptFile
          ? `/api/payments/${encodeURIComponent(transaction.id)}/original-receipt`
          : null,
        ...buildResponsePayload(store),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to auto-update payment receipt.',
      });
    }
  });

  // POST automatically verify whether selected challan(s) are already Paid (via live portal API or local store) & archive Receipt PDF
  app.post('/api/payments/auto-verify', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const challanIds = Array.isArray(body.challanIds)
      ? body.challanIds
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0 && id.length < 64)
          .map((id) => id.trim())
      : [];
    const liveCheck = body.liveCheck !== false;

    if (challanIds.length === 0) {
      res.status(400).json({ ok: false, error: 'Provide at least one challanId to verify.' });
      return;
    }

    const idSet = new Set(challanIds);
    const initialStore = loadStore();
    const initialMatched = initialStore.challans.filter((c) => idSet.has(c.id));
    if (initialMatched.length === 0) {
      res.status(404).json({ ok: false, error: 'Selected challan not found in FleetChallan.' });
      return;
    }

    const finalizePaidResponse = (alreadyPaid: boolean, message: string) => {
      const freshStore = loadStore();
      const paidMatched = freshStore.challans.filter((c) => idSet.has(c.id) && c.status === 'paid');
      const refCandidate =
        paidMatched.find((c) => c.paymentRef && c.paymentRef.trim().length >= 3)?.paymentRef?.trim() ||
        `AUTOVERIFY-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(2, 14)}`;
      const { store, transaction } = recordAutoCapturedReceipt({
        challanIds: paidMatched.map((c) => c.id),
        referenceNo: refCandidate,
        mode: (paidMatched[0]?.paymentMode as PaymentMode) || 'Parivahan e-Challan Gateway',
        paidAt: paidMatched[0]?.paidAt || new Date().toISOString(),
        portalName: paidMatched[0]?.portalName || 'Official Government Portal',
        remarks: alreadyPaid
          ? 'Payment verified in FleetChallan ledger and Receipt PDF archived.'
          : 'Auto-verified Paid from live portal status; Receipt PDF archived.',
      });
      res.status(200).json({
        ok: true,
        paid: true,
        autoVerified: !alreadyPaid,
        alreadyPaid,
        message,
        transaction,
        receiptPdfUrl: `/api/payments/${encodeURIComponent(transaction.id)}/receipt`,
        originalReceiptUrl: transaction.originalReceiptFile
          ? `/api/payments/${encodeURIComponent(transaction.id)}/original-receipt`
          : null,
        ...buildResponsePayload(store),
      });
    };

    // Fast path: already marked Paid locally (e.g. captured via bookmarklet / opener bridge / another device)
    if (initialMatched.every((c) => c.status === 'paid')) {
      finalizePaidResponse(true, 'Payment confirmed! Receipt PDF archived & ready for auto-download.');
      return;
    }

    // Optional targeted live refresh via configured official API provider
    let liveChecked = false;
    let liveNote = '';
    if (liveCheck) {
      const targetRegs = Array.from(new Set(initialMatched.map((c) => c.vehicleRegNo))).slice(0, 3);
      try {
        const checkResult = await runPortalCheck({
          regNos: targetRegs,
          trigger: 'manual',
          forceRefresh: true,
        });
        liveChecked = !checkResult.requiresLiveApi;
        if (checkResult.stoppedMessage) {
          liveNote = checkResult.stoppedMessage;
        }
      } catch {
        liveChecked = false;
      }
    }

    const updatedStore = loadStore();
    const updatedMatched = updatedStore.challans.filter((c) => idSet.has(c.id));
    if (updatedMatched.length > 0 && updatedMatched.every((c) => c.status === 'paid')) {
      finalizePaidResponse(
        false,
        'Live government portal confirmed Paid! Receipt PDF archived in data/receipts/ & downloading.',
      );
      return;
    }

    res.status(200).json({
      ok: true,
      paid: false,
      liveChecked,
      message: liveChecked
        ? 'Portal still reports Pending (official sync can take 1–5 min). Drop/paste receipt or click "Payment Done" below to save immediately.'
        : liveNote || 'Ready to save your payment — drop/paste the receipt or click "Payment Done" below.',
    });
  });

  // POST scan/parse uploaded payment receipt image/PDF or pasted text & optionally auto-record payment
  app.post('/api/payments/parse-receipt', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const fileDataUrl = typeof body.fileDataUrl === 'string' ? body.fileDataUrl : undefined;
    const receiptText = typeof body.receiptText === 'string' ? body.receiptText : undefined;
    const challanIds = Array.isArray(body.challanIds)
      ? body.challanIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0 && id.length < 64)
      : [];
    const autoRecord = Boolean(body.autoRecord);

    if (!fileDataUrl && (!receiptText || !receiptText.trim())) {
      res.status(400).json({ ok: false, error: 'Upload a payment receipt screenshot/PDF or paste receipt text.' });
      return;
    }

    try {
      const extracted = await parsePaymentReceiptWithAi({ fileDataUrl, receiptText });

      if (
        autoRecord &&
        extracted.status !== 'failed' &&
        extracted.referenceNo.length >= 3 &&
        (challanIds.length > 0 || extracted.challanNo)
      ) {
        try {
          const { store, transaction, alreadyPaid } = recordAutoCapturedReceipt({
            challanIds: challanIds.length > 0 ? challanIds : undefined,
            challanNo: extracted.challanNo || undefined,
            vehicleRegNo: extracted.vehicleRegNo || undefined,
            referenceNo: extracted.referenceNo,
            mode: extracted.mode,
            paidAmount: extracted.paidAmount ?? undefined,
            paidAt: extracted.paidAt || undefined,
            portalName: extracted.portalName,
            remarks: extracted.remarks,
            originalReceiptDataUrl: fileDataUrl,
          });
          res.status(alreadyPaid ? 200 : 201).json({
            ok: true,
            extracted,
            autoRecorded: true,
            alreadyPaid,
            transaction,
            receiptPdfUrl: `/api/payments/${encodeURIComponent(transaction.id)}/receipt`,
            originalReceiptUrl: transaction.originalReceiptFile
              ? `/api/payments/${encodeURIComponent(transaction.id)}/original-receipt`
              : null,
            ...buildResponsePayload(store),
          });
          return;
        } catch {
          // If challan match failed, still return extracted fields so operator can review & save
        }
      }

      res.json({
        ok: true,
        extracted,
        autoRecorded: false,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to parse payment receipt.';
      const statusCode = msg.includes('GEMINI_API_KEY') ? 503 : 400;
      res.status(statusCode).json({ ok: false, error: msg });
    }
  });

  // POST read official portal CAPTCHA image or math prompt for operator-assisted auto-filling
  app.post('/api/payments/read-captcha', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl : undefined;
    const mathText = typeof body.mathText === 'string' ? body.mathText : undefined;

    if (!imageDataUrl && !mathText) {
      res.status(400).json({ ok: false, error: 'Provide captcha imageDataUrl or mathText.' });
      return;
    }

    try {
      const result = await readPortalCaptchaWithAi({ imageDataUrl, mathText });
      if (!result.ok) {
        res.status(422).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to read captcha image.';
      const statusCode = msg.includes('GEMINI_API_KEY') ? 503 : 400;
      res.status(statusCode).json({ ok: false, error: msg });
    }
  });

  // PUT update background auto-check schedule
  app.put('/api/autocheck/config', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const enabled = Boolean(body.enabled);
    const intervalHours = Number(body.intervalHours);
    const portalsEnabled = Array.isArray(body.portalsEnabled)
      ? body.portalsEnabled.filter((p): p is PortalId => typeof p === 'string' && VALID_PORTAL_IDS.has(p))
      : [];

    if (!Number.isFinite(intervalHours) || intervalHours < 1 || intervalHours > 168) {
      res.status(400).json({ error: 'Interval must be between 1 and 168 hours.' });
      return;
    }

    const fetchProvider = parseFetchProvider(body.fetchProvider);
    const autoPaymentSyncEnabled =
      typeof body.autoPaymentSyncEnabled === 'boolean' ? body.autoPaymentSyncEnabled : undefined;
    const rawPayInterval = Number(body.paymentSyncIntervalMinutes);
    const paymentSyncIntervalMinutes =
      Number.isFinite(rawPayInterval) && rawPayInterval >= 15 && rawPayInterval <= 1440
        ? Math.round(rawPayInterval)
        : undefined;
    const store = updateAutoCheckConfig({
      enabled,
      intervalHours,
      portalsEnabled,
      fetchProvider,
      autoPaymentSyncEnabled,
      paymentSyncIntervalMinutes,
    });
    res.json(buildResponsePayload(store));
  });

  // GET CSV export of full fleet & challan summary
  app.get('/api/export/csv', (_req, res) => {
    const csv = exportFleetCsv();
    const filename = `fleetchallan-report-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  });

  // PUT update expiry alert settings, multi-number WhatsApp recipients, and multi-address Email recipients
  app.put('/api/alerts/config', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;

    const leadDays = body.leadDays !== undefined ? Number(body.leadDays) : undefined;
    if (leadDays !== undefined && (!Number.isFinite(leadDays) || leadDays < 1 || leadDays > 180)) {
      res.status(400).json({ error: 'Advance alert lead time must be between 1 and 180 days.' });
      return;
    }

    const repeatEveryDays =
      body.repeatEveryDays !== undefined ? Number(body.repeatEveryDays) : undefined;
    if (
      repeatEveryDays !== undefined &&
      (!Number.isFinite(repeatEveryDays) || repeatEveryDays < 1 || repeatEveryDays > 60)
    ) {
      res.status(400).json({ error: 'Reminder repeat interval must be between 1 and 60 days.' });
      return;
    }

    let whatsappNumbers:
      | Array<{ id?: string; label?: string; phone?: string; enabled?: boolean }>
      | undefined;
    if (body.whatsappNumbers !== undefined) {
      if (!Array.isArray(body.whatsappNumbers) || body.whatsappNumbers.length > 25) {
        res.status(400).json({ error: 'Provide up to 25 WhatsApp numbers.' });
        return;
      }
      whatsappNumbers = [];
      for (const raw of body.whatsappNumbers) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as Record<string, unknown>;
        const normalized = normalizeWhatsAppPhone(item.phone);
        if (!normalized) {
          res.status(400).json({
            error: `Invalid WhatsApp number "${String(item.phone || '')}". Use a 10-digit Indian mobile or E.164 format (e.g. +919876543210).`,
          });
          return;
        }
        whatsappNumbers.push({
          id: typeof item.id === 'string' ? item.id : undefined,
          label: typeof item.label === 'string' ? item.label : undefined,
          phone: normalized,
          enabled: item.enabled !== false,
        });
      }
    }

    let emails:
      | Array<{ id?: string; label?: string; email?: string; enabled?: boolean }>
      | undefined;
    if (body.emails !== undefined) {
      if (!Array.isArray(body.emails) || body.emails.length > 25) {
        res.status(400).json({ error: 'Provide up to 25 email addresses.' });
        return;
      }
      emails = [];
      for (const raw of body.emails) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as Record<string, unknown>;
        const normalized = normalizeEmailAddress(item.email);
        if (!normalized) {
          res.status(400).json({
            error: `Invalid email address "${String(item.email || '')}".`,
          });
          return;
        }
        emails.push({
          id: typeof item.id === 'string' ? item.id : undefined,
          label: typeof item.label === 'string' ? item.label : undefined,
          email: normalized,
          enabled: item.enabled !== false,
        });
      }
    }

    const documentTypes = Array.isArray(body.documentTypes)
      ? body.documentTypes.filter(
          (d): d is RtoDocumentKey => typeof d === 'string' && VALID_RTO_DOC_KEYS.has(d),
        )
      : undefined;

    if (body.documentTypes !== undefined && (!documentTypes || documentTypes.length === 0)) {
      res.status(400).json({ error: 'Select at least one document type to monitor.' });
      return;
    }

    const whatsappMode: WhatsAppAlertMode | undefined =
      body.whatsappMode === 'meta_cloud' ||
      body.whatsappMode === 'webhook' ||
      body.whatsappMode === 'web_browser'
        ? body.whatsappMode
        : undefined;
    const whatsappSender =
      typeof body.whatsappSender === 'string' && body.whatsappSender.trim()
        ? body.whatsappSender.trim().slice(0, 20)
        : undefined;

    const store = updateAlertConfig({
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : undefined,
      leadDays,
      repeatEveryDays,
      whatsappEnabled:
        body.whatsappEnabled !== undefined ? Boolean(body.whatsappEnabled) : undefined,
      whatsappMode,
      whatsappSender,
      emailEnabled: body.emailEnabled !== undefined ? Boolean(body.emailEnabled) : undefined,
      whatsappNumbers,
      emails,
      documentTypes,
    });

    res.json(buildResponsePayload(store));
  });

  // GET download Windows/Node v11+ Local WhatsApp Multi-Number Alert Package (Without CallMeBot)
  app.get('/api/alerts/wa-package/download', (_req, res) => {
    try {
      const store = loadStore();
      const zipBuffer = buildWhatsAppLocalPackageZip(store.alertConfig);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="FleetChallan-WhatsApp-Alerts-NoCallMeBot.zip"',
      );
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.send(zipBuffer);
    } catch {
      res.status(500).json({ error: 'Unable to build WhatsApp alert package right now.' });
    }
  });

  // POST dispatch due expiry reminders (or mark manual WhatsApp/Email reminders sent)
  app.post('/api/alerts/dispatch', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const forceResend = Boolean(body.forceResend);
    const markManualSent = Boolean(body.markManualSent);
    const itemKeys = Array.isArray(body.itemKeys)
      ? body.itemKeys.filter((k): k is string => typeof k === 'string' && k.length <= 64)
      : undefined;

    try {
      const result = await runExpiryAlertSweep({
        trigger: 'manual',
        forceResend,
        itemKeys,
        markManualSent,
      });
      res.json({
        dispatched: result.dispatched,
        dueItemsCount: result.dueItemsCount,
        sentCount: result.sentCount,
        failedCount: result.failedCount,
        manualReadyCount: result.manualReadyCount,
        deliveries: result.deliveries,
        smtpResponses: result.smtpResponses,
        errors: result.errors,
        summary: result.summary,
        whatsappMessage: result.whatsappMessage,
        emailSubject: result.emailSubject,
        emailText: result.emailText,
        logEntry: result.logEntry,
        ...buildResponsePayload(result.store),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to dispatch expiry reminders right now.',
      });
    }
  });

  // POST send a test notification to configured WhatsApp numbers and Email addresses
  app.post('/api/alerts/test', async (_req, res) => {
    try {
      const result = await sendTestExpiryAlert();
      res.json({
        sentCount: result.sentCount,
        failedCount: result.failedCount,
        manualReadyCount: result.manualReadyCount,
        deliveries: result.deliveries,
        smtpResponses: result.smtpResponses,
        errors: result.errors,
        summary: result.summary,
        whatsappMessage: result.whatsappMessage,
        emailSubject: result.emailSubject,
        emailText: result.emailText,
        logEntry: result.logEntry,
        ...buildResponsePayload(result.store),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to send test alert right now.',
      });
    }
  });

  // POST mark a single RTO document renewed with its updated validity date (stops 7-day reminders)
  app.post('/api/alerts/mark-renewed', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const regNo = typeof body.regNo === 'string' ? body.regNo.trim().toUpperCase() : '';
    const docKey = typeof body.docKey === 'string' ? body.docKey : '';
    const newValidUpto = typeof body.newValidUpto === 'string' ? body.newValidUpto.trim() : '';

    if (!REG_NO_PATTERN.test(regNo)) {
      res.status(400).json({ error: 'Invalid vehicle registration number.' });
      return;
    }
    if (!VALID_RTO_DOC_KEYS.has(docKey)) {
      res.status(400).json({ error: 'Invalid RTO document type.' });
      return;
    }
    if (!DATE_PATTERN.test(newValidUpto)) {
      res.status(400).json({ error: 'Provide the renewed validity date in YYYY-MM-DD format.' });
      return;
    }

    try {
      const { store, vehicle } = markDocumentRenewed({
        regNo,
        docKey: docKey as RtoDocumentKey,
        newValidUpto,
      });
      res.json({ vehicle, ...buildResponsePayload(store) });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Vehicle not found.' });
    }
  });

  // PUT update editable Registered User Profile (SBT Logistics Service)
  app.put('/api/profile', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const companyName = typeof body.companyName === 'string' ? body.companyName.trim() : '';
    const contactName = typeof body.contactName === 'string' ? body.contactName.trim() : companyName;
    const rawEmail = typeof body.email === 'string' ? body.email : '';
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const cityState = typeof body.cityState === 'string' ? body.cityState.trim() : '';

    if (companyName.length < 2 || companyName.length > 80) {
      res.status(400).json({ error: 'Enter a valid registered company / user name (2–80 characters).' });
      return;
    }
    const email = normalizeEmailAddress(rawEmail);
    if (!email) {
      res.status(400).json({ error: 'Enter a valid registered email address.' });
      return;
    }
    const digitsOnly = rawPhone.replace(/[^\d+]/g, '');
    if (digitsOnly.length < 7 || digitsOnly.length > 16) {
      res.status(400).json({ error: 'Enter a valid contact phone number.' });
      return;
    }

    const { store, profile } = updateRegisteredProfile({
      companyName,
      contactName,
      email,
      phone: digitsOnly,
      cityState: cityState || 'India',
    });
    res.json({ profile, ...buildResponsePayload(store) });
  });

  const getDeveloperProfile = () => ({
    name: (process.env.DEVELOPER_NAME || 'Vaibhav Balde').trim(),
    email: (process.env.DEVELOPER_EMAIL || 'vaibhave.balde@gmail.com').trim(),
  });

  // GET parameterized multi-view Report Export (PDF, Excel .xls, or CSV)
  app.get('/api/reports/export', (req, res) => {
    const rawView = typeof req.query.view === 'string' ? req.query.view.trim().toLowerCase() : 'challans';
    const view: ReportViewType = VALID_REPORT_VIEWS.has(rawView)
      ? (rawView as ReportViewType)
      : 'challans';
    const rawFormat = typeof req.query.format === 'string' ? req.query.format.trim().toLowerCase() : 'pdf';
    const format: ReportFormat =
      rawFormat === 'excel' || rawFormat === 'xls' || rawFormat === 'xlsx'
        ? 'excel'
        : rawFormat === 'csv'
          ? 'csv'
          : 'pdf';

    const store = loadStore();
    const dataset = buildReportDataset(store, {
      view,
      format,
      vehicleRegNo: typeof req.query.vehicleRegNo === 'string' ? req.query.vehicleRegNo : undefined,
      stateCode: typeof req.query.stateCode === 'string' ? req.query.stateCode : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      challanType: typeof req.query.challanType === 'string' ? req.query.challanType : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      expiryWindow: typeof req.query.expiryWindow === 'string' ? req.query.expiryWindow : undefined,
      fromDate: typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined,
      toDate: typeof req.query.toDate === 'string' ? req.query.toDate : undefined,
      sortBy: typeof req.query.sortBy === 'string' ? req.query.sortBy : undefined,
      sortDir: req.query.sortDir === 'asc' ? 'asc' : 'desc',
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    const safeView = view.replace(/[^a-z0-9_-]/g, '');

    if (format === 'excel') {
      const xlsBuf = renderReportExcel(dataset);
      res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="FleetChallan-${safeView}-${dateStamp}.xls"`,
      );
      res.setHeader('Content-Length', String(xlsBuf.length));
      res.send(xlsBuf);
      return;
    }

    if (format === 'csv') {
      const csvBuf = renderReportCsv(dataset);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="FleetChallan-${safeView}-${dateStamp}.csv"`,
      );
      res.setHeader('Content-Length', String(csvBuf.length));
      res.send(csvBuf);
      return;
    }

    const pdfBuf = renderReportPdf(dataset);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="FleetChallan-${safeView}-${dateStamp}.pdf"`,
    );
    res.setHeader('Content-Length', String(pdfBuf.length));
    res.send(pdfBuf);
  });

  // POST record binding electronic acceptance of Terms, Liability Disclaimer & Dependency Consent (India)
  app.post('/api/consent/accept', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const acceptedByName = typeof body.acceptedByName === 'string' ? body.acceptedByName.trim() : '';
    const organization = typeof body.organization === 'string' ? body.organization.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim() : getRegisteredProfile().email;
    const phone = typeof body.phone === 'string' ? body.phone.trim() : getRegisteredProfile().phone;
    const place = typeof body.place === 'string' ? body.place.trim() : 'India';
    const dependencyConsent = body.dependencyConsent === true;
    const indemnificationConsent = body.indemnificationConsent === true;

    if (acceptedByName.length < 2 || organization.length < 2 || place.length < 2) {
      res.status(400).json({ error: 'Enter full signatory name, organization, and place to execute consent.' });
      return;
    }
    if (!dependencyConsent || !indemnificationConsent) {
      res.status(400).json({
        error: 'Both the Dependency Resource Consent and Creator/Developer Indemnification checkboxes must be accepted.',
      });
      return;
    }

    const { store } = recordLegalConsent({
      acceptedByName,
      organization,
      email,
      phone,
      place,
      dependencyConsent,
      indemnificationConsent,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    });
    res.json(buildResponsePayload(store));
  });

  // GET download signed/unsigned Terms & Conditions, Liability Disclaimer & Dependency Consent PDF
  app.get('/api/consent/agreement-pdf', (_req, res) => {
    const store = loadStore();
    const pdfBuf = renderLegalAgreementPdf({
      profile: getRegisteredProfile(store),
      developer: getDeveloperProfile(),
      consent: getLegalConsent(store),
    });
    const dateStamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="FleetChallan-Terms-Liability-Consent-India-${dateStamp}.pdf"`,
    );
    res.setHeader('Content-Length', String(pdfBuf.length));
    res.send(pdfBuf);
  });

  // GET download Windows Auto-Open & Auto-Stage Official Government Portal Payment Launcher (.bat)
  app.get('/api/payments/autofill-launcher', (req, res) => {
    const challanId = typeof req.query.challanId === 'string' ? req.query.challanId.trim() : '';
    if (!challanId || challanId.length > 80) {
      res.status(400).json({ error: 'Valid challanId is required.' });
      return;
    }
    const store = loadStore();
    const challan = store.challans.find((c) => c.id === challanId);
    if (!challan) {
      res.status(404).json({ error: 'Challan not found.' });
      return;
    }
    const vehicle = store.vehicles.find(
      (v) => v.regNo.toUpperCase() === challan.vehicleRegNo.toUpperCase(),
    );
    const launcher = buildWindowsAutoPayLauncherBat({ challan, vehicle });
    const buf = Buffer.from(launcher.content, 'utf8');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${launcher.filename}"`);
    res.setHeader('Content-Length', String(buf.length));
    res.send(buf);
  });

  // GET download Chrome/Edge 1-time Companion Extension ZIP for zero-click Auto-Fill right up to Captcha
  app.get('/api/payments/autofill-extension', (_req, res) => {
    try {
      const pkg = buildAutoCaptchaExtensionZip();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${pkg.filename}"`);
      res.setHeader('Content-Length', String(pkg.buffer.length));
      res.send(pkg.buffer);
    } catch {
      res.status(500).json({ error: 'Unable to build Auto-Captcha extension archive right now.' });
    }
  });

  // POST resolve official portal & build #fc_auto=... Auto-Fill-to-Captcha launch URL
  app.post('/api/payments/auto-open', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const challanId = typeof body.challanId === 'string' ? body.challanId.trim() : '';
    const store = loadStore();
    const challan = challanId ? store.challans.find((c) => c.id === challanId) : undefined;
    const vehicle = challan
      ? store.vehicles.find((v) => v.regNo.toUpperCase() === challan.vehicleRegNo.toUpperCase())
      : undefined;

    if (challanId && !challan) {
      res.status(404).json({ ok: false, error: 'Challan not found.' });
      return;
    }

    const resolved = challan
      ? resolveOfficialPayPortal(challan, vehicle)
      : {
          portalName: 'MoRTH Parivahan Official e-Challan Gateway',
          portalUrl: 'https://echallan.parivahan.gov.in/index/accused-challan',
          stateCode: String(body.stateCode || 'IN').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 2) || 'IN',
          stateName: String(body.stateName || 'India').trim().slice(0, 50) || 'India',
        };

    let basePortalUrl = resolved.portalUrl;
    let portalName = resolved.portalName;

    if (typeof body.portalUrl === 'string' && body.portalUrl.trim()) {
      try {
        const parsedUrl = new URL(body.portalUrl.trim().split('#')[0]);
        const host = parsedUrl.hostname.toLowerCase();
        const isOfficialGovt =
          host.endsWith('.gov.in') ||
          host.endsWith('.nic.in') ||
          host.endsWith('.mahait.org');
        if (parsedUrl.protocol === 'https:' && isOfficialGovt && !host.includes('echallan.app')) {
          basePortalUrl = parsedUrl.toString().split('#')[0];
          if (typeof body.portalName === 'string' && body.portalName.trim()) {
            portalName = body.portalName.trim().slice(0, 80);
          }
        }
      } catch {
        // Fallback to resolved official portal URL
      }
    }

    const challanNo = String(body.challanNo || challan?.challanNo || '')
      .replace(/[^A-Za-z0-9-]/g, '')
      .toUpperCase()
      .slice(0, 40);
    const vehicleRegNo = String(body.vehicleRegNo || challan?.vehicleRegNo || '')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase()
      .slice(0, 20);
    const chsClean = String(body.chassisLast5 || vehicle?.chassisNo || '')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase();
    const engClean = String(body.engineLast5 || vehicle?.engineNo || '')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase();
    const chassisLast5 = chsClean.length >= 5 ? chsClean.slice(-5) : chsClean;
    const engineLast5 = engClean.length >= 5 ? engClean.slice(-5) : engClean;
    const isTransportOffense = Boolean(
      challan &&
        (challan.category === 'rto' ||
          challan.category === 'overload' ||
          /overload|permit|goods|transport|fitness|tax|alteration|rto|sec\s*194/i.test(
            `${challan.offense || ''} ${challan.section || ''}`,
          )),
    );
    const requestedMode = typeof body.parivahanMode === 'string' ? body.parivahanMode.toLowerCase() : '';
    const parivahanMode =
      requestedMode === 'vehicle' ||
      (Boolean(vehicleRegNo && (chassisLast5 || engineLast5)) && (!challanNo || challanNo.length < 19))
        ? 'vehicle'
        : 'challan';

    const protoHeader = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const hostHeader = (req.headers['x-forwarded-host'] as string) || req.get('host') || `127.0.0.1:${PORT}`;
    const derivedOrigin = `${protoHeader.split(',')[0].trim()}://${hostHeader.split(',')[0].trim()}`;
    const appOrigin =
      typeof body.appOrigin === 'string' && /^https?:\/\/[A-Za-z0-9.:_-]+$/.test(body.appOrigin.trim())
        ? body.appOrigin.trim()
        : derivedOrigin;

    const payloadJson = JSON.stringify({
      cid: challan?.id || challanId || '',
      c: challanNo,
      v: vehicleRegNo,
      ch: chassisLast5,
      en: engineLast5,
      sc: resolved.stateCode,
      sn: resolved.stateName,
      dt: isTransportOffense ? 'transport' : 'traffic',
      pm: parivahanMode,
      amt: challan ? Math.round(Number(challan.echallanPrice ?? challan.amount) || 0) : 0,
      ao: appOrigin,
      ts: Date.now(),
    });
    const encoded = Buffer.from(payloadJson, 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    const launchUrl = `${basePortalUrl}#fc_auto=${encoded}`;

    res.json({
      ok: true,
      launchedLocally: false,
      browser: null,
      launchUrl,
      portalName,
      stateName: resolved.stateName,
    });
  });

  // GET generate & download fresh Windows 7-11 (32/64-bit) Offline Installer ZIP (App Workable Online & Offline)
  app.get('/api/installer/download', (req, res) => {
    const includeData = req.query.includeData !== 'false';
    const rawArch = typeof req.query.arch === 'string' ? req.query.arch.trim().toLowerCase() : 'universal';
    const arch: 'universal' | 'x86' | 'x64' =
      rawArch === 'x86' || rawArch === '32' || rawArch === '32bit'
        ? 'x86'
        : rawArch === 'x64' || rawArch === '64' || rawArch === '64bit'
          ? 'x64'
          : 'universal';
    const protoHeader = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const hostHeader = (req.headers['x-forwarded-host'] as string) || req.get('host') || '';
    const cloudAppUrl =
      process.env.APP_URL?.trim() ||
      (hostHeader && !hostHeader.startsWith('127.0.0.1') && !hostHeader.startsWith('localhost')
        ? `${protoHeader.split(',')[0].trim()}://${hostHeader.split(',')[0].trim()}`
        : undefined);
    try {
      const pkg = generateOfflineInstallerPackage({
        includeFleetData: includeData,
        sanitizedStoreJson: includeData ? buildSanitizedStoreForInstaller() : undefined,
        registeredProfile: getRegisteredProfile(),
        developer: getDeveloperProfile(),
        arch,
        cloudAppUrl,
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${pkg.filename}"`);
      res.setHeader('Content-Length', String(pkg.buffer.length));
      res.setHeader('X-Installer-Files', String(pkg.fileCount));
      res.setHeader('X-Installer-Arch', pkg.arch);
      res.send(pkg.buffer);
    } catch {
      res.status(500).json({ error: 'Unable to generate offline installer package right now.' });
    }
  });

  // Background auto-check scheduler tick (checks every 60s whether nextRunAt is due)
  setInterval(async () => {
    try {
      const store = loadStore();
      if (!store.autoCheck.enabled || !store.autoCheck.nextRunAt) return;
      if (Date.now() >= new Date(store.autoCheck.nextRunAt).getTime()) {
        await runPortalCheck({
          portals: store.autoCheck.portalsEnabled,
          trigger: 'scheduled',
        });
      }
    } catch {
      // Keep scheduler resilient on transient errors
    }
  }, 60_000);

  // Background newly-paid challan payment status auto-reconciliation poller
  let paymentStatusSyncInFlight = false;
  const runScheduledPaymentStatusSync = async () => {
    if (paymentStatusSyncInFlight) return;
    try {
      const store = loadStore();
      if (store.autoCheck.autoPaymentSyncEnabled === false) return;
      if (!isLiveApiConfigured()) return;
      const hasPending = store.challans.some((c) => c.status === 'unpaid' || c.status === 'court');
      if (!hasPending) return;
      const intervalMs = Math.max(15, store.autoCheck.paymentSyncIntervalMinutes ?? 60) * 60_000;
      const lastMs = store.autoCheck.lastPaymentSyncAt ? Date.parse(store.autoCheck.lastPaymentSyncAt) : 0;
      if (Number.isFinite(lastMs) && lastMs > 0 && Date.now() - lastMs < intervalMs) {
        return;
      }
      paymentStatusSyncInFlight = true;
      await syncNewlyPaidChallansFromPortal({
        trigger: 'scheduled',
        maxVehiclesPerRun: 15,
      });
    } catch {
      // Keep background payment status poller resilient on transient portal errors
    } finally {
      paymentStatusSyncInFlight = false;
    }
  };
  setTimeout(runScheduledPaymentStatusSync, 25_000);
  setInterval(runScheduledPaymentStatusSync, 5 * 60_000);

  // Background expiry alert scheduler (30 days prior + repeat every 7 days until renewed & updated)
  const runScheduledAlertTick = async () => {
    try {
      const store = loadStore();
      if (!store.alertConfig.enabled) return;
      await runExpiryAlertSweep({ trigger: 'scheduled' });
    } catch {
      // Keep scheduler resilient on transient provider/network errors
    }
  };
  setTimeout(runScheduledAlertTick, 15_000);
  setInterval(runScheduledAlertTick, 15 * 60_000);

  // Mount Vite middleware in development or serve built dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd && fs.existsSync(path.resolve(process.cwd(), 'index.html'))) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const lanUrls = getLanNetworkUrls(PORT);
    console.log(`FleetChallan server running on http://0.0.0.0:${PORT}`);
    if (lanUrls.length > 0) {
      console.log(`Multi-system LAN URLs: ${lanUrls.join(', ')}`);
    }
  });
}

startServer();
