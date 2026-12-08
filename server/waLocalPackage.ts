import type { AlertConfig } from '../src/types/fleet.ts';
import { buildZipArchive } from './offlineInstaller.ts';

function digitsOnly(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.startsWith('0') && digits.length === 11) return `91${digits.slice(1)}`;
  return digits;
}

export function buildWhatsAppLocalPackageZip(config: AlertConfig): Buffer {
  const sender = digitsOnly(config.whatsappSender || process.env.WA_SENDER_NUMBER || '919399040713') || '919399040713';
  const mode = config.whatsappMode || 'meta_cloud';
  const recipientsList = config.whatsappNumbers
    .filter((r) => r.enabled)
    .map((r) => digitsOnly(r.phone))
    .filter(Boolean);
  const recipientsCsv = recipientsList.length > 0 ? recipientsList.join(',') : '918318032033';

  const envExample = `# WhatsApp Multi-Number Alert Configuration (Without CallMeBot)
LOCAL_WA_SERVICE_URL=http://127.0.0.1:3001/send
LOCAL_WA_SERVICE_HEALTH_URL=http://127.0.0.1:3001/health
WA_SERVICE_HOST=127.0.0.1
WA_SERVICE_PORT=3001

# Mode options (NO CallMeBot):
#   meta_cloud  -> Official Meta WhatsApp Cloud API (Free tier / direct API, works on Node v11+)
#   webhook     -> Custom Webhook / n8n / Make / Google Apps Script (works on Node v11+)
#   web_browser -> Opens WhatsApp Web links automatically in browser for 1-click send (zero API keys)
WA_MODE=${mode}

# Configured Sender & Default Receiver Numbers (91 + 10 digits)
WA_SENDER_NUMBER=${sender}
WA_DEFAULT_RECIPIENTS=${recipientsCsv}

# Option A: Meta WhatsApp Cloud API (when WA_MODE=meta_cloud)
META_WA_PHONE_NUMBER_ID=YOUR_META_PHONE_NUMBER_ID
META_WA_ACCESS_TOKEN=YOUR_META_PERMANENT_OR_TEMP_TOKEN
META_WA_API_VERSION=v21.0
META_WA_MESSAGE_TYPE=template
META_WA_TEMPLATE_NAME=hello_world
META_WA_TEMPLATE_LANG=en_US

# Option B: Custom Webhook / Automation Bridge (when WA_MODE=webhook)
WA_WEBHOOK_URL=https://your-webhook-endpoint.example.com/send-whatsapp
WA_WEBHOOK_TOKEN=

# Delay between multiple recipients (ms)
WA_SEND_DELAY_MS=2000
`;

  const serviceJs = `const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const url = require("url");
const childProcess = require("child_process");

function loadDotEnv() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\\r?\\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.indexOf("#") === 0) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.indexOf('"') === 0 && val.lastIndexOf('"') === val.length - 1) ||
      (val.indexOf("'") === 0 && val.lastIndexOf("'") === val.length - 1)
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

function normalizePhone(raw) {
  const digits = String(raw || "").replace(/\\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return "91" + digits;
  if (digits.indexOf("0") === 0 && digits.length === 11) return "91" + digits.slice(1);
  return digits;
}

const LOG_FILE = path.join(__dirname, "wa_alert_logs.jsonl");

const CONFIG = {
  mode: (process.env.WA_MODE || "${mode}").toLowerCase(),
  senderNumber: normalizePhone(process.env.WA_SENDER_NUMBER || "${sender}"),
  recipients: (process.env.WA_DEFAULT_RECIPIENTS || "${recipientsCsv}")
    .split(",")
    .map(function (n) { return normalizePhone(n); })
    .filter(Boolean),
  meta: {
    phoneNumberId: process.env.META_WA_PHONE_NUMBER_ID || "",
    accessToken: process.env.META_WA_ACCESS_TOKEN || "",
    apiVersion: process.env.META_WA_API_VERSION || "v21.0",
    messageType: (process.env.META_WA_MESSAGE_TYPE || "template").toLowerCase(),
    templateName: process.env.META_WA_TEMPLATE_NAME || "hello_world",
    templateLang: process.env.META_WA_TEMPLATE_LANG || "en_US"
  },
  webhook: {
    endpointUrl: process.env.WA_WEBHOOK_URL || "",
    bearerToken: process.env.WA_WEBHOOK_TOKEN || ""
  },
  delayMs: Number(process.env.WA_SEND_DELAY_MS || 2000),
  localServer: {
    host: process.env.WA_SERVICE_HOST || "127.0.0.1",
    port: Number(process.env.WA_SERVICE_PORT || 3001)
  }
};

function appendLog(level, data) {
  const entry = Object.assign({ timestamp: new Date().toISOString(), level: level }, data);
  const line = JSON.stringify(entry);
  fs.appendFile(LOG_FILE, line + "\\n", function (err) {
    if (err) console.error("Log write error:", err.message);
  });
  console.log("[WA_LOG]", line);
}

function sleep(ms, cb) { setTimeout(cb, ms); }

function httpJsonRequest(options, payloadObj, callback) {
  const parsed = url.parse(options.href);
  const isHttps = parsed.protocol === "https:";
  const client = isHttps ? https : http;
  const bodyString = payloadObj ? JSON.stringify(payloadObj) : "";
  const headers = Object.assign({ "Content-Type": "application/json" }, options.headers || {});
  if (bodyString) headers["Content-Length"] = Buffer.byteLength(bodyString);

  const req = client.request(
    {
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: parsed.path,
      method: options.method || "POST",
      headers: headers
    },
    function (res) {
      let raw = "";
      res.on("data", function (chunk) { raw += chunk; });
      res.on("end", function () {
        let parsedJson = null;
        try { parsedJson = JSON.parse(raw); } catch (e) {}
        callback(null, { statusCode: res.statusCode, body: raw, json: parsedJson });
      });
    }
  );
  req.on("error", function (err) { callback(err, null); });
  if (bodyString) req.write(bodyString);
  req.end();
}

function openBrowserUrl(targetUrl, callback) {
  if (!/^https:\\/\\/web\\.whatsapp\\.com\\/send\\?/i.test(targetUrl)) {
    return callback(new Error("Invalid WhatsApp Web URL"));
  }
  if (process.platform === "win32") {
    childProcess.execFile("cmd.exe", ["/c", "start", "", targetUrl], function (err) { callback(err); });
  } else if (process.platform === "darwin") {
    childProcess.execFile("open", [targetUrl], function (err) { callback(err); });
  } else {
    childProcess.execFile("xdg-open", [targetUrl], function (err) { callback(err); });
  }
}

function sendSingleMessage(sender, recipient, message, modeOverride, callback) {
  const to = normalizePhone(recipient);
  const from = normalizePhone(sender || CONFIG.senderNumber);
  const activeMode = (modeOverride || CONFIG.mode).toLowerCase();

  if (!to) return callback(null, { sender: from, to: recipient, ok: false, error: "Invalid recipient number" });

  if (activeMode === "meta_cloud") {
    if (!CONFIG.meta.phoneNumberId || CONFIG.meta.phoneNumberId.indexOf("YOUR_META") === 0) {
      return callback(null, { sender: from, to: to, ok: false, error: "META_WA_PHONE_NUMBER_ID not configured in .env" });
    }
    if (!CONFIG.meta.accessToken || CONFIG.meta.accessToken.indexOf("YOUR_META") === 0) {
      return callback(null, { sender: from, to: to, ok: false, error: "META_WA_ACCESS_TOKEN not configured in .env" });
    }
    const endpoint = "https://graph.facebook.com/" + CONFIG.meta.apiVersion + "/" + CONFIG.meta.phoneNumberId + "/messages";
    const bodyObj = CONFIG.meta.messageType === "text"
      ? { messaging_product: "whatsapp", recipient_type: "individual", to: to, type: "text", text: { preview_url: false, body: message } }
      : { messaging_product: "whatsapp", to: to, type: "template", template: { name: CONFIG.meta.templateName, language: { code: CONFIG.meta.templateLang } } };

    httpJsonRequest({ href: endpoint, method: "POST", headers: { Authorization: "Bearer " + CONFIG.meta.accessToken } }, bodyObj, function (err, resp) {
      if (err) return callback(null, { sender: from, to: to, ok: false, error: err.message });
      const ok = resp.statusCode >= 200 && resp.statusCode < 300;
      const msgId = resp.json && resp.json.messages && resp.json.messages[0] && resp.json.messages[0].id ? resp.json.messages[0].id : null;
      const apiErr = resp.json && resp.json.error && resp.json.error.message ? resp.json.error.message : !ok ? resp.body : null;
      callback(null, { sender: from, to: to, ok: ok, statusCode: resp.statusCode, messageId: msgId, error: apiErr });
    });
    return;
  }

  if (activeMode === "webhook") {
    if (!CONFIG.webhook.endpointUrl || CONFIG.webhook.endpointUrl.indexOf("your-webhook-endpoint") !== -1) {
      return callback(null, { sender: from, to: to, ok: false, error: "WA_WEBHOOK_URL not configured in .env" });
    }
    const headers = {};
    if (CONFIG.webhook.bearerToken) headers["Authorization"] = "Bearer " + CONFIG.webhook.bearerToken;
    httpJsonRequest({ href: CONFIG.webhook.endpointUrl, method: "POST", headers: headers }, { sender: from, to: to, message: message }, function (err, resp) {
      if (err) return callback(null, { sender: from, to: to, ok: false, error: err.message });
      const ok = resp.statusCode >= 200 && resp.statusCode < 300;
      callback(null, { sender: from, to: to, ok: ok, statusCode: resp.statusCode, response: resp.body });
    });
    return;
  }

  if (activeMode === "web_browser") {
    const waUrl = "https://web.whatsapp.com/send?phone=" + to + "&text=" + encodeURIComponent(message);
    openBrowserUrl(waUrl, function (err) {
      if (err) return callback(null, { sender: from, to: to, ok: false, error: err.message });
      callback(null, { sender: from, to: to, ok: true, statusCode: 200, launchUrl: waUrl });
    });
    return;
  }

  callback(null, { sender: from, to: to, ok: false, error: "Unsupported WA_MODE: " + activeMode });
}

function sendToMultiple(options, doneCallback) {
  const sender = normalizePhone((options && options.sender) || CONFIG.senderNumber);
  const mode = (options && options.mode) || CONFIG.mode;
  const rawList = options && Array.isArray(options.recipients) && options.recipients.length > 0 ? options.recipients : CONFIG.recipients;
  const uniqueTargets = [];
  for (let i = 0; i < rawList.length; i++) {
    const n = normalizePhone(rawList[i]);
    if (n && uniqueTargets.indexOf(n) === -1) uniqueTargets.push(n);
  }
  const message = String((options && options.message) || "").trim();
  if (!message) return doneCallback({ ok: false, error: "Message is required", results: [] });
  if (uniqueTargets.length === 0) return doneCallback({ ok: false, error: "No recipients configured", results: [] });

  const results = [];
  let idx = 0;
  function nextStep() {
    if (idx >= uniqueTargets.length) {
      let allOk = true;
      for (let k = 0; k < results.length; k++) { if (!results[k].ok) allOk = false; }
      return doneCallback({ ok: allOk, mode: mode, sender: sender, total: results.length, results: results });
    }
    const currentTarget = uniqueTargets[idx++];
    sendSingleMessage(sender, currentTarget, message, mode, function (err, item) {
      const resultItem = item || { sender: sender, to: currentTarget, ok: false, error: err ? err.message : "Unknown error" };
      results.push(resultItem);
      appendLog(resultItem.ok ? "INFO" : "ERROR", {
        event: "alert_dispatch", mode: mode, sender: sender, to: currentTarget, ok: resultItem.ok,
        statusCode: resultItem.statusCode || null, messageId: resultItem.messageId || null, error: resultItem.error || null
      });
      if (idx < uniqueTargets.length) sleep(CONFIG.delayMs, nextStep); else nextStep();
    });
  }
  nextStep();
}

function sendJson(res, statusCode, obj) {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

function startHttpServer() {
  const server = http.createServer(function (req, res) {
    const parsed = url.parse(req.url, true);
    if (req.method === "GET" && (parsed.pathname === "/health" || parsed.pathname === "/status")) {
      return sendJson(res, 200, { ok: true, service: "WA_Alert_Service_NoCallMeBot", nodeVersion: process.version, mode: CONFIG.mode, sender: CONFIG.senderNumber, defaultRecipients: CONFIG.recipients, logFile: LOG_FILE });
    }
    if (req.method === "GET" && parsed.pathname === "/logs") {
      const limit = Math.min(Number(parsed.query.limit || 50), 200);
      if (!fs.existsSync(LOG_FILE)) return sendJson(res, 200, { ok: true, logs: [] });
      const lines = fs.readFileSync(LOG_FILE, "utf8").trim().split(/\\r?\\n/).filter(Boolean).slice(-limit).map(function (l) {
        try { return JSON.parse(l); } catch (e) { return { raw: l }; }
      });
      return sendJson(res, 200, { ok: true, count: lines.length, logs: lines.reverse() });
    }
    if (req.method === "POST" && parsed.pathname === "/send") {
      let body = "";
      req.on("data", function (chunk) { body += chunk; });
      req.on("end", function () {
        let data = {};
        try { data = JSON.parse(body || "{}"); } catch (e) { return sendJson(res, 400, { ok: false, error: "Invalid JSON payload" }); }
        const list = Array.isArray(data.recipients) ? data.recipients : data.to ? String(data.to).split(",") : CONFIG.recipients;
        sendToMultiple({ sender: data.sender || CONFIG.senderNumber, recipients: list, message: data.message, mode: data.mode || CONFIG.mode }, function (summary) {
          sendJson(res, summary.ok ? 200 : 500, summary);
        });
      });
      return;
    }
    sendJson(res, 404, { ok: false, error: "Not found" });
  });

  server.listen(CONFIG.localServer.port, CONFIG.localServer.host, function () {
    appendLog("INFO", { event: "service_started", url: "http://" + CONFIG.localServer.host + ":" + CONFIG.localServer.port, nodeVersion: process.version, mode: CONFIG.mode, sender: CONFIG.senderNumber, recipients: CONFIG.recipients });
  });
}

if (process.argv.indexOf("--test") !== -1) {
  const modeArgIdx = process.argv.indexOf("--mode");
  const testMode = modeArgIdx !== -1 && process.argv[modeArgIdx + 1] ? process.argv[modeArgIdx + 1] : CONFIG.mode;
  const testMsg = "Test Alert (" + testMode + ") from " + CONFIG.senderNumber + " to " + CONFIG.recipients.join(", ") + " at " + new Date().toISOString();
  appendLog("INFO", { event: "running_cli_test", mode: testMode, message: testMsg });
  sendToMultiple({ message: testMsg, mode: testMode }, function (summary) {
    appendLog("INFO", { event: "cli_test_result", summary: summary });
    process.exit(summary.ok ? 0 : 1);
  });
} else {
  startHttpServer();
}
`;

  const startBat = `@echo off\r\ntitle WA Alert Service (No CallMeBot) - Sender ${sender}\r\ncd /d "%~dp0"\r\necho ============================================================\r\necho   WA Alert Service ^(Without CallMeBot - Node v11 Ready^)\r\necho   Sender: ${sender}  ^|  Default Receivers: ${recipientsCsv}\r\necho ============================================================\r\nif not exist ".env" copy /Y ".env.example" ".env" >nul\r\nwhere node >nul 2>nul\r\nif errorlevel 1 (\r\n    echo [ERROR] Node.js not found in PATH.\r\n    pause\r\n    exit /b 1\r\n)\r\necho [INFO] Starting local HTTP service on http://127.0.0.1:3001 ...\r\nnode wa_service_no_callmebot.js\r\npause\r\n`;

  const sendTestBat = `@echo off\r\ntitle Test WhatsApp Alert (No CallMeBot) - ${sender}\r\ncd /d "%~dp0"\r\necho ============================================================\r\necho   Sending Test WhatsApp Alert ^(Configured WA_MODE in .env^)\r\necho   Sender: ${sender}  ^|  Receivers: ${recipientsCsv}\r\necho ============================================================\r\nif not exist ".env" copy /Y ".env.example" ".env" >nul\r\nnode wa_service_no_callmebot.js --test\r\necho.\r\npause\r\n`;

  const testBrowserBat = `@echo off\r\ntitle Test WhatsApp Web Browser Send - ${recipientsCsv}\r\ncd /d "%~dp0"\r\necho ============================================================\r\necho   Opening WhatsApp Web Send Link ^(Zero API Keys Needed^)\r\necho   Receivers: ${recipientsCsv}\r\necho ============================================================\r\nif not exist ".env" copy /Y ".env.example" ".env" >nul\r\nnode wa_service_no_callmebot.js --test --mode web_browser\r\necho.\r\npause\r\n`;

  const checkLogsBat = `@echo off\r\ntitle WA Alert Logs Viewer\r\ncd /d "%~dp0"\r\necho ============================================================\r\necho   Recent WhatsApp Alert Logs ^(wa_alert_logs.jsonl^)\r\necho ============================================================\r\nif exist "wa_alert_logs.jsonl" (\r\n    powershell -NoProfile -Command "Get-Content 'wa_alert_logs.jsonl' -Tail 30"\r\n) else (\r\n    echo [INFO] No logs generated yet.\r\n)\r\necho.\r\npause\r\n`;

  const readmeMd = `# WhatsApp Multi-Number Alert Package (Without CallMeBot)

Configured directly from FleetChallan (Node.js v11.15.0+ ready, zero npm dependencies).

- **Active Mode:** \`${mode}\`
- **Sender Number:** \`${sender}\`
- **Configured Receivers:** \`${recipientsCsv}\`

## Modes Supported
1. \`WA_MODE=meta_cloud\` — Official Meta WhatsApp Cloud API (free tier, no CallMeBot).
2. \`WA_MODE=webhook\` — Custom Webhook / n8n / Make / Google Apps Script.
3. \`WA_MODE=web_browser\` — Zero API key mode (opens WhatsApp Web directly in browser).

## Batch Files Included
- \`Start_WA_Alert_Service.bat\` — Starts local HTTP bridge on \`http://127.0.0.1:3001\` (connect to FleetChallan via \`LOCAL_WA_SERVICE_URL=http://127.0.0.1:3001/send\`).
- \`Send_Test_Alert.bat\` — Sends a test alert using \`WA_MODE\` in \`.env\`.
- \`Test_Browser_WhatsApp.bat\` — Opens WhatsApp Web 1-click send immediately (zero API keys).
- \`Check_WA_Logs.bat\` — Displays the last 30 entries from \`wa_alert_logs.jsonl\`.
`;

  return buildZipArchive([
    { name: 'WA-Alert-NoCallMeBot/.env.example', data: Buffer.from(envExample, 'utf8') },
    { name: 'WA-Alert-NoCallMeBot/wa_service_no_callmebot.js', data: Buffer.from(serviceJs, 'utf8') },
    { name: 'WA-Alert-NoCallMeBot/Start_WA_Alert_Service.bat', data: Buffer.from(startBat, 'utf8') },
    { name: 'WA-Alert-NoCallMeBot/Send_Test_Alert.bat', data: Buffer.from(sendTestBat, 'utf8') },
    { name: 'WA-Alert-NoCallMeBot/Test_Browser_WhatsApp.bat', data: Buffer.from(testBrowserBat, 'utf8') },
    { name: 'WA-Alert-NoCallMeBot/Check_WA_Logs.bat', data: Buffer.from(checkLogsBat, 'utf8') },
    { name: 'WA-Alert-NoCallMeBot/README.md', data: Buffer.from(readmeMd, 'utf8') },
  ]);
}
