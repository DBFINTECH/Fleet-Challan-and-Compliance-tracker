import { OFFICIAL_PORTALS } from '../src/data/initialFleet.ts';

/**
 * Generates a 100% self-contained, zero-dependency CommonJS Node.js server
 * (`offline-server.cjs`) that:
 *   1. Installs 100% OFFLINE (ZERO `npm install`) on:
 *      - Windows 7 SP1 (32-bit x86 & 64-bit x64) running Node.js v12.x / v13.14.0
 *      - Windows 8 / 8.1 / 10 / 11 (32-bit & 64-bit) running Node.js v14–v22+
 *   2. Works 100% ONLINE whenever internet is available:
 *      - All 42 Official Indian Traffic Police & State RTO Portals (6 National + 28 States + 8 UTs)
 *      - Live HTTPS integration with api.echallan.app (/vahanfin/vehicle & /vahanfin/echallan)
 *      - Live single & batch pending vehicle sync (/api/check/run & /api/check/resume-pending)
 *      - Direct Parivahan / Virtual Court / State Traffic / UPI payment recording + Receipt PDFs
 *      - Multi-view PDF & Excel (.xls) & CSV Reporting (/api/reports/export)
 *      - Full offline fallback using local data/fleet-store.json when internet is unavailable
 */
export function buildWin7OfflineServerCode(): string {
  const serializedPortals = JSON.stringify(OFFICIAL_PORTALS);
  return `'use strict';

var http = require('http');
var https = require('https');
var fs = require('fs');
var os = require('os');
var path = require('path');
var url = require('url');
var crypto = require('crypto');
var childProcess = require('child_process');

var ROOT_DIR = __dirname;
var DIST_DIR = path.resolve(ROOT_DIR, 'dist');
var DATA_DIR = path.resolve(ROOT_DIR, 'data');
var RECEIPTS_DIR = path.resolve(DATA_DIR, 'receipts');
var EXT_DIR = path.resolve(ROOT_DIR, 'chrome-autofill-extension');
var BROWSER_PROFILE_DIR = path.resolve(DATA_DIR, 'autocaptcha-browser-profile');
var STORE_PATH = path.resolve(DATA_DIR, 'fleet-store.json');
var ENV_PATH = path.resolve(ROOT_DIR, '.env');

function saveOfflineReceiptPdf(store, tx) {
  try {
    if (!fs.existsSync(RECEIPTS_DIR)) {
      fs.mkdirSync(RECEIPTS_DIR, { recursive: true });
    }
    var regPart = (tx.vehicleRegNos && tx.vehicleRegNos[0]) ? tx.vehicleRegNos[0] : 'Fleet';
    var cleanName = ('Receipt-' + tx.receiptNo + '-' + regPart).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 72) + '.pdf';
    var fullPath = path.resolve(RECEIPTS_DIR, cleanName);
    if (fullPath.indexOf(RECEIPTS_DIR + path.sep) !== 0) return null;
    var rPdf = buildSimplePdf('FleetChallan — Payment Receipt (' + tx.receiptNo + ')', [
      'Registered Operator: ' + (store.registeredProfile && store.registeredProfile.companyName ? store.registeredProfile.companyName : 'Fleet Operator'),
      'Receipt Number: ' + tx.receiptNo,
      'Paid At: ' + tx.paidAt,
      'Total Paid: INR ' + tx.totalAmount,
      'Payment Mode: ' + tx.mode,
      'Reference / UTR: ' + tx.referenceNo,
      'Vehicles: ' + (tx.vehicleRegNos || []).join(', '),
      'Challans Settled: ' + (tx.challanNumbers || []).join(', ')
    ]);
    fs.writeFileSync(fullPath, rPdf);
    tx.savedReceiptFile = cleanName;
    tx.savedReceiptPath = 'data/receipts/' + cleanName;
    return rPdf;
  } catch (e) {
    return null;
  }
}

// Load optional .env key=value pairs without external dotenv package
function loadDotEnv() {
  try {
    if (!fs.existsSync(ENV_PATH)) return;
    var lines = fs.readFileSync(ENV_PATH, 'utf8').split(/\\r?\\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;
      var eq = line.indexOf('=');
      if (eq <= 0) continue;
      var key = line.slice(0, eq).trim();
      var val = line.slice(eq + 1).trim();
      if ((val.charAt(0) === '"' && val.charAt(val.length - 1) === '"') ||
          (val.charAt(0) === "'" && val.charAt(val.length - 1) === "'")) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
  } catch (e) {}
}
loadDotEnv();

var PORT = Number(process.env.PORT) || 3000;
var MS_PER_DAY = 24 * 60 * 60 * 1000;
var DOC_KEYS = ['fitnessValidUpto', 'taxValidUpto', 'permitValidUpto', 'insuranceValidUpto', 'pucValidUpto'];
var DOC_LABELS = {
  fitnessValidUpto: 'Fitness Certificate',
  taxValidUpto: 'Road Tax',
  permitValidUpto: 'National Permit',
  insuranceValidUpto: 'Vehicle Insurance',
  pucValidUpto: 'PUC Certificate'
};
var MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

var DEFAULT_PORTALS = ${serializedPortals};
var ALL_PORTAL_IDS = DEFAULT_PORTALS.map(function (p) { return p.id; });

function createDefaultStore() {
  var nowIso = new Date().toISOString();
  return {
    vehicles: [],
    challans: [],
    payments: [],
    autoCheck: { enabled: true, intervalHours: 12, portalsEnabled: ALL_PORTAL_IDS.slice(), allPortalsMigrated: true, lastRunAt: null, nextRunAt: null },
    scanLogs: [],
    alertConfig: {
      enabled: true,
      leadDays: 30,
      repeatEveryDays: 7,
      whatsappEnabled: true,
      emailEnabled: true,
      whatsappNumbers: [],
      emails: [],
      documentTypes: DOC_KEYS.slice(),
      lastEvaluatedAt: null
    },
    expiryTrackers: {},
    alertLogs: [],
    registeredProfile: {
      companyName: 'SBT Logistics Service',
      contactName: 'SBT Logistics Service',
      email: 'harjeetgs.hs@gmail.com',
      phone: '8318032033',
      cityState: 'India',
      updatedAt: nowIso
    },
    legalConsent: null
  };
}

function loadStore() {
  try {
    if (fs.existsSync(STORE_PATH)) {
      var parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      var def = createDefaultStore();
      if (!Array.isArray(parsed.vehicles)) parsed.vehicles = [];
      if (!Array.isArray(parsed.challans)) parsed.challans = [];
      if (!Array.isArray(parsed.payments)) parsed.payments = [];
      if (!Array.isArray(parsed.scanLogs)) parsed.scanLogs = [];
      if (!parsed.autoCheck) parsed.autoCheck = def.autoCheck;
      if (!Array.isArray(parsed.autoCheck.portalsEnabled) || !parsed.autoCheck.allPortalsMigrated) {
        parsed.autoCheck.portalsEnabled = ALL_PORTAL_IDS.slice();
        parsed.autoCheck.allPortalsMigrated = true;
      }
      if (!parsed.alertConfig) parsed.alertConfig = def.alertConfig;
      if (!parsed.expiryTrackers) parsed.expiryTrackers = {};
      if (!Array.isArray(parsed.alertLogs)) parsed.alertLogs = [];
      if (!parsed.registeredProfile) parsed.registeredProfile = def.registeredProfile;
      if (parsed.legalConsent === undefined) parsed.legalConsent = null;
      // Reconcile payment ledger -> challan paid status
      if (parsed.payments.length > 0 && parsed.challans.length > 0) {
        var txById = {};
        var txByNo = {};
        for (var pi = 0; pi < parsed.payments.length; pi++) {
          var txItem = parsed.payments[pi];
          if (txItem && Array.isArray(txItem.challanIds)) {
            for (var ci = 0; ci < txItem.challanIds.length; ci++) {
              if (txItem.challanIds[ci] && !txById[txItem.challanIds[ci]]) txById[txItem.challanIds[ci]] = txItem;
            }
          }
          if (txItem && Array.isArray(txItem.challanNumbers)) {
            for (var cn = 0; cn < txItem.challanNumbers.length; cn++) {
              var keyNo = String(txItem.challanNumbers[cn] || '').trim().toUpperCase();
              if (keyNo && !txByNo[keyNo]) txByNo[keyNo] = txItem;
            }
          }
        }
        for (var chIdx = 0; chIdx < parsed.challans.length; chIdx++) {
          var chRow = parsed.challans[chIdx];
          var matchedTx = txById[chRow.id] || txByNo[String(chRow.challanNo || '').trim().toUpperCase()];
          if (matchedTx) {
            chRow.status = 'paid';
            chRow.challanType = 'Paid';
            if (!chRow.paymentRef) chRow.paymentRef = matchedTx.referenceNo;
            if (!chRow.paymentMode) chRow.paymentMode = matchedTx.mode;
            if (!chRow.paidAt) chRow.paidAt = matchedTx.paidAt;
          }
        }
      }
      return parsed;
    }
  } catch (e) {}
  var fresh = createDefaultStore();
  saveStore(fresh);
  return fresh;
}

var storeRevision = 1;
var sseClients = [];

function getLanUrls(port) {
  var out = [];
  var seen = {};
  try {
    var ifaces = os.networkInterfaces();
    var names = Object.keys(ifaces || {});
    for (var i = 0; i < names.length; i++) {
      var list = ifaces[names[i]] || [];
      for (var j = 0; j < list.length; j++) {
        var info = list[j];
        if (info && (info.family === 'IPv4' || info.family === 4) && !info.internal && info.address && String(info.address).indexOf('169.254.') !== 0) {
          var u = 'http://' + info.address + ':' + port;
          if (!seen[u]) {
            seen[u] = true;
            out.push(u);
          }
        }
      }
    }
  } catch (e) {}
  return out;
}

function broadcastSse(eventName, payload) {
  var chunk = 'event: ' + eventName + '\\ndata: ' + JSON.stringify(payload) + '\\n\\n';
  var alive = [];
  for (var i = 0; i < sseClients.length; i++) {
    try {
      sseClients[i].write(chunk);
      alive.push(sseClients[i]);
    } catch (e) {}
  }
  sseClients = alive;
}

setInterval(function () {
  var alive = [];
  for (var i = 0; i < sseClients.length; i++) {
    try {
      sseClients[i].write(': keepalive\\n\\n');
      alive.push(sseClients[i]);
    } catch (e) {}
  }
  sseClients = alive;
}, 25000);

function saveStore(store) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  var tmp = path.resolve(DATA_DIR, 'fleet-store.' + crypto.randomBytes(4).toString('hex') + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, STORE_PATH);
  storeRevision += 1;
  broadcastSse('store:updated', {
    revision: storeRevision,
    updatedAt: new Date().toISOString(),
    connectedClients: sseClients.length
  });
}

function normalizeRcNo(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

function getEchallanConfig() {
  var key = String(process.env.ECHALLAN_API_KEY || '').trim();
  var base = String(process.env.ECHALLAN_BASE_URL || 'https://api.echallan.app').trim().replace(/\\/+$/, '');
  return { apiKey: key, baseUrl: base };
}

function httpsGetJson(fullUrl, headers, cb) {
  try {
    var parsed = url.parse(fullUrl);
    if (parsed.protocol !== 'https:') return cb({ status: 400, message: 'HTTPS URL required.' });
    var req = https.request({
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: parsed.path,
      method: 'GET',
      headers: headers,
      timeout: 25000
    }, function (res) {
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        var text = Buffer.concat(chunks).toString('utf8');
        var json = null;
        try { json = text ? JSON.parse(text) : {}; } catch (e) { json = null; }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          var msg = (json && (json.message || json.detail || (json.error && json.error.message))) || ('HTTP ' + res.statusCode);
          return cb({ status: res.statusCode, message: String(msg), body: json });
        }
        cb(null, json || {});
      });
    });
    req.on('timeout', function () {
      req.abort();
      cb({ status: 504, message: 'Online API timed out.' });
    });
    req.on('error', function (err) {
      cb({ status: 503, message: 'Offline or unable to reach online server: ' + err.message });
    });
    req.end();
  } catch (e) {
    cb({ status: 500, message: e.message || 'Online request error' });
  }
}

function extractChallansFromApi(payload) {
  var out = [];
  var d = payload && typeof payload.data === 'object' && !Array.isArray(payload.data) ? payload.data : null;
  var r = payload && typeof payload.result === 'object' && !Array.isArray(payload.result) ? payload.result : null;
  var lists = [
    payload && payload.challans,
    payload && payload.challan_details,
    payload && payload.pending_challans,
    Array.isArray(payload && payload.data) ? payload.data : null,
    d && d.challans,
    d && d.challan_details,
    d && d.pending_challans,
    d && d.disposed_challans,
    r && r.challans
  ];
  for (var i = 0; i < lists.length; i++) {
    if (Array.isArray(lists[i])) {
      for (var j = 0; j < lists[i].length; j++) out.push(lists[i][j]);
    }
  }
  return out;
}

function syncEchallanItemsToStore(store, rcNo, rawPayload) {
  var norm = normalizeRcNo(rcNo);
  var veh = null;
  for (var i = 0; i < store.vehicles.length; i++) {
    if (normalizeRcNo(store.vehicles[i].regNo) === norm) { veh = store.vehicles[i]; break; }
  }
  if (!veh) return { added: 0, updated: 0 };
  var rawList = extractChallansFromApi(rawPayload);
  var today = new Date().toISOString().slice(0, 10);
  var added = 0;
  var updated = 0;

  for (var k = 0; k < rawList.length; k++) {
    var item = rawList[k];
    if (!item || typeof item !== 'object') continue;
    var chNo = String(item.challan_no || item.challan_number || item.challanNo || item.number || '').trim().toUpperCase();
    if (!chNo) continue;
    var rawSt = String(item.challan_status || item.status || 'Pending').toLowerCase();
    var sentVC = String(item.sent_to_virtual_court || '').toLowerCase() === 'yes';
    var sentRC = String(item.sent_to_reg_court || '').toLowerCase() === 'yes';
    var status = (rawSt.indexOf('paid') >= 0 || rawSt.indexOf('disposed') >= 0 || rawSt.indexOf('cash') >= 0)
      ? 'paid'
      : (rawSt.indexOf('court') >= 0 || sentVC || sentRC ? 'court' : 'unpaid');
    var amt = Math.round(Number(String(item.fine_imposed || item.amount || item.challan_amount || 0).replace(/[^0-9.]/g, '')) || 0);
    var priceRaw = item.echallan_price || item.payable_amount || item.settlement_amount;
    var price = priceRaw ? Math.round(Number(String(priceRaw).replace(/[^0-9.]/g, '')) || amt) : amt;
    var chType = status === 'paid' ? 'Paid' : (sentVC && sentRC ? 'Court After Virtual' : (sentRC ? 'Court Payable' : (status === 'court' ? 'Court After Virtual' : 'Regular e-Challan')));
    var issued = String(item.challan_date || item.challan_date_time || today).slice(0, 10);
    var offense = String(item.offence || item.offense || item.violation || 'Traffic / RTO Violation').slice(0, 200);
    var loc = String(item.challan_place || item.place || item.location || veh.rtoName || 'Highway').slice(0, 120);

    var existingIdx = -1;
    for (var m = 0; m < store.challans.length; m++) {
      if (store.challans[m].challanNo.toUpperCase() === chNo && normalizeRcNo(store.challans[m].vehicleRegNo) === norm) {
        existingIdx = m;
        break;
      }
    }
    var rec = {
      id: existingIdx >= 0 ? store.challans[existingIdx].id : ('chl-ec-' + crypto.randomBytes(5).toString('hex')),
      challanNo: chNo,
      vehicleRegNo: veh.regNo,
      portalId: status === 'court' ? 'virtual_courts' : 'parivahan_echallan',
      portalName: status === 'court' ? 'Virtual Courts' : 'Parivahan e-Challan',
      category: status === 'court' ? 'court' : 'traffic',
      offense: offense,
      section: String(item.act || item.section || 'MV Act').slice(0, 60),
      location: loc,
      state: String(item.state_code || item.state || veh.stateCode || 'IN').slice(0, 10),
      issuedDate: issued,
      dueDate: issued,
      amount: amt,
      echallanPrice: price,
      challanType: chType,
      receiptReported: amt === 0 && status !== 'paid',
      status: status,
      payUrl: status === 'court' ? 'https://vcourts.gov.in/virtualcourt/' : 'https://echallan.parivahan.gov.in/index/accused-challan',
      remarks: 'Synced online via api.echallan.app',
      source: 'auto_sync'
    };
    if (existingIdx >= 0) {
      var prev = store.challans[existingIdx];
      var merged = Object.assign({}, prev, rec);
      var isLockedPaid = prev.status === 'paid' || Boolean(prev.paymentRef);
      if (isLockedPaid) {
        merged.status = 'paid';
        merged.challanType = 'Paid';
        merged.paymentRef = prev.paymentRef || merged.paymentRef;
        merged.paymentMode = prev.paymentMode || merged.paymentMode;
        merged.paidAt = prev.paidAt || merged.paidAt;
        merged.remarks = prev.remarks || merged.remarks;
      }
      store.challans[existingIdx] = merged;
      updated++;
    } else {
      store.challans.unshift(rec);
      added++;
    }
  }
  veh.liveSyncedAt = new Date().toISOString();
  veh.lastCheckedAt = veh.liveSyncedAt;
  veh.lastSyncProvider = 'echallan_app';
  veh.lastSyncError = null;
  return { added: added, updated: updated };
}

function daysUntilIso(isoDate) {
  if (typeof isoDate !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(isoDate)) return null;
  var p = isoDate.split('-');
  var target = Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  var now = new Date();
  var today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target - today) / MS_PER_DAY);
}

function evaluateAlerts(store) {
  var cfg = store.alertConfig || createDefaultStore().alertConfig;
  var leadDays = Math.max(1, Math.min(180, Number(cfg.leadDays) || 30));
  var repeatMs = Math.max(1, Math.min(60, Number(cfg.repeatEveryDays) || 7)) * MS_PER_DAY;
  var trackers = store.expiryTrackers || {};
  var enabledDocs = Array.isArray(cfg.documentTypes) && cfg.documentTypes.length ? cfg.documentTypes : DOC_KEYS;
  var items = [];
  var nowMs = Date.now();

  for (var i = 0; i < store.vehicles.length; i++) {
    var v = store.vehicles[i];
    for (var d = 0; d < enabledDocs.length; d++) {
      var docKey = enabledDocs[d];
      var validUpto = v.rto && v.rto[docKey] ? v.rto[docKey] : '';
      var diff = daysUntilIso(validUpto);
      if (diff === null || diff > leadDays) continue;
      var key = v.regNo.toUpperCase() + '::' + docKey;
      var tr = trackers[key];
      var matches = tr && tr.trackedExpiryDate === validUpto && tr.lastRemindedAt;
      var dueNow = true;
      var count = 0;
      var lastRem = null;
      var nextRem = null;
      if (matches) {
        count = tr.reminderCount || 1;
        lastRem = tr.lastRemindedAt;
        var lastMs = Date.parse(lastRem);
        if (!isNaN(lastMs)) {
          nextRem = new Date(lastMs + repeatMs).toISOString();
          dueNow = nowMs >= lastMs + repeatMs;
        }
      }
      items.push({
        key: key,
        vehicleRegNo: v.regNo,
        rtoName: v.rtoName || v.rtoCode || 'RTO',
        docKey: docKey,
        docLabel: DOC_LABELS[docKey] || docKey,
        validUpto: validUpto,
        daysRemaining: diff,
        severity: diff < 0 ? 'expired' : (diff <= 7 ? 'critical' : 'upcoming'),
        reminderDueNow: dueNow,
        reminderNumber: count + 1,
        reminderCount: count,
        lastRemindedAt: lastRem,
        nextReminderAt: nextRem
      });
    }
  }
  items.sort(function (a, b) { return a.daysRemaining - b.daysRemaining; });
  return items;
}

function buildFleetPayload(store) {
  var synced = 0;
  var failed = 0;
  var pending = [];
  for (var i = 0; i < store.vehicles.length; i++) {
    var v = store.vehicles[i];
    if (v.liveSyncedAt) synced++;
    else {
      pending.push(v.regNo);
      if (v.lastSyncError) failed++;
    }
  }
  var ecCfg = getEchallanConfig();
  return {
    vehicles: store.vehicles,
    challans: store.challans,
    payments: store.payments,
    portals: DEFAULT_PORTALS,
    autoCheck: store.autoCheck,
    scanLogs: store.scanLogs,
    echallanAppStatus: { configured: Boolean(ecCfg.apiKey), baseUrlHost: 'api.echallan.app' },
    syncProgress: { totalVehicles: store.vehicles.length, syncedCount: synced, pendingCount: pending.length, failedCount: failed, pendingRegNos: pending },
    alertConfig: store.alertConfig,
    alertActiveItems: evaluateAlerts(store),
    alertLogs: (store.alertLogs || []).slice(0, 50),
    alertProviders: { whatsappConfigured: false, whatsappProvider: 'manual_link', emailConfigured: false, emailProvider: 'manual_link' },
    registeredProfile: store.registeredProfile,
    legalConsent: store.legalConsent || null,
    apiMode: ecCfg.apiKey ? 'live' : 'sandbox'
  };
}

function escapePdfText(str) {
  return String(str || '').replace(/[\\r\\n]+/g, ' ').replace(/[^\\x20-\\x7E]/g, ' ').replace(/\\\\/g, '\\\\\\\\').replace(/\\(/g, '\\\\(').replace(/\\)/g, '\\\\)').slice(0, 105);
}

function buildSimplePdf(title, lines) {
  var ops = ['BT', '/F2 14 Tf', '40 785 Td', '(' + escapePdfText(title) + ') Tj', '/F1 9.5 Tf', '0 -22 Td'];
  var maxLines = Math.min(lines.length, 46);
  for (var i = 0; i < maxLines; i++) {
    ops.push('(' + escapePdfText(lines[i]) + ') Tj');
    ops.push('0 -15 Td');
  }
  ops.push('ET');
  var stream = ops.join('\\n');
  var objs = [
    '1 0 obj\\n<< /Type /Catalog /Pages 2 0 R >>\\nendobj\\n',
    '2 0 obj\\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\\nendobj\\n',
    '3 0 obj\\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\\nendobj\\n',
    '4 0 obj\\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\\nendobj\\n',
    '5 0 obj\\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\\nendobj\\n',
    '6 0 obj\\n<< /Length ' + Buffer.byteLength(stream, 'latin1') + ' >>\\nstream\\n' + stream + '\\nendstream\\nendobj\\n'
  ];
  var chunks = ['%PDF-1.4\\n'];
  var offsets = [0];
  var pos = Buffer.byteLength(chunks[0], 'latin1');
  for (var j = 0; j < objs.length; j++) {
    offsets.push(pos);
    chunks.push(objs[j]);
    pos += Buffer.byteLength(objs[j], 'latin1');
  }
  var xref = 'xref\\n0 ' + (objs.length + 1) + '\\n0000000000 65535 f \\n';
  for (var k = 1; k < offsets.length; k++) {
    xref += ('0000000000' + offsets[k]).slice(-10) + ' 00000 n \\n';
  }
  xref += 'trailer\\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\\nstartxref\\n' + pos + '\\n%%EOF\\n';
  chunks.push(xref);
  return Buffer.from(chunks.join(''), 'latin1');
}

function escapeXmlCell(raw) {
  var s = String(raw == null ? '' : raw);
  if (/^[=+\\-@\\t\\r]/.test(s)) s = "'" + s;
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildSimpleExcel(title, headers, rows) {
  var xml = ['<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>',
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">',
    '<Worksheet ss:Name="FleetChallan Report"><Table>',
    '<Row><Cell><Data ss:Type="String">' + escapeXmlCell(title) + '</Data></Cell></Row>',
    '<Row>' + headers.map(function (h) { return '<Cell><Data ss:Type="String">' + escapeXmlCell(h) + '</Data></Cell>'; }).join('') + '</Row>'
  ];
  for (var i = 0; i < rows.length; i++) {
    xml.push('<Row>' + rows[i].map(function (val) {
      if (typeof val === 'number' && isFinite(val)) return '<Cell><Data ss:Type="Number">' + val + '</Data></Cell>';
      return '<Cell><Data ss:Type="String">' + escapeXmlCell(val) + '</Data></Cell>';
    }).join('') + '</Row>');
  }
  xml.push('</Table></Worksheet></Workbook>');
  return Buffer.from(xml.join('\\n'), 'utf8');
}

function escapeCsv(v) {
  var s = String(v == null ? '' : v);
  if (/^[=+\\-@\\t\\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

function readJsonBody(req, cb) {
  var chunks = [];
  var total = 0;
  req.on('data', function (c) {
    total += c.length;
    if (total <= 1024 * 1024) chunks.push(c);
  });
  req.on('end', function () {
    if (chunks.length === 0) return cb(null, {});
    try {
      cb(null, JSON.parse(Buffer.concat(chunks).toString('utf8')));
    } catch (e) {
      cb(new Error('Invalid JSON payload'));
    }
  });
}

function sendJson(res, status, data) {
  var body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Private-Network': 'true',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function serveStatic(reqPath, res) {
  var rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\\/+/, '');
  var target = path.resolve(DIST_DIR, rel);
  if (target !== DIST_DIR && target.indexOf(DIST_DIR + path.sep) !== 0) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    target = path.resolve(DIST_DIR, 'index.html');
  }
  if (!fs.existsSync(target)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('FleetChallan UI bundle not found in dist/.');
    return;
  }
  var ext = path.extname(target).toLowerCase();
  var buf = fs.readFileSync(target);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': buf.length
  });
  res.end(buf);
}

var server = http.createServer(function (req, res) {
  var parsed = url.parse(req.url || '/', true);
  var pathname = parsed.pathname || '/';
  var method = req.method || 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': req.headers.origin || '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Private-Network': 'true'
    });
    return res.end();
  }

  if (pathname === '/api/events' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': req.headers.origin || '*',
      'Access-Control-Allow-Private-Network': 'true'
    });
    sseClients.push(res);
    res.write('event: connected\\ndata: ' + JSON.stringify({
      revision: storeRevision,
      connectedClients: sseClients.length,
      updatedAt: new Date().toISOString()
    }) + '\\n\\n');
    broadcastSse('presence', { connectedClients: sseClients.length });
    req.on('close', function () {
      sseClients = sseClients.filter(function (c) { return c !== res; });
      broadcastSse('presence', { connectedClients: sseClients.length });
    });
    return;
  }

  if (pathname === '/api/network/info' && method === 'GET') {
    var hostHdr = (req.headers['x-forwarded-host'] || req.headers.host || ('127.0.0.1:' + PORT));
    var protoHdr = (req.headers['x-forwarded-proto'] || 'http');
    return sendJson(res, 200, {
      hostname: os.hostname(),
      port: PORT,
      bindHost: '0.0.0.0',
      localUrl: 'http://127.0.0.1:' + PORT,
      requestUrl: String(protoHdr).split(',')[0].trim() + '://' + String(hostHdr).split(',')[0].trim(),
      lanUrls: getLanUrls(PORT),
      connectedClients: sseClients.length,
      revision: storeRevision,
      multiSystemEnabled: true
    });
  }

  if (pathname === '/api/fleet' && method === 'GET') {
    var payload = buildFleetPayload(loadStore());
    payload.storeRevision = storeRevision;
    return sendJson(res, 200, payload);
  }

  // Live Online eChallan.app Vehicle Lookup (works when internet + ECHALLAN_API_KEY in .env)
  if (pathname === '/api/echallan/vehicle' && method === 'GET') {
    var rcV = normalizeRcNo(parsed.query.rc_no);
    var cfgV = getEchallanConfig();
    if (!rcV) return sendJson(res, 400, { ok: false, error: { message: 'Valid rc_no required.' } });
    if (!cfgV.apiKey) return sendJson(res, 200, { ok: false, error: { code: 'API_KEY_NOT_CONFIGURED', message: 'Add ECHALLAN_API_KEY in your local .env file to enable live online sync.' } });
    var refreshV = parsed.query.refresh === 'true' ? 'true' : 'false';
    return httpsGetJson(cfgV.baseUrl + '/vahanfin/vehicle?rc_no=' + encodeURIComponent(rcV) + '&refresh=' + refreshV, { Accept: 'application/json', 'X-API-Key': cfgV.apiKey }, function (err, json) {
      if (err) return sendJson(res, 200, { ok: false, error: { httpStatus: err.status, message: err.message } });
      return sendJson(res, 200, Object.assign({ ok: true, rcNo: rcV, vehicle: { rcNo: rcV, raw: json } }, buildFleetPayload(loadStore())));
    });
  }

  // Live Online eChallan.app Challan Check & Sync
  if (pathname === '/api/echallan/check' && method === 'GET') {
    var rcC = normalizeRcNo(parsed.query.rc_no);
    var cfgC = getEchallanConfig();
    if (!rcC) return sendJson(res, 400, { ok: false, error: { message: 'Valid rc_no required.' } });
    if (!cfgC.apiKey) return sendJson(res, 200, { ok: false, error: { code: 'API_KEY_NOT_CONFIGURED', message: 'Add ECHALLAN_API_KEY in your local .env file to enable live online sync.' } });
    return httpsGetJson(cfgC.baseUrl + '/vahanfin/echallan?rc_no=' + encodeURIComponent(rcC), { Accept: 'application/json', 'X-API-Key': cfgC.apiKey }, function (err, json) {
      if (err) return sendJson(res, 200, { ok: false, error: { httpStatus: err.status, message: err.message } });
      var store = loadStore();
      var synced = syncEchallanItemsToStore(store, rcC, json);
      saveStore(store);
      return sendJson(res, 200, Object.assign({ ok: true, rcNo: rcC, addedCount: synced.added, updatedCount: synced.updated }, buildFleetPayload(store)));
    });
  }

  // Live Online Auto-Check / Resume Pending (works online using ECHALLAN_API_KEY in .env)
  if ((pathname === '/api/check/run' || pathname === '/api/check/resume-pending') && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var cfg = getEchallanConfig();
      var store = loadStore();
      if (!cfg.apiKey) {
        return sendJson(res, 200, Object.assign({ requiresLiveApi: true, scanLog: { vehiclesScanned: 0, newChallansFound: 0 } }, buildFleetPayload(store)));
      }
      var targets = [];
      if (Array.isArray(body.regNos) && body.regNos.length > 0) {
        targets = body.regNos.map(function (r) { return normalizeRcNo(r); });
      } else if (pathname === '/api/check/resume-pending') {
        for (var i = 0; i < store.vehicles.length; i++) {
          if (!store.vehicles[i].liveSyncedAt) targets.push(normalizeRcNo(store.vehicles[i].regNo));
        }
      } else {
        for (var j = 0; j < store.vehicles.length; j++) targets.push(normalizeRcNo(store.vehicles[j].regNo));
      }
      var idx = 0;
      var completed = 0;
      var totalAdded = 0;
      var stoppedReason = null;
      var stoppedMessage = null;
      function nextOne() {
        if (idx >= targets.length) {
          store.autoCheck.lastRunAt = new Date().toISOString();
          saveStore(store);
          return sendJson(res, 200, Object.assign({
            completedInRun: completed,
            stoppedReason: stoppedReason,
            stoppedMessage: stoppedMessage,
            scanLog: { vehiclesScanned: completed, newChallansFound: totalAdded }
          }, buildFleetPayload(store)));
        }
        var rc = targets[idx++];
        httpsGetJson(cfg.baseUrl + '/vahanfin/echallan?rc_no=' + encodeURIComponent(rc), { Accept: 'application/json', 'X-API-Key': cfg.apiKey }, function (apiErr, json) {
          if (apiErr) {
            if (apiErr.status === 401 || apiErr.status === 402 || apiErr.status === 503) {
              stoppedReason = apiErr.status === 402 ? 'INSUFFICIENT_BALANCE' : 'ONLINE_API_ERROR';
              stoppedMessage = apiErr.message;
              idx = targets.length;
            }
            return nextOne();
          }
          var sRes = syncEchallanItemsToStore(store, rc, json);
          completed++;
          totalAdded += sRes.added;
          saveStore(store);
          nextOne();
        });
      }
      nextOne();
    });
  }

  if (pathname === '/api/profile' && method === 'PUT') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var store = loadStore();
      var companyName = String(body.companyName || '').trim();
      var email = String(body.email || '').trim().toLowerCase();
      var phone = String(body.phone || '').trim();
      if (companyName.length < 2 || email.indexOf('@') < 1 || phone.length < 7) {
        return sendJson(res, 400, { error: 'Enter valid company name, email, and contact number.' });
      }
      store.registeredProfile = {
        companyName: companyName.slice(0, 80),
        contactName: String(body.contactName || companyName).trim().slice(0, 80),
        email: email.slice(0, 120),
        phone: phone.replace(/[^\\d+]/g, '').slice(0, 16),
        cityState: String(body.cityState || 'India').trim().slice(0, 60),
        updatedAt: new Date().toISOString()
      };
      saveStore(store);
      return sendJson(res, 200, Object.assign({ profile: store.registeredProfile }, buildFleetPayload(store)));
    });
  }

  if (pathname === '/api/vehicles' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var store = loadStore();
      var reg = String(body.regNo || '').trim().toUpperCase();
      if (reg.length < 5) return sendJson(res, 400, { error: 'Invalid vehicle registration number.' });
      var v = {
        sno: store.vehicles.length + 1,
        regNo: reg,
        yearMfg: Number(body.yearMfg) || 2022,
        chassisNo: String(body.chassisNo || '').trim().toUpperCase(),
        engineNo: String(body.engineNo || '').trim().toUpperCase(),
        regDate: String(body.regDate || '').trim(),
        stateCode: reg.slice(0, 2),
        rtoCode: reg.slice(0, 4),
        rtoName: reg.slice(0, 2) + ' RTO',
        make: 'Commercial Vehicle',
        lastCheckedAt: null,
        lastCheckedPortals: [],
        rto: { fitnessValidUpto: '', taxValidUpto: '', permitValidUpto: '', insuranceValidUpto: '', pucValidUpto: '' }
      };
      store.vehicles.push(v);
      saveStore(store);
      return sendJson(res, 201, Object.assign({ created: true, vehicle: v }, buildFleetPayload(store)));
    });
  }

  if (pathname.indexOf('/api/vehicles/') === 0 && method === 'PUT') {
    var regNo = decodeURIComponent(pathname.slice('/api/vehicles/'.length)).trim().toUpperCase();
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var store = loadStore();
      var idx = -1;
      for (var i = 0; i < store.vehicles.length; i++) {
        if (store.vehicles[i].regNo.toUpperCase() === regNo) { idx = i; break; }
      }
      if (idx < 0) return sendJson(res, 404, { error: 'Vehicle not found.' });
      var cur = store.vehicles[idx];
      var rawNewReg = typeof body.newRegNo === 'string' ? body.newRegNo.trim().toUpperCase().replace(/\\s+/g, '-') : (typeof body.regNo === 'string' ? body.regNo.trim().toUpperCase().replace(/\\s+/g, '-') : cur.regNo);
      if (rawNewReg.length < 5) return sendJson(res, 400, { error: 'Invalid registration number.' });
      var isRename = rawNewReg.toUpperCase() !== cur.regNo.toUpperCase();
      if (isRename) {
        for (var d = 0; d < store.vehicles.length; d++) {
          if (d !== idx && store.vehicles[d].regNo.toUpperCase() === rawNewReg.toUpperCase()) {
            return sendJson(res, 409, { error: 'Vehicle ' + rawNewReg + ' already exists in fleet register.' });
          }
        }
      }
      var nextYear = body.yearMfg !== undefined ? Number(body.yearMfg) : cur.yearMfg;
      if (!isFinite(nextYear) || nextYear < 1990 || nextYear > 2035) nextYear = cur.yearMfg;
      var nextRto = Object.assign({}, cur.rto, body.rto || {});
      store.vehicles[idx] = Object.assign({}, cur, {
        regNo: rawNewReg,
        yearMfg: Math.round(nextYear),
        make: typeof body.make === 'string' && body.make.trim() ? body.make.trim().slice(0, 60) : cur.make,
        rtoName: typeof body.rtoName === 'string' && body.rtoName.trim() ? body.rtoName.trim().slice(0, 60) : (isRename ? (rawNewReg.slice(0, 2) + ' RTO') : cur.rtoName),
        stateCode: rawNewReg.slice(0, 2),
        rtoCode: rawNewReg.replace(/-/g, '').slice(0, 4),
        chassisNo: typeof body.chassisNo === 'string' ? body.chassisNo.trim().toUpperCase().slice(0, 35) : cur.chassisNo,
        engineNo: typeof body.engineNo === 'string' ? body.engineNo.trim().toUpperCase().slice(0, 40) : cur.engineNo,
        regDate: typeof body.regDate === 'string' ? body.regDate.trim().slice(0, 20) : cur.regDate,
        rto: nextRto
      });
      if (isRename) {
        var oldUp = cur.regNo.toUpperCase();
        for (var c = 0; c < store.challans.length; c++) {
          if (String(store.challans[c].vehicleRegNo || '').toUpperCase() === oldUp) store.challans[c].vehicleRegNo = rawNewReg;
        }
        for (var p = 0; p < store.payments.length; p++) {
          if (Array.isArray(store.payments[p].vehicleRegNos)) {
            store.payments[p].vehicleRegNos = store.payments[p].vehicleRegNos.map(function (r) {
              return String(r || '').toUpperCase() === oldUp ? rawNewReg : r;
            });
          }
        }
        var nextTrack = {};
        var tKeys = Object.keys(store.expiryTrackers || {});
        for (var tk = 0; tk < tKeys.length; tk++) {
          var tr = store.expiryTrackers[tKeys[tk]];
          if (tr && String(tr.vehicleRegNo || '').toUpperCase() === oldUp) {
            var newK = rawNewReg.toUpperCase() + '::' + tr.docKey;
            nextTrack[newK] = Object.assign({}, tr, { key: newK, vehicleRegNo: rawNewReg });
          } else if (tr) {
            nextTrack[tKeys[tk]] = tr;
          }
        }
        store.expiryTrackers = nextTrack;
      }
      saveStore(store);
      return sendJson(res, 200, Object.assign({ vehicle: store.vehicles[idx], renamedFrom: isRename ? cur.regNo : undefined }, buildFleetPayload(store)));
    });
  }

  if (pathname.indexOf('/api/vehicles/') === 0 && method === 'DELETE') {
    var delRegNo = decodeURIComponent(pathname.slice('/api/vehicles/'.length)).trim().toUpperCase();
    var storeVDel = loadStore();
    var vIdx = -1;
    for (var vi = 0; vi < storeVDel.vehicles.length; vi++) {
      if (storeVDel.vehicles[vi].regNo.toUpperCase() === delRegNo) { vIdx = vi; break; }
    }
    if (vIdx < 0) return sendJson(res, 404, { error: 'Vehicle not found in fleet.' });
    var removedVeh = storeVDel.vehicles.splice(vIdx, 1)[0];
    for (var si = 0; si < storeVDel.vehicles.length; si++) storeVDel.vehicles[si].sno = si + 1;
    var keepCh = parsed.query.keepChallans === 'true';
    var removedChCount = 0;
    if (!keepCh) {
      var beforeLen = storeVDel.challans.length;
      storeVDel.challans = storeVDel.challans.filter(function (c) {
        return String(c.vehicleRegNo || '').toUpperCase() !== delRegNo;
      });
      removedChCount = beforeLen - storeVDel.challans.length;
    }
    var keptTrack = {};
    var allTK = Object.keys(storeVDel.expiryTrackers || {});
    for (var ti = 0; ti < allTK.length; ti++) {
      var itemT = storeVDel.expiryTrackers[allTK[ti]];
      if (itemT && String(itemT.vehicleRegNo || '').toUpperCase() !== delRegNo) {
        keptTrack[allTK[ti]] = itemT;
      }
    }
    storeVDel.expiryTrackers = keptTrack;
    saveStore(storeVDel);
    return sendJson(res, 200, Object.assign({ deletedRegNo: removedVeh.regNo, removedChallans: removedChCount }, buildFleetPayload(storeVDel)));
  }

  if (pathname === '/api/challans' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var store = loadStore();
      var ch = {
        id: 'chl-man-' + crypto.randomBytes(5).toString('hex'),
        challanNo: String(body.challanNo || '').trim().toUpperCase(),
        vehicleRegNo: String(body.vehicleRegNo || '').trim().toUpperCase(),
        portalId: String(body.portalId || 'parivahan_echallan'),
        portalName: 'Parivahan e-Challan',
        category: body.category || 'traffic',
        offense: String(body.offense || 'Traffic Violation').trim(),
        section: String(body.section || 'MV Act').trim(),
        location: String(body.location || 'Highway').trim(),
        state: String(body.vehicleRegNo || 'IN').slice(0, 2).toUpperCase(),
        issuedDate: String(body.issuedDate || new Date().toISOString().slice(0, 10)),
        dueDate: String(body.dueDate || new Date().toISOString().slice(0, 10)),
        amount: Math.max(0, Math.round(Number(body.amount) || 0)),
        status: body.status || 'unpaid',
        payUrl: 'https://echallan.parivahan.gov.in/index/accused-challan',
        source: 'manual_portal'
      };
      store.challans.unshift(ch);
      saveStore(store);
      return sendJson(res, 201, Object.assign({ challan: ch }, buildFleetPayload(store)));
    });
  }

  var patchStatusMatch = /^\\/api\\/challans\\/([A-Za-z0-9_-]{3,64})\\/status$/.exec(pathname);
  if (patchStatusMatch && method === 'PATCH') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var store = loadStore();
      var nextStatus = String(body.status || 'unpaid');
      var customRemarks = typeof body.remarks === 'string' ? body.remarks.trim() : null;
      for (var i = 0; i < store.challans.length; i++) {
        if (store.challans[i].id === patchStatusMatch[1]) {
          var targetCh = store.challans[i];
          targetCh.status = nextStatus;
          if (customRemarks !== null) targetCh.remarks = customRemarks;
          if (nextStatus === 'paid') {
            var nowPaidIso = new Date().toISOString();
            var paidAt = targetCh.paidAt || nowPaidIso;
            var payMode = targetCh.paymentMode || 'Parivahan e-Challan Gateway';
            var tail = String(targetCh.challanNo || targetCh.id).replace(/[^A-Za-z0-9]/g, '').slice(-8) || 'CHALLAN';
            var payRef = targetCh.paymentRef || ('PAID-' + tail + '-' + paidAt.slice(0, 10).replace(/-/g, ''));
            var payNote = customRemarks || targetCh.remarks || 'Marked paid and locked in FleetChallan ledger.';
            targetCh.challanType = 'Paid';
            targetCh.paidAt = paidAt;
            targetCh.paymentMode = payMode;
            targetCh.paymentRef = payRef;
            targetCh.remarks = payNote;
            var chNoUp = String(targetCh.challanNo || '').trim().toUpperCase();
            var hasLedger = false;
            for (var lp = 0; lp < store.payments.length; lp++) {
              var pRec = store.payments[lp];
              if (pRec && Array.isArray(pRec.challanIds) && pRec.challanIds.indexOf(targetCh.id) >= 0) {
                hasLedger = true;
                break;
              }
              if (pRec && Array.isArray(pRec.challanNumbers)) {
                for (var ln = 0; ln < pRec.challanNumbers.length; ln++) {
                  if (String(pRec.challanNumbers[ln] || '').trim().toUpperCase() === chNoUp) {
                    hasLedger = true;
                    break;
                  }
                }
              }
              if (hasLedger) break;
            }
            var createdTx = null;
            if (!hasLedger) {
              var seqNo = 1041 + store.payments.length;
              createdTx = {
                id: 'pay-' + crypto.randomBytes(5).toString('hex'),
                receiptNo: 'RCPT-2026-' + String(seqNo),
                challanIds: [targetCh.id],
                challanNumbers: [targetCh.challanNo],
                vehicleRegNos: [targetCh.vehicleRegNo],
                totalAmount: typeof targetCh.echallanPrice === 'number' ? targetCh.echallanPrice : (targetCh.amount || 0),
                mode: payMode,
                portalName: targetCh.portalName || 'Parivahan e-Challan',
                referenceNo: payRef,
                paidAt: paidAt,
                remarks: payNote
              };
              saveOfflineReceiptPdf(store, createdTx);
              store.payments.unshift(createdTx);
            }
          }
          saveStore(store);
          return sendJson(res, 200, Object.assign({
            challan: targetCh,
            transaction: createdTx || null,
            receiptPdfUrl: createdTx ? ('/api/payments/' + encodeURIComponent(createdTx.id) + '/receipt') : null
          }, buildFleetPayload(store)));
        }
      }
      return sendJson(res, 404, { error: 'Challan not found.' });
    });
  }

  var delChallanMatch = /^\\/api\\/challans\\/([A-Za-z0-9_-]{3,64})$/.exec(pathname);
  if (delChallanMatch && method === 'DELETE') {
    var storeDel = loadStore();
    storeDel.challans = storeDel.challans.filter(function (c) { return c.id !== delChallanMatch[1]; });
    saveStore(storeDel);
    return sendJson(res, 200, Object.assign({ deletedId: delChallanMatch[1] }, buildFleetPayload(storeDel)));
  }

  if (pathname === '/api/payments/pay' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var store = loadStore();
      var ids = Array.isArray(body.challanIds) ? body.challanIds : [];
      var refNo = String(body.referenceNo || '').trim();
      if (!ids.length || refNo.length < 3) return sendJson(res, 400, { error: 'Select challans and enter receipt reference.' });
      var nowIso = new Date().toISOString();
      var matched = [];
      for (var i = 0; i < store.challans.length; i++) {
        if (ids.indexOf(store.challans[i].id) >= 0 && store.challans[i].status !== 'paid') {
          store.challans[i].status = 'paid';
          store.challans[i].challanType = 'Paid';
          store.challans[i].paymentRef = refNo;
          store.challans[i].paymentMode = body.mode || 'Parivahan e-Challan Gateway';
          store.challans[i].paidAt = nowIso;
          matched.push(store.challans[i]);
        }
      }
      if (!matched.length) return sendJson(res, 400, { error: 'No unpaid challans matched.' });
      var computed = matched.reduce(function (s, c) { return s + (Number(c.echallanPrice != null ? c.echallanPrice : c.amount) || 0); }, 0);
      var total = body.paidAmountOverride != null && isFinite(Number(body.paidAmountOverride)) ? Math.round(Number(body.paidAmountOverride)) : computed;
      var tx = {
        id: 'pay-' + crypto.randomBytes(4).toString('hex'),
        receiptNo: 'RCPT-' + nowIso.slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(2).toString('hex').toUpperCase(),
        challanIds: matched.map(function (c) { return c.id; }),
        challanNumbers: matched.map(function (c) { return c.challanNo; }),
        vehicleRegNos: matched.map(function (c) { return c.vehicleRegNo; }),
        totalAmount: total,
        mode: body.mode || 'Parivahan e-Challan Gateway',
        portalName: matched[0].portalName || 'Parivahan e-Challan',
        referenceNo: refNo,
        paidAt: nowIso,
        remarks: String(body.remarks || '')
      };
      saveOfflineReceiptPdf(store, tx);
      store.payments.unshift(tx);
      saveStore(store);
      return sendJson(res, 201, Object.assign({
        transaction: tx,
        receiptPdfUrl: '/api/payments/' + encodeURIComponent(tx.id) + '/receipt'
      }, buildFleetPayload(store)));
    });
  }

  if (pathname === '/api/payments/auto-receipt' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { ok: false, error: err.message });
      var store = loadStore();
      var refNo = String(body.referenceNo || '').trim().slice(0, 60);
      var chId = String(body.challanId || '').trim();
      var chIds = Array.isArray(body.challanIds) ? body.challanIds : [];
      var chNoKey = String(body.challanNo || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (refNo.length < 3) return sendJson(res, 400, { ok: false, error: 'Valid UTR, GRN, or Receipt Reference is required.' });
      if (!chId && !chIds.length && !chNoKey) return sendJson(res, 400, { ok: false, error: 'Challan ID or Challan Number is required.' });
      var matched = [];
      for (var i = 0; i < store.challans.length; i++) {
        var c = store.challans[i];
        var cKey = String(c.challanNo || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        if ((chId && c.id === chId) || chIds.indexOf(c.id) >= 0 || (chNoKey && cKey === chNoKey)) {
          matched.push(c);
        }
      }
      if (!matched.length) return sendJson(res, 404, { ok: false, error: 'Matching challan not found.' });
      var unpaid = matched.filter(function (c) { return c.status !== 'paid'; });
      if (!unpaid.length) {
        var existingTx = null;
        for (var ep = 0; ep < store.payments.length; ep++) {
          var pRow = store.payments[ep];
          if (String(pRow.referenceNo || '').toUpperCase() === refNo.toUpperCase()) { existingTx = pRow; break; }
          if (Array.isArray(pRow.challanIds) && pRow.challanIds.indexOf(matched[0].id) >= 0) { existingTx = pRow; break; }
        }
        return sendJson(res, 200, Object.assign({ ok: true, alreadyPaid: true, transaction: existingTx }, buildFleetPayload(store)));
      }
      var nowIso = new Date().toISOString();
      var mode = String(body.mode || 'Parivahan e-Challan Gateway');
      for (var u = 0; u < unpaid.length; u++) {
        unpaid[u].status = 'paid';
        unpaid[u].challanType = 'Paid';
        unpaid[u].paymentRef = refNo;
        unpaid[u].paymentMode = mode;
        unpaid[u].paidAt = nowIso;
      }
      var computed = unpaid.reduce(function (s, c) { return s + (Number(c.echallanPrice != null ? c.echallanPrice : c.amount) || 0); }, 0);
      var total = body.paidAmount != null && isFinite(Number(body.paidAmount)) && Number(body.paidAmount) > 0 ? Math.round(Number(body.paidAmount)) : computed;
      var tx = {
        id: 'pay-' + crypto.randomBytes(4).toString('hex'),
        receiptNo: 'RCPT-' + nowIso.slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(2).toString('hex').toUpperCase(),
        challanIds: unpaid.map(function (c) { return c.id; }),
        challanNumbers: unpaid.map(function (c) { return c.challanNo; }),
        vehicleRegNos: unpaid.map(function (c) { return c.vehicleRegNo; }),
        totalAmount: total,
        mode: mode,
        portalName: String(body.portalName || unpaid[0].portalName || 'Parivahan e-Challan'),
        referenceNo: refNo,
        paidAt: nowIso,
        remarks: String(body.remarks || 'Receipt auto-updated after official portal payment.')
      };
      saveOfflineReceiptPdf(store, tx);
      store.payments.unshift(tx);
      saveStore(store);
      return sendJson(res, 201, Object.assign({ ok: true, alreadyPaid: false, transaction: tx, receiptPdfUrl: '/api/payments/' + encodeURIComponent(tx.id) + '/receipt' }, buildFleetPayload(store)));
    });
  }

  if (pathname === '/api/payments/auto-verify' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { ok: false, error: err.message });
      var idsV = Array.isArray(body.challanIds) ? body.challanIds : [];
      if (!idsV.length) return sendJson(res, 400, { ok: false, error: 'Provide challanIds to verify.' });
      var storeV = loadStore();
      var matchedV = storeV.challans.filter(function (c) { return idsV.indexOf(c.id) >= 0; });
      if (!matchedV.length) return sendJson(res, 404, { ok: false, error: 'Challan not found.' });
      var allPaidV = matchedV.every(function (c) { return c.status === 'paid'; });
      if (allPaidV) {
        var existingV = null;
        for (var pv = 0; pv < storeV.payments.length; pv++) {
          var rowV = storeV.payments[pv];
          if (Array.isArray(rowV.challanIds) && rowV.challanIds.indexOf(matchedV[0].id) >= 0) {
            existingV = rowV;
            break;
          }
        }
        return sendJson(res, 200, Object.assign({
          ok: true,
          paid: true,
          alreadyPaid: true,
          transaction: existingV,
          receiptPdfUrl: existingV ? ('/api/payments/' + encodeURIComponent(existingV.id) + '/receipt') : null,
          message: 'Payment confirmed and Receipt PDF ready.'
        }, buildFleetPayload(storeV)));
      }
      return sendJson(res, 200, {
        ok: true,
        paid: false,
        liveChecked: false,
        message: 'Ready to save your payment — click Payment Done or attach receipt to archive PDF.'
      });
    });
  }

  if (pathname === '/api/payments/gateway-prepare' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { ok: false, error: err.message });
      var storeG = loadStore();
      var gId = String(body.challanId || '').trim();
      var gNo = String(body.challanNo || '').trim().toUpperCase();
      var foundG = null;
      for (var gi = 0; gi < storeG.challans.length; gi++) {
        var gc = storeG.challans[gi];
        if ((gId && gc.id === gId) || (gNo && String(gc.challanNo || '').toUpperCase() === gNo)) {
          foundG = gc;
          break;
        }
      }
      if (!foundG) return sendJson(res, 404, { ok: false, error: 'Challan not found.' });
      var foundV = null;
      for (var gv = 0; gv < storeG.vehicles.length; gv++) {
        if (String(storeG.vehicles[gv].regNo || '').toUpperCase() === String(foundG.vehicleRegNo || '').toUpperCase()) {
          foundV = storeG.vehicles[gv];
          break;
        }
      }
      var isCtG = foundG.status === 'court' || foundG.category === 'court' || /^VC/i.test(foundG.challanNo || '');
      var pUrlG = isCtG ? 'https://vcourts.gov.in/virtualcourt/' : 'https://echallan.parivahan.gov.in/index/accused-challan';
      var pNameG = isCtG ? 'eCourts Virtual Court' : 'MoRTH Parivahan Official e-Challan';
      var chL5 = foundV && foundV.chassisNo ? String(foundV.chassisNo).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-5) : '';
      var enL5 = foundV && foundV.engineNo ? String(foundV.engineNo).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-5) : '';
      return sendJson(res, 200, {
        ok: true,
        portalUrl: pUrlG,
        portalName: pNameG,
        stateName: foundG.state || 'IN',
        stateCode: foundG.state || 'IN',
        challanNo: String(foundG.challanNo || '').toUpperCase(),
        vehicleRegNo: String(foundG.vehicleRegNo || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(),
        chassisLast5: chL5,
        engineLast5: enL5,
        searchMode: 'challan',
        serverPortalReachable: true,
        directBrowserRequired: true,
        statusMessage: 'Ready to launch ' + pNameG + ' in any browser (no extension required).',
        steps: [
          'Open ' + pNameG + ' in your browser.',
          'Paste Challan No. ' + foundG.challanNo + ', solve Captcha, click GET DETAIL, then Pay Now to reach Bank Payment Gateway.',
          'Confirm payment in FleetChallan to auto-save the Receipt PDF into data/receipts/ and download immediately.'
        ]
      });
    });
  }

  if (pathname === '/api/receipts/saved' && method === 'GET') {
    var listFiles = [];
    try {
      if (fs.existsSync(RECEIPTS_DIR)) {
        var rNames = fs.readdirSync(RECEIPTS_DIR);
        for (var rf = 0; rf < rNames.length; rf++) {
          var fn = rNames[rf];
          if (!/^[A-Za-z0-9._-]+$/.test(fn)) continue;
          var fp = path.resolve(RECEIPTS_DIR, fn);
          if (fp.indexOf(RECEIPTS_DIR + path.sep) !== 0) continue;
          var stF = fs.statSync(fp);
          if (stF.isFile()) {
            listFiles.push({ filename: fn, relativePath: 'data/receipts/' + fn, byteSize: stF.size, mimeType: 'application/pdf', savedAt: stF.mtime.toISOString() });
          }
        }
      }
    } catch (e) {}
    return sendJson(res, 200, { ok: true, directory: 'data/receipts', count: listFiles.length, files: listFiles });
  }

  if (pathname === '/api/payments/read-captcha' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { ok: false, error: err.message });
      var mathRaw = String(body.mathText || '').replace(/[=?]/g, ' ').replace(/\s+/g, ' ').trim();
      var mm = /^(\d{1,3})\s*([+\-xX*/])\s*(\d{1,3})$/.exec(mathRaw);
      if (mm) {
        var a = Number(mm[1]), op = mm[2], b = Number(mm[3]);
        var ans = op === '+' ? a + b : op === '-' ? a - b : (op === '*' || op === 'x' || op === 'X') ? a * b : (b !== 0 && a % b === 0 ? a / b : null);
        if (ans !== null) return sendJson(res, 200, { ok: true, text: String(ans), source: 'math' });
      }
      return sendJson(res, 503, { ok: false, error: 'Image captcha auto-fill requires the online FleetChallan server with GEMINI_API_KEY.' });
    });
  }

  if (pathname === '/api/payments/autofill-launcher' && method === 'GET') {
    var chIdL = String(parsed.query.challanId || '').trim();
    var storeL = loadStore();
    var foundCh = null;
    for (var li = 0; li < storeL.challans.length; li++) {
      if (storeL.challans[li].id === chIdL) { foundCh = storeL.challans[li]; break; }
    }
    if (!foundCh) return sendJson(res, 404, { error: 'Challan not found.' });
    var foundVeh = null;
    for (var lv = 0; lv < storeL.vehicles.length; lv++) {
      if (storeL.vehicles[lv].regNo.toUpperCase() === String(foundCh.vehicleRegNo || '').toUpperCase()) { foundVeh = storeL.vehicles[lv]; break; }
    }
    var isCt = foundCh.status === 'court' || foundCh.category === 'court' || /^VC/i.test(foundCh.challanNo || '');
    var pUrl = isCt ? 'https://vcourts.gov.in/virtualcourt/' : 'https://echallan.parivahan.gov.in/index/accused-challan';
    var pName = isCt ? 'eCourts Virtual Court' : 'MoRTH Parivahan Official e-Challan';
    if (!isCt) {
      for (var lp = 0; lp < DEFAULT_PORTALS.length; lp++) {
        var dp = DEFAULT_PORTALS[lp];
        if ((dp.id === foundCh.portalId || dp.stateCode === foundCh.state) && dp.payUrl && dp.payUrl !== 'https://echallan.parivahan.gov.in/index/accused-challan' && dp.payUrl !== 'https://vcourts.gov.in/virtualcourt/') {
          pUrl = dp.payUrl;
          pName = dp.shortName;
          break;
        }
      }
    }
    var safeCh = String(foundCh.challanNo || '').replace(/[^A-Za-z0-9-]/g, '').toUpperCase().slice(0, 40);
    var safeReg = String(foundCh.vehicleRegNo || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 20);
    var safeChs = foundVeh && foundVeh.chassisNo ? String(foundVeh.chassisNo).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-5) : '';
    var safeEng = foundVeh && foundVeh.engineNo ? String(foundVeh.engineNo).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-5) : '';
    var batLines = [
      '@echo off',
      'title FleetChallan Direct Official Portal Auto-Pay - ' + safeCh,
      'echo Opening official portal: ' + pName + ' (' + pUrl + ')',
      'start "" "' + pUrl + '"',
      '<nul set /p="' + safeCh + '" | clip',
      'echo [COPIED] Challan No ' + safeCh + ' is in your clipboard. Press Ctrl+V on the portal.',
      'echo Press ENTER to copy Vehicle No (' + safeReg + ')...',
      'pause >nul',
      '<nul set /p="' + safeReg + '" | clip',
      'echo [COPIED] Vehicle Reg No ' + safeReg + ' is now in your clipboard.',
      safeChs ? 'echo Press ENTER to copy Chassis Last 5 (' + safeChs + ')... & pause >nul & <nul set /p="' + safeChs + '" | clip' : 'rem no chassis',
      safeEng ? 'echo Press ENTER to copy Engine Last 5 (' + safeEng + ')... & pause >nul & <nul set /p="' + safeEng + '" | clip' : 'rem no engine',
      'pause'
    ];
    var batBuf = Buffer.from(batLines.join('\\r\\n'), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="AutoPay-' + (safeCh || 'Challan') + '.bat"',
      'Content-Length': batBuf.length
    });
    return res.end(batBuf);
  }

  if (pathname === '/api/payments/auto-open' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { ok: false, error: err.message });
      var storeA = loadStore();
      var reqChId = String(body.challanId || '').trim();
      var chObj = null;
      if (reqChId) {
        for (var ai = 0; ai < storeA.challans.length; ai++) {
          if (storeA.challans[ai].id === reqChId) { chObj = storeA.challans[ai]; break; }
        }
      }
      var vehObj = null;
      if (chObj) {
        for (var av = 0; av < storeA.vehicles.length; av++) {
          if (storeA.vehicles[av].regNo.toUpperCase() === String(chObj.vehicleRegNo || '').toUpperCase()) {
            vehObj = storeA.vehicles[av];
            break;
          }
        }
      }

      var challanNoA = String(body.challanNo || (chObj && chObj.challanNo) || '').replace(/[^A-Za-z0-9-]/g, '').toUpperCase().slice(0, 40);
      var regNoA = String(body.vehicleRegNo || (chObj && chObj.vehicleRegNo) || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 20);
      var chsRawA = String(body.chassisLast5 || (vehObj && vehObj.chassisNo) || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      var engRawA = String(body.engineLast5 || (vehObj && vehObj.engineNo) || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      var chassisLast5A = chsRawA.length >= 5 ? chsRawA.slice(-5) : chsRawA;
      var engineLast5A = engRawA.length >= 5 ? engRawA.slice(-5) : engRawA;
      var stateCodeA = String(body.stateCode || (chObj && chObj.state) || (vehObj && vehObj.stateCode) || 'IN').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 2);
      var stateNameA = String(body.stateName || stateCodeA || 'India').trim().slice(0, 50);

      var isCtA = chObj && (chObj.status === 'court' || chObj.category === 'court' || /^VC/i.test(chObj.challanNo || ''));
      var baseUrlA = isCtA ? 'https://vcourts.gov.in/virtualcourt/' : 'https://echallan.parivahan.gov.in/index/accused-challan';
      var portalNameA = isCtA ? 'eCourts Virtual Court' : 'MoRTH Parivahan Official e-Challan';
      if (chObj && !isCtA) {
        for (var ap = 0; ap < DEFAULT_PORTALS.length; ap++) {
          var dpa = DEFAULT_PORTALS[ap];
          if ((dpa.id === chObj.portalId || dpa.stateCode === stateCodeA) && dpa.payUrl && dpa.payUrl !== 'https://echallan.parivahan.gov.in/index/accused-challan' && dpa.payUrl !== 'https://vcourts.gov.in/virtualcourt/') {
            baseUrlA = dpa.payUrl;
            portalNameA = dpa.shortName;
            break;
          }
        }
      }

      if (typeof body.portalUrl === 'string' && body.portalUrl.trim()) {
        try {
          var parsedOverride = url.parse(body.portalUrl.trim().split('#')[0]);
          var ovHost = String(parsedOverride.hostname || '').toLowerCase();
          var allowedHost = (
            ovHost.indexOf('.gov.in') === ovHost.length - 7 ||
            ovHost.indexOf('.nic.in') === ovHost.length - 7 ||
            ovHost.indexOf('.mahait.org') === ovHost.length - 11
          );
          if (parsedOverride.protocol === 'https:' && allowedHost && ovHost.indexOf('echallan.app') < 0) {
            baseUrlA = body.portalUrl.trim().split('#')[0];
            if (typeof body.portalName === 'string' && body.portalName.trim()) {
              portalNameA = body.portalName.trim().slice(0, 80);
            }
          }
        } catch (e) {}
      }

      var autoPayload = JSON.stringify({
        c: challanNoA,
        v: regNoA,
        ch: chassisLast5A,
        en: engineLast5A,
        sc: stateCodeA,
        sn: stateNameA,
        ts: Date.now()
      });
      var b64Url = Buffer.from(autoPayload, 'utf8').toString('base64').replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '');
      var launchUrl = baseUrlA.split('#')[0] + '#fc_auto=' + b64Url;

      var launchedLocally = false;
      var browserUsed = null;
      if (process.platform === 'win32' && fs.existsSync(path.resolve(EXT_DIR, 'manifest.json'))) {
        var pf = process.env.ProgramFiles || 'C:\\\\Program Files';
        var pf86 = process.env['ProgramFiles(x86)'] || 'C:\\\\Program Files (x86)';
        var localApp = process.env.LOCALAPPDATA || '';
        var browserCandidates = [
          { name: 'edge', exe: path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
          { name: 'edge', exe: path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
          { name: 'edge', exe: localApp ? path.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : '' },
          { name: 'chrome', exe: path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe') },
          { name: 'chrome', exe: path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe') },
          { name: 'chrome', exe: localApp ? path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe') : '' }
        ];
        var chosen = null;
        for (var bc = 0; bc < browserCandidates.length; bc++) {
          if (browserCandidates[bc].exe && fs.existsSync(browserCandidates[bc].exe)) {
            chosen = browserCandidates[bc];
            break;
          }
        }
        if (chosen) {
          try {
            if (!fs.existsSync(BROWSER_PROFILE_DIR)) {
              fs.mkdirSync(BROWSER_PROFILE_DIR, { recursive: true });
            }
            var child = childProcess.spawn(
              chosen.exe,
              [
                '--disable-extensions-except=' + EXT_DIR,
                '--load-extension=' + EXT_DIR,
                '--user-data-dir=' + BROWSER_PROFILE_DIR,
                '--no-first-run',
                '--no-default-browser-check',
                launchUrl
              ],
              { detached: true, stdio: 'ignore', windowsHide: false }
            );
            child.unref();
            launchedLocally = true;
            browserUsed = chosen.name;
          } catch (spawnErr) {
            launchedLocally = false;
          }
        }
      }

      return sendJson(res, 200, {
        ok: true,
        launchedLocally: launchedLocally,
        browser: browserUsed,
        launchUrl: launchUrl,
        portalName: portalNameA,
        stateName: stateNameA
      });
    });
  }

  if (pathname === '/api/payments/autofill-extension' && method === 'GET') {
    var extNames = ['manifest.json', 'content.js', 'README.txt'];
    var extEntries = [];
    for (var ei = 0; ei < extNames.length; ei++) {
      var efPath = path.resolve(EXT_DIR, extNames[ei]);
      if (fs.existsSync(efPath)) {
        extEntries.push({
          name: 'FleetChallan-AutoCaptcha-Extension/' + extNames[ei],
          data: fs.readFileSync(efPath)
        });
      }
    }
    if (!extEntries.length) {
      return sendJson(res, 404, { error: 'Extension files not found in local chrome-autofill-extension folder.' });
    }
    // Minimal IEEE CRC32 + STORE PKZIP builder (zero dependencies, Win7 Node v12+ safe)
    var crcTbl = new Uint32Array(256);
    for (var ci = 0; ci < 256; ci++) {
      var cv = ci;
      for (var ck = 0; ck < 8; ck++) cv = (cv & 1) ? (0xedb88320 ^ (cv >>> 1)) : (cv >>> 1);
      crcTbl[ci] = cv >>> 0;
    }
    var locParts = [];
    var cenParts = [];
    var zOff = 0;
    for (var ze = 0; ze < extEntries.length; ze++) {
      var zName = Buffer.from(extEntries[ze].name, 'utf8');
      var zData = extEntries[ze].data;
      var zCrc = 0xffffffff;
      for (var zb = 0; zb < zData.length; zb++) zCrc = crcTbl[(zCrc ^ zData[zb]) & 0xff] ^ (zCrc >>> 8);
      zCrc = (zCrc ^ 0xffffffff) >>> 0;
      var lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(0x0800, 6);
      lh.writeUInt16LE(0, 8);
      lh.writeUInt32LE(zCrc, 14);
      lh.writeUInt32LE(zData.length, 18);
      lh.writeUInt32LE(zData.length, 22);
      lh.writeUInt16LE(zName.length, 26);
      locParts.push(lh, zName, zData);

      var chdr = Buffer.alloc(46);
      chdr.writeUInt32LE(0x02014b50, 0);
      chdr.writeUInt16LE(20, 4);
      chdr.writeUInt16LE(20, 6);
      chdr.writeUInt16LE(0x0800, 8);
      chdr.writeUInt16LE(0, 10);
      chdr.writeUInt32LE(zCrc, 16);
      chdr.writeUInt32LE(zData.length, 20);
      chdr.writeUInt32LE(zData.length, 24);
      chdr.writeUInt16LE(zName.length, 28);
      chdr.writeUInt32LE(zOff, 42);
      cenParts.push(chdr, zName);
      zOff += lh.length + zName.length + zData.length;
    }
    var cenBuf = Buffer.concat(cenParts);
    var eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(extEntries.length, 8);
    eocd.writeUInt16LE(extEntries.length, 10);
    eocd.writeUInt32LE(cenBuf.length, 12);
    eocd.writeUInt32LE(zOff, 16);
    var zipOut = Buffer.concat(locParts.concat([cenBuf, eocd]));
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="FleetChallan-AutoCaptcha-Extension.zip"',
      'Content-Length': zipOut.length
    });
    return res.end(zipOut);
  }

  if (pathname === '/api/reports/export' && method === 'GET') {
    var storeR = loadStore();
    var view = String(parsed.query.view || 'challans');
    var fmt = String(parsed.query.format || 'pdf').toLowerCase();
    var qReg = String(parsed.query.vehicleRegNo || '').trim().toUpperCase();
    var qState = String(parsed.query.stateCode || '').trim().toUpperCase();
    var qStatus = String(parsed.query.status || 'all').trim().toLowerCase();
    var qExp = String(parsed.query.expiryWindow || 'all').trim().toLowerCase();
    var qFrom = String(parsed.query.fromDate || '').trim();
    var qTo = String(parsed.query.toDate || '').trim();
    var headers = [];
    var rows = [];

    if (view === 'rto_compliance') {
      headers = ['Vehicle No', 'RTO Office', 'Document', 'Valid Upto', 'Days Left', 'Status'];
      for (var vi = 0; vi < storeR.vehicles.length; vi++) {
        var rv = storeR.vehicles[vi];
        if (qReg && qReg !== 'ALL' && rv.regNo.toUpperCase() !== qReg) continue;
        if (qState && qState !== 'ALL' && String(rv.stateCode || '').toUpperCase() !== qState) continue;
        for (var di = 0; di < DOC_KEYS.length; di++) {
          var dk = DOC_KEYS[di];
          var dVal = rv.rto && rv.rto[dk] ? rv.rto[dk] : '';
          var dLeft = daysUntilIso(dVal);
          if (qExp === 'expired' && (dLeft === null || dLeft >= 0)) continue;
          if (qExp === '30d' && (dLeft === null || dLeft > 30)) continue;
          if (qExp === '60d' && (dLeft === null || dLeft > 60)) continue;
          var hSt = dLeft === null ? 'MISSING' : (dLeft < 0 ? 'EXPIRED' : (dLeft <= 7 ? 'CRITICAL' : (dLeft <= 30 ? 'DUE 30D' : 'VALID')));
          rows.push([rv.regNo, rv.rtoName || rv.rtoCode || '', DOC_LABELS[dk] || dk, dVal || 'Not Recorded', dLeft === null ? 'N/A' : dLeft, hSt]);
        }
      }
    } else if (view === 'payments') {
      headers = ['Receipt No', 'Paid Date', 'Vehicles', 'Challans Settled', 'Mode', 'UTR / Ref', 'Paid (INR)'];
      for (var pi = 0; pi < storeR.payments.length; pi++) {
        var rp = storeR.payments[pi];
        var vList = Array.isArray(rp.vehicleRegNos) ? rp.vehicleRegNos : [];
        if (qReg && qReg !== 'ALL' && vList.indexOf(qReg) < 0) continue;
        rows.push([rp.receiptNo, String(rp.paidAt || '').slice(0, 10), vList.join(', '), (rp.challanNumbers || []).join(', '), rp.mode, rp.referenceNo, rp.totalAmount]);
      }
    } else if (view === 'vehicle_liability' || view === 'executive_summary') {
      headers = ['Vehicle No', 'State', 'RTO Office', 'Total Challans', 'Unpaid', 'Court', 'Pending Fine', 'eChallan Due'];
      for (var li = 0; li < storeR.vehicles.length; li++) {
        var lv = storeR.vehicles[li];
        if (qReg && qReg !== 'ALL' && lv.regNo.toUpperCase() !== qReg) continue;
        if (qState && qState !== 'ALL' && String(lv.stateCode || '').toUpperCase() !== qState) continue;
        var vCh = storeR.challans.filter(function (c) { return c.vehicleRegNo.toUpperCase() === lv.regNo.toUpperCase(); });
        var uCnt = 0;
        var cCnt = 0;
        var pFine = 0;
        var pDue = 0;
        for (var ci = 0; ci < vCh.length; ci++) {
          if (vCh[ci].status === 'court') { cCnt++; pFine += vCh[ci].amount || 0; pDue += vCh[ci].echallanPrice != null ? vCh[ci].echallanPrice : (vCh[ci].amount || 0); }
          else if (vCh[ci].status !== 'paid') { uCnt++; pFine += vCh[ci].amount || 0; pDue += vCh[ci].echallanPrice != null ? vCh[ci].echallanPrice : (vCh[ci].amount || 0); }
        }
        if (qStatus === 'pending' && (uCnt + cCnt) === 0) continue;
        rows.push([lv.regNo, lv.stateCode || '', lv.rtoName || lv.rtoCode || '', vCh.length, uCnt, cCnt, pFine, pDue]);
      }
    } else {
      headers = ['Vehicle No', 'Challan No', 'Fine', 'eChallan Price', 'Challan Type', 'Status', 'Issued Date', 'Offense'];
      for (var ri = 0; ri < storeR.challans.length; ri++) {
        var rcItem = storeR.challans[ri];
        if (qStatus === 'pending' && rcItem.status === 'paid') continue;
        if (qStatus !== 'all' && qStatus !== 'pending' && rcItem.status !== qStatus) continue;
        if (qReg && qReg !== 'ALL' && rcItem.vehicleRegNo.toUpperCase() !== qReg) continue;
        if (qFrom && String(rcItem.issuedDate || '').slice(0, 10) < qFrom) continue;
        if (qTo && String(rcItem.issuedDate || '').slice(0, 10) > qTo) continue;
        rows.push([rcItem.vehicleRegNo, rcItem.challanNo, rcItem.amount, rcItem.echallanPrice != null ? rcItem.echallanPrice : rcItem.amount, rcItem.challanType || rcItem.status, rcItem.status.toUpperCase(), rcItem.issuedDate, rcItem.offense]);
      }
    }

    var title = 'FleetChallan Report (' + view + ') - ' + storeR.registeredProfile.companyName;
    if (fmt === 'excel' || fmt === 'xls') {
      var xls = buildSimpleExcel(title, headers, rows);
      res.writeHead(200, { 'Content-Type': 'application/vnd.ms-excel; charset=utf-8', 'Content-Disposition': 'attachment; filename="FleetChallan-' + view + '.xls"', 'Content-Length': xls.length });
      return res.end(xls);
    }
    if (fmt === 'csv') {
      var csvOut = [headers.map(escapeCsv).join(',')].concat(rows.map(function (rw) { return rw.map(escapeCsv).join(','); })).join('\\r\\n');
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="FleetChallan-' + view + '.csv"' });
      return res.end(csvOut);
    }
    var pdfLines = ['Generated: ' + new Date().toISOString().slice(0, 19) + ' | Records: ' + rows.length].concat(rows.slice(0, 42).map(function (rw) {
      return rw.slice(0, 6).join(' | ');
    }));
    var repPdf = buildSimplePdf(title, pdfLines);
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="FleetChallan-' + view + '.pdf"', 'Content-Length': repPdf.length });
    return res.end(repPdf);
  }

  if (pathname === '/api/autocheck/config' && method === 'PUT') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var store = loadStore();
      var interval = Math.max(1, Math.min(720, Number(body.intervalHours) || 12));
      var enabledFlag = typeof body.enabled === 'boolean' ? body.enabled : Boolean(store.autoCheck.enabled);
      var portalsReq = Array.isArray(body.portalsEnabled) ? body.portalsEnabled.filter(function (id) { return ALL_PORTAL_IDS.indexOf(id) >= 0; }) : store.autoCheck.portalsEnabled;
      if (!portalsReq || portalsReq.length === 0) portalsReq = ALL_PORTAL_IDS.slice();
      store.autoCheck = Object.assign({}, store.autoCheck, {
        enabled: enabledFlag,
        intervalHours: interval,
        portalsEnabled: portalsReq,
        allPortalsMigrated: true,
        nextRunAt: enabledFlag ? new Date(Date.now() + interval * 3600 * 1000).toISOString() : null
      });
      saveStore(store);
      return sendJson(res, 200, buildFleetPayload(store));
    });
  }

  if (pathname === '/api/vehicles/import' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var rowsIn = Array.isArray(body.rows) ? body.rows : [];
      var store = loadStore();
      var createdCount = 0;
      var updatedCount = 0;
      for (var i = 0; i < rowsIn.length; i++) {
        var r = rowsIn[i];
        var reg = String(r && r.regNo || '').trim().toUpperCase();
        if (reg.length < 5) continue;
        var found = -1;
        for (var j = 0; j < store.vehicles.length; j++) {
          if (store.vehicles[j].regNo.toUpperCase() === reg) { found = j; break; }
        }
        if (found >= 0) {
          store.vehicles[found] = Object.assign({}, store.vehicles[found], {
            yearMfg: Number(r.yearMfg) || store.vehicles[found].yearMfg,
            chassisNo: String(r.chassisNo || store.vehicles[found].chassisNo || '').trim().toUpperCase(),
            engineNo: String(r.engineNo || store.vehicles[found].engineNo || '').trim().toUpperCase(),
            regDate: String(r.regDate || store.vehicles[found].regDate || '').trim()
          });
          updatedCount++;
        } else {
          store.vehicles.push({
            sno: store.vehicles.length + 1,
            regNo: reg,
            yearMfg: Number(r.yearMfg) || 2022,
            chassisNo: String(r.chassisNo || '').trim().toUpperCase(),
            engineNo: String(r.engineNo || '').trim().toUpperCase(),
            regDate: String(r.regDate || '').trim(),
            stateCode: reg.slice(0, 2),
            rtoCode: reg.slice(0, 4),
            rtoName: reg.slice(0, 2) + ' RTO',
            make: 'Commercial Vehicle',
            lastCheckedAt: null,
            lastCheckedPortals: [],
            rto: { fitnessValidUpto: '', taxValidUpto: '', permitValidUpto: '', insuranceValidUpto: '', pucValidUpto: '' }
          });
          createdCount++;
        }
      }
      saveStore(store);
      return sendJson(res, 200, Object.assign({ createdCount: createdCount, updatedCount: updatedCount }, buildFleetPayload(store)));
    });
  }

  var manualSyncMatch = /^\\/api\\/vehicles\\/([^/]+)\\/manual-sync$/.exec(pathname);
  if (manualSyncMatch && method === 'POST') {
    var msReg = decodeURIComponent(manualSyncMatch[1]).trim().toUpperCase();
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var store = loadStore();
      var addedCount = 0;
      var updatedCount = 0;
      if (body.replaceSeeded) {
        store.challans = store.challans.filter(function (c) {
          return !(c.vehicleRegNo.toUpperCase() === msReg && (c.id.indexOf('chl-seed-') === 0 || c.id.indexOf('chl-sync-') === 0));
        });
      }
      var incoming = Array.isArray(body.challans) ? body.challans : [];
      for (var i = 0; i < incoming.length; i++) {
        var item = incoming[i];
        var cNo = String(item.challanNo || '').trim().toUpperCase();
        if (!cNo) continue;
        var exIdx = -1;
        for (var j = 0; j < store.challans.length; j++) {
          if (store.challans[j].challanNo.toUpperCase() === cNo && store.challans[j].vehicleRegNo.toUpperCase() === msReg) { exIdx = j; break; }
        }
        var rec = {
          id: exIdx >= 0 ? store.challans[exIdx].id : ('chl-man-' + crypto.randomBytes(5).toString('hex')),
          challanNo: cNo,
          vehicleRegNo: msReg,
          portalId: String(item.portalId || 'parivahan_echallan'),
          portalName: 'Parivahan e-Challan',
          category: item.category || 'traffic',
          offense: String(item.offense || 'Traffic Violation'),
          section: String(item.section || 'MV Act'),
          location: String(item.location || 'Highway'),
          state: msReg.slice(0, 2),
          issuedDate: String(item.issuedDate || new Date().toISOString().slice(0, 10)),
          dueDate: String(item.dueDate || new Date().toISOString().slice(0, 10)),
          amount: Math.max(0, Math.round(Number(item.amount) || 0)),
          status: item.status || 'unpaid',
          payUrl: 'https://echallan.parivahan.gov.in/index/accused-challan',
          source: 'manual_portal'
        };
        if (exIdx >= 0) { store.challans[exIdx] = Object.assign({}, store.challans[exIdx], rec); updatedCount++; }
        else { store.challans.unshift(rec); addedCount++; }
      }
      for (var vIdx = 0; vIdx < store.vehicles.length; vIdx++) {
        if (store.vehicles[vIdx].regNo.toUpperCase() === msReg) {
          store.vehicles[vIdx].lastCheckedAt = new Date().toISOString();
          break;
        }
      }
      saveStore(store);
      return sendJson(res, 200, Object.assign({ addedCount: addedCount, updatedCount: updatedCount }, buildFleetPayload(store)));
    });
  }

  if (pathname === '/api/fleet/clear-sample' && method === 'POST') {
    var storeClr = loadStore();
    var beforeClr = storeClr.challans.length;
    storeClr.challans = storeClr.challans.filter(function (c) {
      return c.id.indexOf('chl-seed-') !== 0 && c.id.indexOf('chl-sync-') !== 0;
    });
    var removedCount = beforeClr - storeClr.challans.length;
    saveStore(storeClr);
    return sendJson(res, 200, Object.assign({ removedCount: removedCount }, buildFleetPayload(storeClr)));
  }

  if (pathname === '/api/alerts/test' && method === 'POST') {
    var storeT = loadStore();
    var msgT = 'FleetChallan Test Alert — ' + storeT.registeredProfile.companyName + ' (' + storeT.registeredProfile.phone + '). Expiry reminders active (30 days prior, repeat every 7 days).';
    return sendJson(res, 200, Object.assign({
      sentCount: 0,
      failedCount: 0,
      manualReadyCount: (storeT.alertConfig.whatsappNumbers || []).length + (storeT.alertConfig.emails || []).length,
      whatsappMessage: msgT,
      emailSubject: 'FleetChallan Test Expiry Alert',
      emailText: msgT
    }, buildFleetPayload(storeT)));
  }

  if (pathname === '/api/alerts/config' && method === 'PUT') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var store = loadStore();
      store.alertConfig = Object.assign({}, store.alertConfig, body);
      saveStore(store);
      return sendJson(res, 200, buildFleetPayload(store));
    });
  }

  if (pathname === '/api/alerts/mark-renewed' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var store = loadStore();
      var reg = String(body.regNo || '').trim().toUpperCase();
      var docKey = String(body.docKey || '');
      var dt = String(body.newValidUpto || '');
      if (DOC_KEYS.indexOf(docKey) < 0 || !/^\\d{4}-\\d{2}-\\d{2}$/.test(dt)) {
        return sendJson(res, 400, { error: 'Invalid document type or date.' });
      }
      for (var i = 0; i < store.vehicles.length; i++) {
        if (store.vehicles[i].regNo.toUpperCase() === reg) {
          store.vehicles[i].rto[docKey] = dt;
          delete store.expiryTrackers[reg + '::' + docKey];
          saveStore(store);
          return sendJson(res, 200, Object.assign({ vehicle: store.vehicles[i] }, buildFleetPayload(store)));
        }
      }
      return sendJson(res, 404, { error: 'Vehicle not found.' });
    });
  }

  if (pathname === '/api/alerts/dispatch' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var store = loadStore();
      var active = evaluateAlerts(store);
      var nowIso = new Date().toISOString();
      var repeatMs = (Number(store.alertConfig.repeatEveryDays) || 7) * MS_PER_DAY;
      var nextIso = new Date(Date.now() + repeatMs).toISOString();
      if (body.markManualSent) {
        for (var i = 0; i < active.length; i++) {
          var item = active[i];
          store.expiryTrackers[item.key] = {
            key: item.key,
            vehicleRegNo: item.vehicleRegNo,
            docKey: item.docKey,
            trackedExpiryDate: item.validUpto,
            firstRemindedAt: nowIso,
            lastRemindedAt: nowIso,
            nextReminderAt: nextIso,
            reminderCount: (item.reminderCount || 0) + 1,
            lastChannel: ['whatsapp', 'email']
          };
        }
        store.alertLogs.unshift({
          id: 'alt-' + crypto.randomBytes(4).toString('hex'),
          dispatchedAt: nowIso,
          trigger: 'manual',
          itemCount: active.length,
          summary: 'Logged reminder sent for ' + active.length + ' expiring document(s).',
          deliveries: []
        });
        saveStore(store);
      }
      return sendJson(res, 200, Object.assign({ dispatched: Boolean(body.markManualSent), dueItemsCount: active.length, sentCount: body.markManualSent ? active.length : 0, failedCount: 0, manualReadyCount: active.length, whatsappMessage: '', emailSubject: '', emailText: '' }, buildFleetPayload(store)));
    });
  }

  if (pathname === '/api/export/csv' && method === 'GET') {
    var store = loadStore();
    var lines = [['S.NO', 'REG.NO', 'YEAR', 'RTO', 'CHASSIS', 'ENGINE', 'FITNESS', 'TAX', 'PERMIT', 'INSURANCE', 'PUC'].map(escapeCsv).join(',')];
    for (var i = 0; i < store.vehicles.length; i++) {
      var v = store.vehicles[i];
      lines.push([v.sno, v.regNo, v.yearMfg, v.rtoName, v.chassisNo, v.engineNo, v.rto.fitnessValidUpto, v.rto.taxValidUpto, v.rto.permitValidUpto, v.rto.insuranceValidUpto, v.rto.pucValidUpto].map(escapeCsv).join(','));
    }
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="fleetchallan-export.csv"' });
    return res.end(lines.join('\\r\\n'));
  }

  if (pathname === '/api/challans/export/csv' && method === 'GET') {
    var storeC = loadStore();
    var rowsC = [['CHALLAN NO', 'VEHICLE', 'STATUS', 'FINE', 'ECHALLAN PRICE', 'ISSUED', 'OFFENSE', 'PORTAL'].map(escapeCsv).join(',')];
    for (var j = 0; j < storeC.challans.length; j++) {
      var c = storeC.challans[j];
      rowsC.push([c.challanNo, c.vehicleRegNo, c.status, c.amount, c.echallanPrice != null ? c.echallanPrice : c.amount, c.issuedDate, c.offense, c.portalName].map(escapeCsv).join(','));
    }
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="challans-export.csv"' });
    return res.end(rowsC.join('\\r\\n'));
  }

  var dlMatch = /^\\/api\\/challans\\/([A-Za-z0-9_-]{3,64})\\/download$/.exec(pathname);
  if (dlMatch && method === 'GET') {
    var storeD = loadStore();
    var ch = null;
    for (var x = 0; x < storeD.challans.length; x++) {
      if (storeD.challans[x].id === dlMatch[1]) { ch = storeD.challans[x]; break; }
    }
    if (!ch) return sendJson(res, 404, { error: 'Challan not found.' });
    var pdf = buildSimplePdf('FleetChallan — Challan Slip (' + ch.challanNo + ')', [
      'Registered Operator: ' + storeD.registeredProfile.companyName + ' (' + storeD.registeredProfile.phone + ')',
      'Vehicle Reg. No.: ' + ch.vehicleRegNo,
      'Challan Number: ' + ch.challanNo,
      'Status: ' + String(ch.status || '').toUpperCase(),
      'Original Fine: INR ' + ch.amount,
      'eChallan Price: INR ' + (ch.echallanPrice != null ? ch.echallanPrice : ch.amount),
      'Issued Date: ' + ch.issuedDate,
      'Offense: ' + ch.offense,
      'Section: ' + ch.section,
      'Location: ' + ch.location,
      'Portal: ' + ch.portalName,
      'Official Pay URL: ' + ch.payUrl
    ]);
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="Challan-' + ch.challanNo.replace(/[^A-Za-z0-9_-]/g, '') + '.pdf"', 'Content-Length': pdf.length });
    return res.end(pdf);
  }

  var rcptMatch = /^\\/api\\/payments\\/([A-Za-z0-9_-]{3,64})\\/receipt$/.exec(pathname);
  if (rcptMatch && method === 'GET') {
    var storeP = loadStore();
    var tx = null;
    for (var p = 0; p < storeP.payments.length; p++) {
      if (storeP.payments[p].id === rcptMatch[1]) { tx = storeP.payments[p]; break; }
    }
    if (!tx) return sendJson(res, 404, { error: 'Receipt not found.' });
    var rPdf = null;
    if (tx.savedReceiptFile && /^[A-Za-z0-9._-]+$/.test(tx.savedReceiptFile)) {
      var savedFp = path.resolve(RECEIPTS_DIR, path.basename(tx.savedReceiptFile));
      if (savedFp.indexOf(RECEIPTS_DIR + path.sep) === 0 && fs.existsSync(savedFp)) {
        try { rPdf = fs.readFileSync(savedFp); } catch (e) {}
      }
    }
    if (!rPdf) {
      rPdf = saveOfflineReceiptPdf(storeP, tx) || buildSimplePdf('FleetChallan — Payment Receipt (' + tx.receiptNo + ')', [
        'Registered Operator: ' + storeP.registeredProfile.companyName,
        'Receipt Number: ' + tx.receiptNo,
        'Paid At: ' + tx.paidAt,
        'Total Paid: INR ' + tx.totalAmount,
        'Payment Mode: ' + tx.mode,
        'Reference / UTR: ' + tx.referenceNo,
        'Challans Settled: ' + (tx.challanNumbers || []).join(', ')
      ]);
    }
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="Receipt-' + tx.receiptNo + '.pdf"',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': rPdf.length
    });
    return res.end(rPdf);
  }

  if (pathname === '/api/consent/accept' && method === 'POST') {
    return readJsonBody(req, function (err, body) {
      if (err) return sendJson(res, 400, { error: err.message });
      var name = String(body.acceptedByName || '').trim();
      var org = String(body.organization || '').trim();
      var place = String(body.place || 'India').trim();
      if (name.length < 2 || org.length < 2 || place.length < 2) {
        return sendJson(res, 400, { error: 'Enter full signatory name, organization, and place.' });
      }
      if (body.dependencyConsent !== true || body.indemnificationConsent !== true) {
        return sendJson(res, 400, { error: 'Both Dependency Resource Consent and Indemnification checkboxes must be accepted.' });
      }
      var store = loadStore();
      store.legalConsent = {
        accepted: true,
        version: '1.0-IN-2026',
        acceptedAt: new Date().toISOString(),
        acceptedByName: name.slice(0, 80),
        organization: org.slice(0, 100),
        email: String(body.email || store.registeredProfile.email || '').trim().toLowerCase().slice(0, 120),
        phone: String(body.phone || store.registeredProfile.phone || '').trim().slice(0, 20),
        place: place.slice(0, 80),
        dependencyConsent: true,
        indemnificationConsent: true,
        userAgent: String(req.headers['user-agent'] || '').slice(0, 180)
      };
      saveStore(store);
      return sendJson(res, 200, Object.assign({ legalConsent: store.legalConsent }, buildFleetPayload(store)));
    });
  }

  if (pathname === '/api/consent/agreement-pdf' && method === 'GET') {
    var stL = loadStore();
    var lc = stL.legalConsent;
    var devName = process.env.DEVELOPER_NAME || 'Vaibhav Balde';
    var devEmail = process.env.DEVELOPER_EMAIL || 'vaibhave.balde@gmail.com';
    var lPdf = buildSimplePdf('Software Terms, Liability Disclaimer & Dependency Consent (India)', [
      'Binding Legal Instrument - Republic of India (Indian Contract Act 1872, IT Act 2000, DPDP Act 2023)',
      'Software: FleetChallan - Commercial Fleet RTO & Traffic Challan Tracker | Version: 1.0-IN-2026',
      'Creator / Developer: ' + devName + ' (' + devEmail + ')',
      'Registered Licensee: ' + stL.registeredProfile.companyName + ' (' + stL.registeredProfile.email + ')',
      '---',
      '1. ACCEPTANCE: Installing or using this Software binds the User under Section 10A IT Act 2000.',
      '2. LICENSE: Limited, non-exclusive, revocable license. All IP belongs exclusively to ' + devName + '.',
      '3. DEPENDENCY CONSENT: User grants explicit consent to access local storage, OS APIs, network/HTTPS',
      '   (Parivahan, Vahan, Virtual Courts, eChallan.app), Node.js runtimes, and peripherals at User risk.',
      '4. USER OBLIGATIONS & PROHIBITED ACTS: User is solely liable for lawful operation, backups, and compliance',
      '   under IT Act 2000 (Sec 43/66), DPDP Act 2023, and BNS 2023. Reverse engineering & unlawful acts prohibited.',
      '5. AS-IS DISCLAIMER: Software is provided strictly AS-IS and AS-AVAILABLE with zero warranties.',
      '6. LIMITATION OF LIABILITY: Creator/Developer (' + devName + ') has ZERO liability for indirect, special,',
      '   consequential, data loss, business interruption, or statutory penalty claims. Aggregate cap: INR 1,000.',
      '7. INDEMNIFICATION (Sec 124-125 Indian Contract Act 1872): User fully indemnifies and holds harmless',
      '   ' + devName + ' against all claims, fines, damages, and legal costs arising from User acts or misuse.',
      '8. GOVERNING LAW: Republic of India. Arbitration under Arbitration & Conciliation Act 1996 (English).',
      '---',
      lc && lc.accepted
        ? 'ELECTRONICALLY ACCEPTED BY: ' + lc.acceptedByName + ' | Org: ' + lc.organization + ' | Place: ' + lc.place
        : 'EXECUTION STATUS: PENDING USER ACCEPTANCE',
      lc && lc.accepted
        ? 'ACCEPTED AT: ' + lc.acceptedAt + ' | Dependency Consent: YES | Indemnification Consent: YES'
        : 'User must execute electronic consent inside FleetChallan before operational use.'
    ]);
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="FleetChallan-Terms-Liability-Consent-India.pdf"',
      'Content-Length': lPdf.length
    });
    return res.end(lPdf);
  }

  if (pathname.indexOf('/api/') === 0) {
    return sendJson(res, 501, { ok: false, error: 'This developer/cloud endpoint is not available in local desktop mode.' });
  }

  return serveStatic(pathname, res);
});

server.listen(PORT, '0.0.0.0', function () {
  var lanUrls = getLanUrls(PORT);
  console.log('FleetChallan Multi-System Network Server running at http://127.0.0.1:' + PORT);
  if (lanUrls.length > 0) {
    console.log('Other systems on same LAN/Wi-Fi can open: ' + lanUrls.join('  or  '));
  }
});
`;
}
