import nodemailer from 'nodemailer';
import type {
  ActiveExpiryAlertItem,
  AlertConfig,
  AlertDeliveryResult,
  AlertProviderStatus,
  EmailRecipient,
  ExpiryReminderTracker,
  RtoDocumentKey,
  Vehicle,
  WhatsAppRecipient,
} from '../src/types/fleet.ts';

export const RTO_DOCUMENT_META: Record<
  RtoDocumentKey,
  { label: string; shortLabel: string }
> = {
  fitnessValidUpto: { label: 'Fitness Certificate', shortLabel: 'Fitness' },
  taxValidUpto: { label: 'Road Tax', shortLabel: 'Road Tax' },
  permitValidUpto: { label: 'National Permit', shortLabel: 'Permit' },
  insuranceValidUpto: { label: 'Vehicle Insurance', shortLabel: 'Insurance' },
  pucValidUpto: { label: 'PUC Certificate', shortLabel: 'PUC' },
};

export const ALL_RTO_DOC_KEYS: RtoDocumentKey[] = [
  'fitnessValidUpto',
  'taxValidUpto',
  'permitValidUpto',
  'insuranceValidUpto',
  'pucValidUpto',
];

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;

function isPlaceholderSecret(val: string | undefined): boolean {
  const s = (val || '').trim();
  if (!s) return true;
  return /^(MY_|YOUR_|REPLACE_|EXAMPLE_|PLACEHOLDER|TODO)/i.test(s);
}

function getCleanEnv(name: string): string {
  const raw = (process.env[name] || '').trim();
  if (isPlaceholderSecret(raw)) return '';
  return raw;
}

export const DEFAULT_WA_SENDER = '919399040713';
export const DEFAULT_WA_RECEIVER = '+918318032033';

export function resolveEnvWhatsAppMode(): 'meta_cloud' | 'webhook' | 'web_browser' {
  const raw = getCleanEnv('WA_MODE').toLowerCase();
  if (raw === 'webhook' || raw === 'web_browser' || raw === 'meta_cloud') return raw;
  if (getCleanEnv('WA_WEBHOOK_URL') || getCleanEnv('LOCAL_WA_SERVICE_URL')) return 'webhook';
  if (getMetaWhatsAppConfig().configured) return 'meta_cloud';
  return 'web_browser';
}

export function resolveWhatsAppSender(explicit?: string): string {
  const candidate = explicit || getCleanEnv('WA_SENDER_NUMBER') || DEFAULT_WA_SENDER;
  const digits = candidate.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return DEFAULT_WA_SENDER;
}

export function createDefaultAlertConfig(): AlertConfig {
  const defaultRecipientsRaw = getCleanEnv('WA_DEFAULT_RECIPIENTS') || DEFAULT_WA_RECEIVER;
  const seededWa: WhatsAppRecipient[] = [];
  const seen = new Set<string>();
  for (const part of defaultRecipientsRaw.split(',')) {
    const normalized = normalizeWhatsAppPhone(part);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    seededWa.push({
      id: seededWa.length === 0 ? 'wa-owner-primary' : `wa-default-${seededWa.length + 1}`,
      label: seededWa.length === 0 ? 'Primary Fleet WhatsApp' : `Fleet Alert #${seededWa.length + 1}`,
      phone: normalized,
      enabled: true,
    });
  }

  return {
    enabled: true,
    leadDays: 30,
    repeatEveryDays: 7,
    whatsappEnabled: true,
    whatsappMode: resolveEnvWhatsAppMode(),
    whatsappSender: resolveWhatsAppSender(),
    emailEnabled: true,
    whatsappNumbers: seededWa,
    emails: [],
    documentTypes: [...ALL_RTO_DOC_KEYS],
    lastEvaluatedAt: null,
  };
}

export function sanitizeAlertLabel(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\r\n\t\x00-\x1F\x7F]+/g, ' ').trim().slice(0, 60);
  return cleaned || fallback;
}

export function normalizeWhatsAppPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Strip spaces, hyphens, parentheses, dots
  const stripped = trimmed.replace(/[\s\-().]/g, '');
  let digits = stripped.startsWith('+')
    ? stripped.slice(1)
    : stripped.startsWith('00')
      ? stripped.slice(2)
      : stripped;

  if (!/^\d+$/.test(digits)) return null;

  // Handle common Indian local formats: 10-digit mobile or 0 + 10-digit mobile
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    digits = `91${digits}`;
  }

  // E.164 bounds: 8 to 15 digits, cannot start with 0
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) {
    return null;
  }
  return `+${digits}`;
}

export function normalizeEmailAddress(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\r\n]/g, '').trim().toLowerCase();
  if (!cleaned || cleaned.length > 254) return null;
  if (!EMAIL_RE.test(cleaned)) return null;
  return cleaned;
}

export function daysUntilIsoDate(isoDate: string, now: Date = new Date()): number | null {
  if (!ISO_DATE_RE.test(isoDate)) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  const targetUtc = Date.UTC(y, m - 1, d);
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (!Number.isFinite(targetUtc)) return null;
  return Math.round((targetUtc - todayUtc) / MS_PER_DAY);
}

export function makeExpiryAlertKey(vehicleRegNo: string, docKey: RtoDocumentKey): string {
  return `${vehicleRegNo.trim().toUpperCase()}::${docKey}`;
}

export function evaluateExpiryAlerts(
  vehicles: Vehicle[],
  config: AlertConfig,
  trackers: Record<string, ExpiryReminderTracker>,
  now: Date = new Date(),
): ActiveExpiryAlertItem[] {
  const leadDays = Math.max(1, Math.min(180, Math.round(config.leadDays || 30)));
  const repeatDays = Math.max(1, Math.min(60, Math.round(config.repeatEveryDays || 7)));
  const repeatMs = repeatDays * MS_PER_DAY;
  const enabledDocs = new Set<RtoDocumentKey>(
    Array.isArray(config.documentTypes) && config.documentTypes.length > 0
      ? config.documentTypes
      : ALL_RTO_DOC_KEYS,
  );

  const items: ActiveExpiryAlertItem[] = [];

  for (const vehicle of vehicles) {
    for (const docKey of ALL_RTO_DOC_KEYS) {
      if (!enabledDocs.has(docKey)) continue;
      const validUpto = vehicle.rto?.[docKey] || '';
      const daysRemaining = daysUntilIsoDate(validUpto, now);
      if (daysRemaining === null || daysRemaining > leadDays) continue;

      const key = makeExpiryAlertKey(vehicle.regNo, docKey);
      const tracker = trackers[key];
      const trackerMatchesCycle = Boolean(
        tracker && tracker.trackedExpiryDate === validUpto && tracker.lastRemindedAt,
      );

      let reminderDueNow = true;
      let reminderCount = 0;
      let lastRemindedAt: string | null = null;
      let nextReminderAt: string | null = null;

      if (trackerMatchesCycle && tracker && tracker.lastRemindedAt) {
        reminderCount = tracker.reminderCount || 1;
        lastRemindedAt = tracker.lastRemindedAt;
        const lastMs = Date.parse(tracker.lastRemindedAt);
        if (Number.isFinite(lastMs)) {
          const nextMs = lastMs + repeatMs;
          nextReminderAt = new Date(nextMs).toISOString();
          reminderDueNow = now.getTime() >= nextMs;
        }
      }

      const severity: ActiveExpiryAlertItem['severity'] =
        daysRemaining < 0
          ? 'expired'
          : daysRemaining <= 7
            ? 'critical'
            : 'upcoming';

      items.push({
        key,
        vehicleRegNo: vehicle.regNo,
        rtoName: vehicle.rtoName,
        docKey,
        docLabel: RTO_DOCUMENT_META[docKey].label,
        validUpto,
        daysRemaining,
        severity,
        reminderDueNow,
        reminderNumber: reminderCount + 1,
        reminderCount,
        lastRemindedAt,
        nextReminderAt,
      });
    }
  }

  // Sort most urgent first (most overdue -> soonest expiry -> vehicle reg)
  items.sort((a, b) => {
    if (a.daysRemaining !== b.daysRemaining) return a.daysRemaining - b.daysRemaining;
    if (a.vehicleRegNo !== b.vehicleRegNo) return a.vehicleRegNo.localeCompare(b.vehicleRegNo);
    return a.docLabel.localeCompare(b.docLabel);
  });

  return items;
}

export function pruneRenewedTrackers(
  vehicles: Vehicle[],
  config: AlertConfig,
  trackers: Record<string, ExpiryReminderTracker>,
  now: Date = new Date(),
): Record<string, ExpiryReminderTracker> {
  const leadDays = Math.max(1, Math.min(180, Math.round(config.leadDays || 30)));
  const vehicleMap = new Map<string, Vehicle>(
    vehicles.map((v) => [v.regNo.trim().toUpperCase(), v]),
  );
  const next: Record<string, ExpiryReminderTracker> = {};

  for (const [key, tracker] of Object.entries(trackers)) {
    const vehicle = vehicleMap.get(tracker.vehicleRegNo.trim().toUpperCase());
    if (!vehicle) continue;
    const currentDate = vehicle.rto?.[tracker.docKey];
    if (!currentDate) continue;
    // If expiry date changed (renewed), clear the old cycle tracker immediately
    if (currentDate !== tracker.trackedExpiryDate) continue;
    const diff = daysUntilIsoDate(currentDate, now);
    // If document is now valid beyond the alert window, clear tracker
    if (diff === null || diff > leadDays) continue;
    next[key] = tracker;
  }

  return next;
}

export function getSmtpConfigDetails(): {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  missingVars: string[];
  configured: boolean;
} {
  const user = getCleanEnv('SMTP_USER');
  const rawHost = getCleanEnv('SMTP_HOST');
  const host =
    rawHost || (/@(gmail|googlemail)\.com$/i.test(user) ? 'smtp.gmail.com' : '');
  const port = Number(getCleanEnv('SMTP_PORT')) || 587;
  const rawPass = getCleanEnv('SMTP_PASS');
  // Gmail App Passwords are often pasted as 4x4 space-separated groups; normalize if Gmail host
  const pass =
    /gmail\.com$/i.test(host) && /^[a-z0-9]{4}(?:\s+[a-z0-9]{4}){3}$/i.test(rawPass)
      ? rawPass.replace(/\s+/g, '')
      : rawPass;
  const from = getCleanEnv('SMTP_FROM') || user;

  const missingVars: string[] = [];
  if (!host) missingVars.push('SMTP_HOST');
  if (!user) missingVars.push('SMTP_USER');
  if (!pass) missingVars.push('SMTP_PASS');

  return {
    host,
    port,
    user,
    pass,
    from,
    missingVars,
    configured: missingVars.length === 0,
  };
}

function getMetaWhatsAppConfig() {
  const token = getCleanEnv('META_WA_ACCESS_TOKEN') || getCleanEnv('WHATSAPP_CLOUD_TOKEN');
  const phoneNumberId =
    getCleanEnv('META_WA_PHONE_NUMBER_ID') || getCleanEnv('WHATSAPP_PHONE_NUMBER_ID');
  const apiVersion = getCleanEnv('META_WA_API_VERSION') || 'v21.0';
  const rawMsgType = getCleanEnv('META_WA_MESSAGE_TYPE').toLowerCase();
  const messageType: 'text' | 'template' = rawMsgType === 'template' ? 'template' : 'text';
  const templateName = getCleanEnv('META_WA_TEMPLATE_NAME') || 'hello_world';
  const templateLang = getCleanEnv('META_WA_TEMPLATE_LANG') || 'en_US';
  return {
    configured: Boolean(token && phoneNumberId),
    token,
    phoneNumberId,
    apiVersion,
    messageType,
    templateName,
    templateLang,
  };
}

function isSafeWebhookHttpsUrl(rawUrl: string): boolean {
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
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.includes('your-webhook-endpoint')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isAllowedLocalWaServiceUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost';
  } catch {
    return false;
  }
}

function getWebhookWhatsAppConfig() {
  const webhookUrl = getCleanEnv('WA_WEBHOOK_URL');
  const webhookValid = Boolean(webhookUrl && isSafeWebhookHttpsUrl(webhookUrl));
  const localUrl = getCleanEnv('LOCAL_WA_SERVICE_URL');
  const localValid = Boolean(localUrl && isAllowedLocalWaServiceUrl(localUrl));
  return {
    webhookConfigured: webhookValid,
    webhookUrl: webhookValid ? webhookUrl : '',
    webhookToken: getCleanEnv('WA_WEBHOOK_TOKEN'),
    localServiceConfigured: localValid,
    localServiceUrl: localValid ? localUrl : '',
  };
}

export function getAlertProviderStatus(config?: AlertConfig): AlertProviderStatus {
  const meta = getMetaWhatsAppConfig();
  const webhook = getWebhookWhatsAppConfig();
  const hasTwilioWhatsApp = Boolean(
    getCleanEnv('TWILIO_ACCOUNT_SID') &&
      getCleanEnv('TWILIO_AUTH_TOKEN') &&
      getCleanEnv('TWILIO_WHATSAPP_FROM'),
  );
  const hasSmtp = getSmtpConfigDetails().configured;
  const hasResend = Boolean(getCleanEnv('RESEND_API_KEY') && getCleanEnv('ALERT_EMAIL_FROM'));

  const selectedMode = config?.whatsappMode || resolveEnvWhatsAppMode();
  const sender = resolveWhatsAppSender(config?.whatsappSender);

  let whatsappProvider: AlertProviderStatus['whatsappProvider'] = 'web_browser';
  let whatsappConfigured = false;

  if (selectedMode === 'meta_cloud') {
    if (meta.configured) {
      whatsappProvider = 'meta_cloud';
      whatsappConfigured = true;
    } else if (hasTwilioWhatsApp) {
      whatsappProvider = 'twilio';
      whatsappConfigured = true;
    } else {
      whatsappProvider = 'manual_link';
    }
  } else if (selectedMode === 'webhook') {
    if (webhook.webhookConfigured) {
      whatsappProvider = 'webhook';
      whatsappConfigured = true;
    } else if (webhook.localServiceConfigured) {
      whatsappProvider = 'local_service';
      whatsappConfigured = true;
    } else {
      whatsappProvider = 'manual_link';
    }
  } else {
    whatsappProvider = 'web_browser';
    whatsappConfigured = false;
  }

  return {
    whatsappConfigured,
    whatsappProvider,
    whatsappMode: selectedMode,
    whatsappSender: sender,
    metaConfigured: meta.configured,
    webhookConfigured: webhook.webhookConfigured,
    localServiceConfigured: webhook.localServiceConfigured,
    emailConfigured: hasSmtp || hasResend,
    emailProvider: hasSmtp ? 'smtp' : hasResend ? 'resend' : 'manual_link',
  };
}

function formatExpiryDateLabel(isoDate: string): string {
  if (!ISO_DATE_RE.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildWhatsAppDigestMessage(
  items: ActiveExpiryAlertItem[],
  config: AlertConfig,
  isTest = false,
): string {
  if (isTest) {
    return [
      '*FleetChallan — Test Expiry Alert*',
      `Automated alerts are configured for ${config.leadDays} days prior to document expiry with reminders every ${config.repeatEveryDays} days until renewed and updated.`,
      `Tracked docs: ${config.documentTypes.map((k) => RTO_DOCUMENT_META[k].shortLabel).join(', ')}.`,
    ].join('\n');
  }

  const expired = items.filter((i) => i.daysRemaining < 0);
  const upcoming = items.filter((i) => i.daysRemaining >= 0);

  const lines: string[] = [
    `*FleetChallan RTO Expiry Alert (${items.length} document${items.length === 1 ? '' : 's'})*`,
    `Policy: ${config.leadDays}-day advance alert · Repeat every ${config.repeatEveryDays} days until renewed`,
    '',
  ];

  const MAX_LINES = 25;
  let shown = 0;

  if (expired.length > 0) {
    lines.push(`*EXPIRED / OVERDUE (${expired.length}):*`);
    for (const item of expired) {
      if (shown >= MAX_LINES) break;
      lines.push(
        `• ${item.vehicleRegNo} — ${item.docLabel}: expired ${Math.abs(item.daysRemaining)}d ago (${formatExpiryDateLabel(item.validUpto)}) [Reminder #${item.reminderNumber}]`,
      );
      shown += 1;
    }
    lines.push('');
  }

  if (upcoming.length > 0 && shown < MAX_LINES) {
    lines.push(`*EXPIRING WITHIN ${config.leadDays} DAYS (${upcoming.length}):*`);
    for (const item of upcoming) {
      if (shown >= MAX_LINES) break;
      const dueText = item.daysRemaining === 0 ? 'expires TODAY' : `in ${item.daysRemaining}d`;
      lines.push(
        `• ${item.vehicleRegNo} — ${item.docLabel}: ${dueText} (${formatExpiryDateLabel(item.validUpto)}) [Reminder #${item.reminderNumber}]`,
      );
      shown += 1;
    }
    lines.push('');
  }

  if (items.length > shown) {
    lines.push(`...and ${items.length - shown} more expiring documents in FleetChallan.`);
    lines.push('');
  }

  lines.push('Update the renewed validity date in FleetChallan -> RTO Compliance to stop further 7-day reminders.');
  return lines.join('\n').trim();
}

export function buildEmailDigest(
  items: ActiveExpiryAlertItem[],
  config: AlertConfig,
  isTest = false,
): { subject: string; text: string; html: string } {
  if (isTest) {
    const subject = 'FleetChallan Test Alert — RTO Document Expiry Notifications Active';
    const text = buildWhatsAppDigestMessage(items, config, true).replace(/\*/g, '');
    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 640px;">
        <h2 style="margin: 0 0 8px; color: #1e3a8a;">FleetChallan — Test Expiry Notification</h2>
        <p style="font-size: 14px; line-height: 1.5; color: #334155;">
          Your fleet document expiry notification channel is verified. Alerts trigger <strong>${config.leadDays} days</strong> before expiry and repeat every <strong>${config.repeatEveryDays} days</strong> until the renewed date is updated in FleetChallan.
        </p>
      </div>
    `.trim();
    return { subject, text, html };
  }

  const expiredCount = items.filter((i) => i.daysRemaining < 0).length;
  const dueSoonCount = items.length - expiredCount;
  const subject = `[FleetChallan] RTO Expiry Alert: ${
    expiredCount > 0 ? `${expiredCount} Expired` : ''
  }${expiredCount > 0 && dueSoonCount > 0 ? ', ' : ''}${
    dueSoonCount > 0 ? `${dueSoonCount} Due Within ${config.leadDays}d` : ''
  }`;

  const text = buildWhatsAppDigestMessage(items, config, false).replace(/\*/g, '');

  const rowsHtml = items
    .map((item) => {
      const statusText =
        item.daysRemaining < 0
          ? `Expired ${Math.abs(item.daysRemaining)}d ago`
          : item.daysRemaining === 0
            ? 'Expires Today'
            : `Due in ${item.daysRemaining}d`;
      const color =
        item.daysRemaining < 0 ? '#b91c1c' : item.daysRemaining <= 7 ? '#b45309' : '#1e3a8a';
      return `
        <tr>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e2e8f0; font-family: monospace; font-weight: 600;">${escapeHtml(item.vehicleRegNo)}</td>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e2e8f0;">${escapeHtml(item.docLabel)}</td>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e2e8f0; font-family: monospace;">${escapeHtml(formatExpiryDateLabel(item.validUpto))}</td>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e2e8f0; color: ${color}; font-weight: 600;">${escapeHtml(statusText)}</td>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e2e8f0; font-family: monospace;">#${item.reminderNumber}</td>
        </tr>
      `;
    })
    .join('');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 760px;">
      <h2 style="margin: 0 0 6px; color: #1e3a8a;">FleetChallan — RTO Document Expiry Reminder</h2>
      <p style="margin: 0 0 16px; font-size: 13px; color: #475569;">
        Alert window: <strong>${config.leadDays} days prior</strong> · Reminder cadence: <strong>every ${config.repeatEveryDays} days</strong> until renewed &amp; updated.
      </p>
      <table style="width: 100%; border-collapse: collapse; font-size: 13px; border: 1px solid #cbd5e1;">
        <thead>
          <tr style="background: #f8fafc; text-align: left; color: #475569;">
            <th style="padding: 8px 10px; border-bottom: 1px solid #cbd5e1;">Vehicle</th>
            <th style="padding: 8px 10px; border-bottom: 1px solid #cbd5e1;">Document</th>
            <th style="padding: 8px 10px; border-bottom: 1px solid #cbd5e1;">Valid Upto</th>
            <th style="padding: 8px 10px; border-bottom: 1px solid #cbd5e1;">Status</th>
            <th style="padding: 8px 10px; border-bottom: 1px solid #cbd5e1;">Reminder</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <p style="margin: 16px 0 0; font-size: 12px; color: #64748b;">
        Once renewed on Vahan / RTO, update the new validity date in FleetChallan to stop subsequent ${config.repeatEveryDays}-day reminders for that document.
      </p>
    </div>
  `.trim();

  return { subject, text, html };
}

async function sendViaMetaWhatsApp(
  phoneE164: string,
  messageBody: string,
  isTest = false,
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const meta = getMetaWhatsAppConfig();
  if (!meta.configured) {
    return {
      ok: false,
      error: 'META_WA_PHONE_NUMBER_ID / META_WA_ACCESS_TOKEN not configured in Settings -> Secrets.',
    };
  }
  const recipientDigits = phoneE164.replace(/^\+/, '');
  const endpoint = `https://graph.facebook.com/${encodeURIComponent(meta.apiVersion)}/${encodeURIComponent(meta.phoneNumberId)}/messages`;

  const payload =
    meta.messageType === 'template' && isTest
      ? {
          messaging_product: 'whatsapp',
          to: recipientDigits,
          type: 'template',
          template: {
            name: meta.templateName,
            language: { code: meta.templateLang },
          },
        }
      : meta.messageType === 'template'
        ? {
            messaging_product: 'whatsapp',
            to: recipientDigits,
            type: 'template',
            template: {
              name: meta.templateName,
              language: { code: meta.templateLang },
            },
          }
        : {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: recipientDigits,
            type: 'text',
            text: {
              preview_url: false,
              body: messageBody.slice(0, 4000),
            },
          };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${meta.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });

  let parsedJson: { messages?: Array<{ id?: string }>; error?: { message?: string } } | null = null;
  try {
    parsedJson = (await response.json()) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };
  } catch {
    parsedJson = null;
  }

  if (!response.ok) {
    const errDetail = parsedJson?.error?.message?.slice(0, 180) || `HTTP ${response.status}`;
    return { ok: false, error: errDetail };
  }
  return { ok: true, messageId: parsedJson?.messages?.[0]?.id };
}

async function sendViaWebhookWhatsApp(
  senderDigits: string,
  phoneE164: string,
  messageBody: string,
  useLocalService = false,
): Promise<{ ok: boolean; response?: string; error?: string }> {
  const wh = getWebhookWhatsAppConfig();
  const targetUrl = useLocalService ? wh.localServiceUrl : wh.webhookUrl;
  if (!targetUrl) {
    return {
      ok: false,
      error: useLocalService
        ? 'LOCAL_WA_SERVICE_URL is not configured.'
        : 'WA_WEBHOOK_URL is not configured in Settings -> Secrets.',
    };
  }
  const toDigits = phoneE164.replace(/^\+/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!useLocalService && wh.webhookToken) {
    headers.Authorization = `Bearer ${wh.webhookToken}`;
  }
  try {
    const body = useLocalService
      ? { sender: senderDigits, recipients: [toDigits], message: messageBody.slice(0, 4000) }
      : { sender: senderDigits, to: toDigits, message: messageBody.slice(0, 4000) };

    const res = await fetch(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      return { ok: false, error: text.slice(0, 180) || `HTTP ${res.status}` };
    }
    return { ok: true, response: `HTTP ${res.status}` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 180) : 'Webhook request failed',
    };
  }
}

async function sendViaTwilioWhatsApp(
  phoneE164: string,
  messageBody: string,
): Promise<{ ok: boolean; error?: string }> {
  const sid = getCleanEnv('TWILIO_ACCOUNT_SID');
  const authToken = getCleanEnv('TWILIO_AUTH_TOKEN');
  const fromRaw = getCleanEnv('TWILIO_WHATSAPP_FROM');
  const from = fromRaw.startsWith('whatsapp:') ? fromRaw : `whatsapp:${fromRaw}`;
  const to = `whatsapp:${phoneE164}`;
  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`;

  const params = new URLSearchParams({
    From: from,
    To: to,
    Body: messageBody.slice(0, 1550),
  });

  const authHeader = `Basic ${Buffer.from(`${sid}:${authToken}`).toString('base64')}`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    let errDetail = `HTTP ${response.status}`;
    try {
      const json = (await response.json()) as { message?: string };
      if (json.message) errDetail = json.message.slice(0, 180);
    } catch {
      // keep HTTP status fallback
    }
    return { ok: false, error: errDetail };
  }
  return { ok: true };
}

async function sendViaSmtpEmail(
  toEmail: string,
  subject: string,
  text: string,
  html: string,
): Promise<{ ok: boolean; messageId?: string; response?: string; error?: string }> {
  const cfg = getSmtpConfigDetails();
  if (!cfg.configured) {
    return {
      ok: false,
      error: `SMTP not configured on server: missing ${cfg.missingVars.join(', ')}. Set these in Settings -> Secrets (or .env) and restart.`,
    };
  }

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 12_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });

  try {
    const info = await transporter.sendMail({
      from: cfg.from,
      to: toEmail,
      subject,
      text,
      html,
    });
    const accepted = Array.isArray(info.accepted) ? info.accepted.map(String) : [];
    const rejected = Array.isArray(info.rejected) ? info.rejected.map(String) : [];
    if (rejected.length > 0 && accepted.length === 0) {
      return {
        ok: false,
        messageId: info.messageId || undefined,
        response: info.response || undefined,
        error: `SMTP rejected recipient (${rejected.join(', ')})${info.response ? `: ${info.response}` : ''}`,
      };
    }
    return {
      ok: true,
      messageId: info.messageId || undefined,
      response: info.response || `Accepted by ${cfg.host}:${cfg.port}`,
    };
  } catch (err) {
    const smtpErr = err as Error & {
      code?: string;
      responseCode?: number;
      command?: string;
      response?: string;
    };
    const parts: string[] = [];
    if (smtpErr?.code) parts.push(smtpErr.code);
    if (smtpErr?.responseCode) parts.push(`SMTP ${smtpErr.responseCode}`);
    if (smtpErr?.command) parts.push(`cmd=${smtpErr.command}`);
    const prefix = parts.length > 0 ? `[${parts.join(' ')}] ` : '';
    const detail = smtpErr?.response || smtpErr?.message || 'SMTP delivery failed';
    return {
      ok: false,
      error: `${prefix}${detail}`.slice(0, 320),
    };
  }
}

async function sendViaResendEmail(
  toEmail: string,
  subject: string,
  text: string,
  html: string,
): Promise<{ ok: boolean; messageId?: string; response?: string; error?: string }> {
  const apiKey = getCleanEnv('RESEND_API_KEY');
  const from = getCleanEnv('ALERT_EMAIL_FROM');

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [toEmail],
        subject,
        text,
        html,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      let errDetail = `HTTP ${response.status}`;
      try {
        const json = (await response.json()) as { message?: string };
        if (json.message) errDetail = `HTTP ${response.status}: ${json.message}`.slice(0, 260);
      } catch {
        // keep HTTP status fallback
      }
      return { ok: false, error: errDetail };
    }
    let messageId: string | undefined;
    try {
      const json = (await response.json()) as { id?: string };
      if (json.id) messageId = json.id;
    } catch {
      // ignore parse issue on success
    }
    return { ok: true, messageId, response: `Resend HTTP ${response.status}${messageId ? ` (${messageId})` : ''}` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 260) : 'Resend delivery failed',
    };
  }
}

export async function dispatchToRecipients(options: {
  items: ActiveExpiryAlertItem[];
  config: AlertConfig;
  whatsappRecipients: WhatsAppRecipient[];
  emailRecipients: EmailRecipient[];
  isTest?: boolean;
}): Promise<{
  deliveries: AlertDeliveryResult[];
  whatsappMessage: string;
  emailSubject: string;
  emailText: string;
  sentCount: number;
  failedCount: number;
  manualReadyCount: number;
}> {
  const { items, config, whatsappRecipients, emailRecipients, isTest = false } = options;
  const providers = getAlertProviderStatus(config);
  const whatsappMessage = buildWhatsAppDigestMessage(items, config, isTest);
  const emailPayload = buildEmailDigest(items, config, isTest);
  const senderDigits = resolveWhatsAppSender(config.whatsappSender);
  const sendDelayMs = Math.min(5000, Math.max(0, Number(getCleanEnv('WA_SEND_DELAY_MS')) || 0));

  const tasks: Array<Promise<AlertDeliveryResult>> = [];

  // Dispatch WhatsApp sequentially when a delay is configured, or immediately for web_browser
  const waTask = (async (): Promise<AlertDeliveryResult[]> => {
    const out: AlertDeliveryResult[] = [];
    for (let i = 0; i < whatsappRecipients.length; i += 1) {
      const recipient = whatsappRecipients[i];
      const digits = recipient.phone.replace(/[^\d]/g, '');
      const webUrl = `https://web.whatsapp.com/send?phone=${digits}&text=${encodeURIComponent(whatsappMessage.slice(0, 1800))}`;

      if (!providers.whatsappConfigured || providers.whatsappProvider === 'web_browser' || providers.whatsappProvider === 'manual_link') {
        out.push({
          channel: 'whatsapp',
          recipientId: recipient.id,
          recipientLabel: recipient.label,
          destination: recipient.phone,
          status: 'manual_ready',
          provider: providers.whatsappMode === 'web_browser' ? 'web_browser' : 'manual_link',
          launchUrl: webUrl,
          response:
            providers.whatsappMode === 'web_browser'
              ? 'WhatsApp Web 1-click link ready (zero API keys needed)'
              : `Mode "${providers.whatsappMode}" needs server secret — WhatsApp Web link ready`,
        });
        continue;
      }

      const result =
        providers.whatsappProvider === 'meta_cloud'
          ? await sendViaMetaWhatsApp(recipient.phone, whatsappMessage, isTest)
          : providers.whatsappProvider === 'webhook'
            ? await sendViaWebhookWhatsApp(senderDigits, recipient.phone, whatsappMessage, false)
            : providers.whatsappProvider === 'local_service'
              ? await sendViaWebhookWhatsApp(senderDigits, recipient.phone, whatsappMessage, true)
              : await sendViaTwilioWhatsApp(recipient.phone, whatsappMessage);

      out.push({
        channel: 'whatsapp',
        recipientId: recipient.id,
        recipientLabel: recipient.label,
        destination: recipient.phone,
        status: result.ok ? 'sent' : 'failed',
        provider: providers.whatsappProvider,
        messageId:
          'messageId' in result && typeof result.messageId === 'string'
            ? result.messageId
            : undefined,
        launchUrl: result.ok ? undefined : webUrl,
        response: result.ok
          ? `Delivered via ${providers.whatsappProvider} (sender ${senderDigits})`
          : undefined,
        error: result.error,
      });

      if (sendDelayMs > 0 && i < whatsappRecipients.length - 1) {
        await new Promise((r) => setTimeout(r, sendDelayMs));
      }
    }
    return out;
  })();

  for (const recipient of emailRecipients) {
    tasks.push(
      (async (): Promise<AlertDeliveryResult> => {
        const useResend = providers.emailProvider === 'resend';
        const result = useResend
          ? await sendViaResendEmail(
              recipient.email,
              emailPayload.subject,
              emailPayload.text,
              emailPayload.html,
            )
          : await sendViaSmtpEmail(
              recipient.email,
              emailPayload.subject,
              emailPayload.text,
              emailPayload.html,
            );

        return {
          channel: 'email',
          recipientId: recipient.id,
          recipientLabel: recipient.label,
          destination: recipient.email,
          status: result.ok ? 'sent' : 'failed',
          provider: useResend ? 'resend' : 'smtp',
          messageId: result.messageId,
          response: result.response,
          error: result.error,
        };
      })(),
    );
  }

  const [waDeliveries, emailDeliveries] = await Promise.all([waTask, Promise.all(tasks)]);
  const deliveries = [...waDeliveries, ...emailDeliveries];
  let sentCount = 0;
  let failedCount = 0;
  let manualReadyCount = 0;
  for (const d of deliveries) {
    if (d.status === 'sent') sentCount += 1;
    else if (d.status === 'failed') failedCount += 1;
    else manualReadyCount += 1;
  }

  return {
    deliveries,
    whatsappMessage,
    emailSubject: emailPayload.subject,
    emailText: emailPayload.text,
    sentCount,
    failedCount,
    manualReadyCount,
  };
}
