import { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Send,
  Trash2,
} from 'lucide-react';
import type {
  ActiveExpiryAlertItem,
  AlertConfig,
  AlertDispatchLog,
  AlertProviderStatus,
  EmailRecipient,
  RtoDocumentKey,
  Vehicle,
  WhatsAppAlertMode,
  WhatsAppRecipient,
} from '../types/fleet.ts';
import { copyToClipboard, formatDateTime, formatShortDate } from '../utils/format.ts';

interface ExpiryAlertsViewProps {
  vehicles: Vehicle[];
  config: AlertConfig;
  activeItems: ActiveExpiryAlertItem[];
  logs: AlertDispatchLog[];
  providers: AlertProviderStatus;
  onSaveConfig: (next: Partial<AlertConfig>) => Promise<void>;
  onDispatchAlerts: (options: {
    forceResend?: boolean;
    itemKeys?: string[];
    markManualSent?: boolean;
  }) => Promise<{
    sentCount: number;
    failedCount: number;
    manualReadyCount: number;
    dueItemsCount: number;
    summary?: string;
    deliveries?: Array<{
      channel: 'whatsapp' | 'email';
      destination: string;
      status: 'sent' | 'manual_ready' | 'failed';
      provider: string;
      messageId?: string;
      response?: string;
      error?: string;
    }>;
    whatsappMessage: string;
    emailSubject: string;
    emailText: string;
  } | null>;
  onSendTest: () => Promise<{
    sentCount: number;
    failedCount: number;
    manualReadyCount: number;
    summary?: string;
    deliveries?: Array<{
      channel: 'whatsapp' | 'email';
      destination: string;
      status: 'sent' | 'manual_ready' | 'failed';
      provider: string;
      messageId?: string;
      response?: string;
      error?: string;
    }>;
    whatsappMessage: string;
    emailSubject: string;
    emailText: string;
  } | null>;
  onMarkRenewed: (payload: {
    regNo: string;
    docKey: RtoDocumentKey;
    newValidUpto: string;
  }) => Promise<void>;
  onSelectVehicle: (vehicle: Vehicle) => void;
}

const DOC_OPTIONS: Array<{ key: RtoDocumentKey; label: string }> = [
  { key: 'fitnessValidUpto', label: 'Fitness Certificate' },
  { key: 'taxValidUpto', label: 'Road Tax' },
  { key: 'permitValidUpto', label: 'National Permit' },
  { key: 'insuranceValidUpto', label: 'Vehicle Insurance' },
  { key: 'pucValidUpto', label: 'PUC Certificate' },
];

type QueueFilter = 'all' | 'due_now' | 'expired' | 'upcoming';

function buildClientDigestText(items: ActiveExpiryAlertItem[], config: AlertConfig): string {
  if (items.length === 0) {
    return `FleetChallan: No RTO documents expiring within ${config.leadDays} days.`;
  }
  const lines: string[] = [
    `*FleetChallan RTO Expiry Alert (${items.length} document${items.length === 1 ? '' : 's'})*`,
    `Policy: ${config.leadDays} days prior · Repeat every ${config.repeatEveryDays} days until renewed`,
    '',
  ];
  for (const item of items.slice(0, 20)) {
    const status =
      item.daysRemaining < 0
        ? `EXPIRED ${Math.abs(item.daysRemaining)}d ago`
        : item.daysRemaining === 0
          ? 'Expires TODAY'
          : `Due in ${item.daysRemaining}d`;
    lines.push(
      `• ${item.vehicleRegNo} — ${item.docLabel}: ${status} (${formatShortDate(item.validUpto)}) [Reminder #${item.reminderNumber}]`,
    );
  }
  if (items.length > 20) {
    lines.push(`...and ${items.length - 20} more expiring documents in FleetChallan.`);
  }
  lines.push('');
  lines.push('Update the renewed date in FleetChallan to stop further 7-day reminders.');
  return lines.join('\n');
}

function buildWhatsAppUrl(phoneE164: string, text: string): string {
  const digits = phoneE164.replace(/[^\d]/g, '');
  return `https://web.whatsapp.com/send?phone=${digits}&text=${encodeURIComponent(text.slice(0, 1800))}`;
}

function buildMailtoUrl(emails: string[], subject: string, body: string): string {
  const to = emails.map((e) => encodeURIComponent(e)).join(',');
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.slice(0, 1800))}`;
}

function defaultRenewedDateOneYearAhead(): string {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

export function ExpiryAlertsView({
  vehicles,
  config,
  activeItems,
  logs,
  providers,
  onSaveConfig,
  onDispatchAlerts,
  onSendTest,
  onMarkRenewed,
  onSelectVehicle,
}: ExpiryAlertsViewProps) {
  const [enabled, setEnabled] = useState(config.enabled);
  const [leadDays, setLeadDays] = useState(config.leadDays);
  const [repeatEveryDays, setRepeatEveryDays] = useState(config.repeatEveryDays);
  const [whatsappEnabled, setWhatsappEnabled] = useState(config.whatsappEnabled);
  const [whatsappMode, setWhatsappMode] = useState<WhatsAppAlertMode>(
    config.whatsappMode || 'web_browser',
  );
  const [whatsappSender, setWhatsappSender] = useState(config.whatsappSender || '919399040713');
  const [emailEnabled, setEmailEnabled] = useState(config.emailEnabled);
  const [documentTypes, setDocumentTypes] = useState<RtoDocumentKey[]>(config.documentTypes);

  const [newWaLabel, setNewWaLabel] = useState('');
  const [newWaPhone, setNewWaPhone] = useState('');
  const [newEmailLabel, setNewEmailLabel] = useState('');
  const [newEmailAddr, setNewEmailAddr] = useState('');
  const [recipientError, setRecipientError] = useState<string | null>(null);

  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [savingConfig, setSavingConfig] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [testing, setTesting] = useState(false);
  const [markingSent, setMarkingSent] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Inline "Mark Renewed" date editor state
  const [renewingKey, setRenewingKey] = useState<string | null>(null);
  const [renewDateInput, setRenewDateInput] = useState('');
  const [savingRenewal, setSavingRenewal] = useState(false);

  useEffect(() => {
    setEnabled(config.enabled);
    setLeadDays(config.leadDays);
    setRepeatEveryDays(config.repeatEveryDays);
    setWhatsappEnabled(config.whatsappEnabled);
    setWhatsappMode(config.whatsappMode || 'web_browser');
    setWhatsappSender(config.whatsappSender || '919399040713');
    setEmailEnabled(config.emailEnabled);
    setDocumentTypes(config.documentTypes);
  }, [config]);

  const dueNowItems = useMemo(
    () => activeItems.filter((item) => item.reminderDueNow),
    [activeItems],
  );
  const expiredCount = useMemo(
    () => activeItems.filter((item) => item.daysRemaining < 0).length,
    [activeItems],
  );
  const activeWaRecipients = useMemo(
    () => config.whatsappNumbers.filter((r) => r.enabled),
    [config.whatsappNumbers],
  );
  const activeEmailRecipients = useMemo(
    () => config.emails.filter((r) => r.enabled),
    [config.emails],
  );

  const filteredItems = useMemo(() => {
    return activeItems.filter((item) => {
      if (queueFilter === 'due_now') return item.reminderDueNow;
      if (queueFilter === 'expired') return item.daysRemaining < 0;
      if (queueFilter === 'upcoming') return item.daysRemaining >= 0;
      return true;
    });
  }, [activeItems, queueFilter]);

  const digestSourceItems = dueNowItems.length > 0 ? dueNowItems : activeItems;
  const digestText = useMemo(
    () => buildClientDigestText(digestSourceItems, config),
    [digestSourceItems, config],
  );
  const digestSubject = `[FleetChallan] RTO Expiry Reminder (${digestSourceItems.length} document${digestSourceItems.length === 1 ? '' : 's'})`;

  const vehicleByReg = useMemo(
    () => new Map(vehicles.map((v) => [v.regNo, v])),
    [vehicles],
  );

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    }
  };

  const handleAddWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecipientError(null);
    const raw = newWaPhone.trim();
    if (!raw) return;

    // Allow adding multiple numbers separated by commas or newlines in one shot
    const parts = raw
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const nextList: WhatsAppRecipient[] = [...config.whatsappNumbers];
    for (const part of parts) {
      nextList.push({
        id: `wa-new-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        label: newWaLabel.trim() || `WhatsApp #${nextList.length + 1}`,
        phone: part,
        enabled: true,
      });
    }

    setSavingConfig(true);
    try {
      await onSaveConfig({ whatsappNumbers: nextList, whatsappEnabled: true });
      setNewWaLabel('');
      setNewWaPhone('');
    } catch (err) {
      setRecipientError(err instanceof Error ? err.message : 'Unable to add WhatsApp number.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleToggleWhatsApp = async (id: string) => {
    const nextList = config.whatsappNumbers.map((r) =>
      r.id === id ? { ...r, enabled: !r.enabled } : r,
    );
    await onSaveConfig({ whatsappNumbers: nextList });
  };

  const handleRemoveWhatsApp = async (id: string) => {
    const nextList = config.whatsappNumbers.filter((r) => r.id !== id);
    await onSaveConfig({ whatsappNumbers: nextList });
  };

  const handleAddEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecipientError(null);
    const raw = newEmailAddr.trim();
    if (!raw) return;

    // Allow adding multiple emails separated by commas or newlines
    const parts = raw
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const nextList: EmailRecipient[] = [...config.emails];
    for (const part of parts) {
      nextList.push({
        id: `em-new-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        label: newEmailLabel.trim() || `Email #${nextList.length + 1}`,
        email: part,
        enabled: true,
      });
    }

    setSavingConfig(true);
    try {
      await onSaveConfig({ emails: nextList, emailEnabled: true });
      setNewEmailLabel('');
      setNewEmailAddr('');
    } catch (err) {
      setRecipientError(err instanceof Error ? err.message : 'Unable to add email address.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleToggleEmail = async (id: string) => {
    const nextList = config.emails.map((r) =>
      r.id === id ? { ...r, enabled: !r.enabled } : r,
    );
    await onSaveConfig({ emails: nextList });
  };

  const handleRemoveEmail = async (id: string) => {
    const nextList = config.emails.filter((r) => r.id !== id);
    await onSaveConfig({ emails: nextList });
  };

  const toggleDocType = (docKey: RtoDocumentKey) => {
    setDocumentTypes((prev) => {
      if (prev.includes(docKey)) {
        return prev.length > 1 ? prev.filter((k) => k !== docKey) : prev;
      }
      return [...prev, docKey];
    });
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setRecipientError(null);
    try {
      await onSaveConfig({
        enabled,
        leadDays,
        repeatEveryDays,
        whatsappEnabled,
        whatsappMode,
        whatsappSender,
        emailEnabled,
        documentTypes,
      });
    } catch (err) {
      setRecipientError(err instanceof Error ? err.message : 'Unable to save alert settings.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDispatchNow = async (forceResend = false) => {
    setDispatching(true);
    try {
      await onDispatchAlerts({ forceResend });
    } finally {
      setDispatching(false);
    }
  };

  const handleMarkAllManualSent = async () => {
    if (digestSourceItems.length === 0) return;
    setMarkingSent(true);
    try {
      await onDispatchAlerts({
        itemKeys: digestSourceItems.map((i) => i.key),
        markManualSent: true,
      });
    } finally {
      setMarkingSent(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      await onSendTest();
    } finally {
      setTesting(false);
    }
  };

  const handleConfirmRenewal = async (item: ActiveExpiryAlertItem) => {
    if (!renewDateInput) return;
    setSavingRenewal(true);
    try {
      await onMarkRenewed({
        regNo: item.vehicleRegNo,
        docKey: item.docKey,
        newValidUpto: renewDateInput,
      });
      setRenewingKey(null);
      setRenewDateInput('');
    } finally {
      setSavingRenewal(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action & Summary Strip */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-blue-900 shrink-0" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Multi-Number WhatsApp &amp; Email Expiry Alerts
            </h2>
          </div>
          <p className="text-xs text-slate-600 mt-1 tabular-nums">
            Alerts start <strong>{config.leadDays} days prior</strong> to any document expiry and repeat every{' '}
            <strong>{config.repeatEveryDays} days</strong> until renewal is done and the new date is updated.
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            <strong className="text-slate-900">{activeItems.length}</strong> active expiries ({expiredCount} expired)
            <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
            <strong className={dueNowItems.length > 0 ? 'text-red-700' : 'text-emerald-700'}>
              {dueNowItems.length} reminder{dueNowItems.length === 1 ? '' : 's'} due now
            </strong>
            <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
            <span>{activeWaRecipients.length} WhatsApp</span>
            <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
            <span>{activeEmailRecipients.length} Email</span>
            {config.lastEvaluatedAt && (
              <>
                <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                <span>Last checked {formatDateTime(config.lastEvaluatedAt)}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={testing || (activeWaRecipients.length === 0 && activeEmailRecipients.length === 0)}
            onClick={handleTest}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${testing ? 'animate-spin' : ''}`} />
            <span>{testing ? 'Sending Test...' : 'Send Test Alert'}</span>
          </button>

          <button
            type="button"
            disabled={dispatching || activeItems.length === 0}
            onClick={() => handleDispatchNow(dueNowItems.length === 0)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Send className="h-3.5 w-3.5" />
            <span>
              {dispatching
                ? 'Dispatching...'
                : dueNowItems.length > 0
                  ? `Send Due Reminders (${dueNowItems.length})`
                  : `Resend All Active (${activeItems.length})`}
            </span>
          </button>
        </div>
      </section>

      {recipientError && (
        <div
          role="alert"
          className="px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-center justify-between gap-3"
        >
          <span>{recipientError}</span>
          <button
            type="button"
            onClick={() => setRecipientError(null)}
            className="underline font-medium cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Multi-Number WhatsApp + Multi-Address Email Recipients */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* WhatsApp Multi-Number Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-emerald-700" />
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  WhatsApp Multi-Number Alerts ({config.whatsappNumbers.length})
                </h3>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {providers.whatsappConfigured
                  ? `Auto-send active via ${
                      providers.whatsappProvider === 'meta_cloud'
                        ? 'Meta WhatsApp Cloud API'
                        : providers.whatsappProvider === 'local_service'
                          ? 'Local Windows WA Service (127.0.0.1:3001)'
                          : 'Custom Webhook Bridge'
                    } (No CallMeBot).`
                  : 'Configured without CallMeBot: use 1-Click WhatsApp Web immediately, or download the local Windows service / set Meta Cloud or Webhook secrets.'}
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 shrink-0 cursor-pointer">
              <input
                type="checkbox"
                checked={whatsappEnabled}
                onChange={(e) => {
                  const nextVal = e.target.checked;
                  setWhatsappEnabled(nextVal);
                  onSaveConfig({ whatsappEnabled: nextVal });
                }}
                className="h-4 w-4 rounded border-slate-300 text-blue-900"
              />
              <span>Enabled</span>
            </label>
          </div>

          {/* 3-Mode Selector (No CallMeBot) + Sender Number + Local Package Download */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-800">
                WhatsApp Dispatch Mode (Without CallMeBot)
              </span>
              <a
                href="/api/alerts/wa-package/download"
                download
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                title="Download pre-configured Windows/Node v11+ Local WhatsApp Alert Service (.zip)"
              >
                <Download className="h-3 w-3" />
                <span>Download Local WA Service (.zip)</span>
              </a>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              {(
                [
                  {
                    id: 'web_browser',
                    title: 'WhatsApp Web',
                    sub: '1-Click · Zero API Key',
                    ready: true,
                  },
                  {
                    id: 'meta_cloud',
                    title: 'Meta Cloud API',
                    sub: providers.metaConfigured ? 'Secret Active' : 'Needs Meta Token',
                    ready: Boolean(providers.metaConfigured),
                  },
                  {
                    id: 'webhook',
                    title: 'Webhook / Local PC',
                    sub:
                      providers.webhookConfigured || providers.localServiceConfigured
                        ? 'Endpoint Active'
                        : 'Port 3001 / Webhook',
                    ready: Boolean(providers.webhookConfigured || providers.localServiceConfigured),
                  },
                ] as Array<{ id: WhatsAppAlertMode; title: string; sub: string; ready: boolean }>
              ).map((m) => {
                const active = whatsappMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setWhatsappMode(m.id);
                      onSaveConfig({ whatsappMode: m.id });
                    }}
                    className={`p-2 rounded-md border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-white border-blue-700 text-blue-950 shadow-xs'
                        : 'bg-white/70 border-slate-200 text-slate-700 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          m.ready ? 'bg-emerald-500' : 'bg-amber-400'
                        }`}
                      />
                      <span className="truncate">{m.title}</span>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5 truncate">{m.sub}</div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="wa-sender-number" className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                Sender Number:
              </label>
              <input
                id="wa-sender-number"
                type="text"
                value={whatsappSender}
                onChange={(e) => setWhatsappSender(e.target.value)}
                placeholder="919399040713"
                className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-700"
              />
              <button
                type="button"
                disabled={savingConfig}
                onClick={() => onSaveConfig({ whatsappSender })}
                className="px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer disabled:opacity-50"
              >
                Save Sender
              </button>
            </div>
          </div>

          <form onSubmit={handleAddWhatsApp} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={newWaLabel}
              onChange={(e) => setNewWaLabel(e.target.value)}
              placeholder="Name / Role (e.g. Owner)"
              className="sm:col-span-4 px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:border-blue-700"
            />
            <input
              type="text"
              required
              value={newWaPhone}
              onChange={(e) => setNewWaPhone(e.target.value)}
              placeholder="+919876543210 (or comma-separated)"
              className="sm:col-span-5 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:border-blue-700"
            />
            <button
              type="submit"
              disabled={savingConfig}
              className="sm:col-span-3 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Number</span>
            </button>
          </form>

          {config.whatsappNumbers.length === 0 ? (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
              No WhatsApp numbers added yet. Enter one or more 10-digit Indian mobile numbers (e.g.{' '}
              <code className="font-mono">9876543210, 9826011223</code>) to alert multiple team members.
            </div>
          ) : (
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
              {config.whatsappNumbers.map((rec) => (
                <div
                  key={rec.id}
                  className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <label className="inline-flex items-center gap-2.5 min-w-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rec.enabled}
                      onChange={() => handleToggleWhatsApp(rec.id)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-900"
                    />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{rec.label}</div>
                      <div className="font-mono text-slate-600 tabular-nums">{rec.phone}</div>
                    </div>
                  </label>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {digestSourceItems.length > 0 && (
                      <a
                        href={buildWhatsAppUrl(rec.phone, digestText)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                      >
                        <span>Send WhatsApp</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRemoveWhatsApp(rec.id)}
                      aria-label={`Remove ${rec.phone}`}
                      className="p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Multi-Address Email Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-blue-900" />
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Email Recipients ({config.emails.length})
                </h3>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {providers.emailConfigured
                  ? `Auto-send active via ${providers.emailProvider === 'smtp' ? 'SMTP Server' : 'Resend API'}.`
                  : 'Add multiple email addresses below. Use 1-click Email Draft immediately, or add SMTP / Resend secrets for automatic background emails.'}
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 shrink-0 cursor-pointer">
              <input
                type="checkbox"
                checked={emailEnabled}
                onChange={(e) => {
                  const nextVal = e.target.checked;
                  setEmailEnabled(nextVal);
                  onSaveConfig({ emailEnabled: nextVal });
                }}
                className="h-4 w-4 rounded border-slate-300 text-blue-900"
              />
              <span>Enabled</span>
            </label>
          </div>

          <form onSubmit={handleAddEmail} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={newEmailLabel}
              onChange={(e) => setNewEmailLabel(e.target.value)}
              placeholder="Name / Role (e.g. Accounts)"
              className="sm:col-span-4 px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:border-blue-700"
            />
            <input
              type="text"
              required
              value={newEmailAddr}
              onChange={(e) => setNewEmailAddr(e.target.value)}
              placeholder="manager@company.com (or comma-separated)"
              className="sm:col-span-5 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:border-blue-700"
            />
            <button
              type="submit"
              disabled={savingConfig}
              className="sm:col-span-3 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Email</span>
            </button>
          </form>

          {config.emails.length === 0 ? (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
              No email addresses added yet. Add fleet manager, compliance desk, or owner emails to receive 30-day expiry digests and 7-day reminders.
            </div>
          ) : (
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
              {config.emails.map((rec) => (
                <div
                  key={rec.id}
                  className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <label className="inline-flex items-center gap-2.5 min-w-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rec.enabled}
                      onChange={() => handleToggleEmail(rec.id)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-900"
                    />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{rec.label}</div>
                      <div className="font-mono text-slate-600 truncate">{rec.email}</div>
                    </div>
                  </label>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {digestSourceItems.length > 0 && (
                      <a
                        href={buildMailtoUrl([rec.email], digestSubject, digestText.replace(/\*/g, ''))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-900 bg-blue-50 border border-blue-300 hover:bg-blue-100 rounded-md whitespace-nowrap"
                      >
                        <span>Email</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRemoveEmail(rec.id)}
                      aria-label={`Remove ${rec.email}`}
                      className="p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeEmailRecipients.length > 1 && digestSourceItems.length > 0 && (
            <div className="flex justify-end">
              <a
                href={buildMailtoUrl(
                  activeEmailRecipients.map((r) => r.email),
                  digestSubject,
                  digestText.replace(/\*/g, ''),
                )}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-900 bg-white border border-blue-300 hover:bg-blue-50 rounded-md"
              >
                <Mail className="h-3.5 w-3.5" />
                <span>Open Email to All {activeEmailRecipients.length} Recipients</span>
              </a>
            </div>
          )}
        </section>
      </div>

      {/* Quick Broadcast / Manual 7-Day Timer Strip + Provider Secrets Guide */}
      {digestSourceItems.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Ready-to-Send Alert Digest ({digestSourceItems.length} expiring document
                {digestSourceItems.length === 1 ? '' : 's'})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Copy the formatted alert message or send via WhatsApp / Email links above, then click{' '}
                <strong>Log Sent &amp; Start {config.repeatEveryDays}-Day Timer</strong> if sending manually.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleCopy('digest', digestText)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {copiedKey === 'digest' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-700" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-slate-500" />
                )}
                <span>{copiedKey === 'digest' ? 'Alert Copied' : 'Copy Alert Message'}</span>
              </button>

              <button
                type="button"
                disabled={markingSent}
                onClick={handleMarkAllManualSent}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  {markingSent
                    ? 'Recording...'
                    : `Log Sent & Start ${config.repeatEveryDays}-Day Timer`}
                </span>
              </button>
            </div>
          </div>

          <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-800 whitespace-pre-wrap max-h-44 overflow-y-auto leading-relaxed">
            {digestText}
          </pre>

          {(!providers.whatsappConfigured || !providers.emailConfigured) && (
            <p className="text-[11px] text-slate-500 leading-relaxed">
              For unattended background delivery, add server secrets in <strong>Settings → Secrets</strong>:{' '}
              {!providers.whatsappConfigured && (
                <span>
                  WhatsApp without CallMeBot (<code className="font-mono">META_WA_ACCESS_TOKEN</code> +{' '}
                  <code className="font-mono">META_WA_PHONE_NUMBER_ID</code>, or{' '}
                  <code className="font-mono">WA_WEBHOOK_URL</code>, or run the downloaded local Windows{' '}
                  <code className="font-mono">Start_WA_Alert_Service.bat</code> with{' '}
                  <code className="font-mono">LOCAL_WA_SERVICE_URL=http://127.0.0.1:3001/send</code>)
                </span>
              )}
              {!providers.whatsappConfigured && !providers.emailConfigured && ' · '}
              {!providers.emailConfigured && (
                <span>
                  Email (<code className="font-mono">SMTP_HOST</code> /{' '}
                  <code className="font-mono">SMTP_USER</code> /{' '}
                  <code className="font-mono">SMTP_PASS</code>, or{' '}
                  <code className="font-mono">RESEND_API_KEY</code> +{' '}
                  <code className="font-mono">ALERT_EMAIL_FROM</code>)
                </span>
              )}
              .
            </p>
          )}
        </section>
      )}

      {/* Reminder Rule Configuration (30-Day Lead + 7-Day Repeat) */}
      <form
        onSubmit={handleSaveSchedule}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Reminder Policy &amp; Monitored Documents
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Background scheduler checks every 15 minutes and stops reminding a document automatically as soon as its renewed validity date is saved.
            </p>
          </div>
          <button
            type="submit"
            disabled={savingConfig}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 border border-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingConfig ? 'Saving...' : 'Save Policy'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-900"
            />
            <div>
              <div className="text-xs font-semibold text-slate-900">Automated Reminders Active</div>
              <div className="text-[11px] text-slate-500">Run 30-day / 7-day checks continuously</div>
            </div>
          </label>

          <div>
            <label htmlFor="alert-lead-days" className="block text-xs font-medium text-slate-700 mb-1">
              First Alert Prior to Expiry (Days)
            </label>
            <input
              id="alert-lead-days"
              type="number"
              min={1}
              max={180}
              value={leadDays}
              onChange={(e) => setLeadDays(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
            />
          </div>

          <div>
            <label htmlFor="alert-repeat-days" className="block text-xs font-medium text-slate-700 mb-1">
              Repeat Follow-Up Every (Days)
            </label>
            <input
              id="alert-repeat-days"
              type="number"
              min={1}
              max={60}
              value={repeatEveryDays}
              onChange={(e) => setRepeatEveryDays(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-700"
            />
          </div>
        </div>

        <div>
          <span className="block text-xs font-medium text-slate-700 mb-2">
            Monitored RTO Documents
          </span>
          <div className="flex flex-wrap gap-2">
            {DOC_OPTIONS.map((doc) => {
              const checked = documentTypes.includes(doc.key);
              return (
                <label
                  key={doc.key}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                    checked
                      ? 'bg-blue-50 border-blue-300 text-blue-950'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleDocType(doc.key)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-900"
                  />
                  <span>{doc.label}</span>
                </label>
              );
            })}
          </div>
        </div>
      </form>

      {/* Active Expiry Queue with Inline Renewal Update */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Active Expiry Reminder Queue ({filteredItems.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Every document expiring within {config.leadDays} days or already expired stays on a{' '}
              {config.repeatEveryDays}-day repeat loop until you click <strong>Mark Renewed</strong> with the new date.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit overflow-x-auto">
            {(
              [
                { id: 'all', label: `All (${activeItems.length})` },
                { id: 'due_now', label: `Due Now (${dueNowItems.length})` },
                { id: 'expired', label: `Expired (${expiredCount})` },
                { id: 'upcoming', label: `Within ${config.leadDays}d (${activeItems.length - expiredCount})` },
              ] as Array<{ id: QueueFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setQueueFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  queueFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filteredItems.length === 0 ? (
          <div className="py-10 px-6 text-center">
            <p className="text-sm font-medium text-slate-900">No documents in this reminder filter</p>
            <p className="text-xs text-slate-500 mt-1">
              All monitored RTO documents are either valid beyond {config.leadDays} days or waiting for their next {config.repeatEveryDays}-day follow-up window.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pl-5 pr-3">Vehicle &amp; RTO</th>
                  <th className="py-2.5 px-3">Document</th>
                  <th className="py-2.5 px-3">Expiry Status</th>
                  <th className="py-2.5 px-3">7-Day Reminder Cycle</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Renewal Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredItems.map((item) => {
                  const isRenewing = renewingKey === item.key;
                  const vehicleObj = vehicleByReg.get(item.vehicleRegNo);
                  return (
                    <tr key={item.key} className="hover:bg-slate-50/80">
                      <td className="py-3 pl-5 pr-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => vehicleObj && onSelectVehicle(vehicleObj)}
                          className="font-mono text-sm font-semibold text-blue-900 hover:underline cursor-pointer"
                        >
                          {item.vehicleRegNo}
                        </button>
                        <div className="text-[11px] text-slate-500 mt-0.5">{item.rtoName}</div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap font-medium text-slate-900">
                        {item.docLabel}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap tabular-nums">
                        <div
                          className={`font-mono font-semibold ${
                            item.daysRemaining < 0
                              ? 'text-red-700'
                              : item.daysRemaining <= 7
                                ? 'text-amber-700'
                                : 'text-slate-900'
                          }`}
                        >
                          {formatShortDate(item.validUpto)}
                        </div>
                        <div
                          className={`text-[11px] mt-0.5 ${
                            item.daysRemaining < 0
                              ? 'text-red-600 font-medium'
                              : item.daysRemaining <= 7
                                ? 'text-amber-700 font-medium'
                                : 'text-slate-500'
                          }`}
                        >
                          {item.daysRemaining < 0
                            ? `Expired ${Math.abs(item.daysRemaining)}d ago`
                            : item.daysRemaining === 0
                              ? 'Expires today'
                              : `Expires in ${item.daysRemaining}d`}
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {item.reminderDueNow ? (
                          <div className="text-red-700 font-semibold">
                            Due now (Reminder #{item.reminderNumber})
                          </div>
                        ) : (
                          <div className="text-slate-700 font-medium inline-flex items-center gap-1">
                            <Clock className="h-3 w-3 text-slate-400" />
                            <span>Next: {formatShortDate(item.nextReminderAt || '')}</span>
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          {item.reminderCount > 0 && item.lastRemindedAt
                            ? `Sent ${item.reminderCount}× · Last ${formatShortDate(item.lastRemindedAt)}`
                            : 'Not yet sent for this expiry'}
                        </div>
                      </td>

                      <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                        {isRenewing ? (
                          <div className="inline-flex items-center gap-1.5">
                            <input
                              type="date"
                              aria-label={`New expiry date for ${item.vehicleRegNo} ${item.docLabel}`}
                              value={renewDateInput}
                              onChange={(e) => setRenewDateInput(e.target.value)}
                              className="px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900"
                            />
                            <button
                              type="button"
                              disabled={savingRenewal || !renewDateInput}
                              onClick={() => handleConfirmRenewal(item)}
                              className="px-2.5 py-1 text-xs font-medium text-white bg-emerald-700 border border-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer disabled:opacity-50"
                            >
                              {savingRenewal ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenewingKey(null)}
                              className="px-2 py-1 text-xs text-slate-600 border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setRenewingKey(item.key);
                              setRenewDateInput(defaultRenewedDateOneYearAhead());
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-md cursor-pointer whitespace-nowrap"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Mark Renewed</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Dispatch Audit Log */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Recent Notification History ({logs.length})
          </h3>
        </div>
        {logs.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 text-center">
            No notifications dispatched yet. Add your WhatsApp numbers and email addresses above, then send a test or due reminder.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {logs.slice(0, 15).map((log) => (
              <div key={log.id} className="px-5 py-3.5 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-900">{log.summary}</span>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {log.trigger.toUpperCase()} · {formatDateTime(log.dispatchedAt)}
                  </span>
                </div>
                {log.deliveries.length > 0 && (
                  <div className="flex flex-wrap gap-2 text-[11px]">
                    {log.deliveries.map((d, idx) => (
                      <span
                        key={`${log.id}-${d.recipientId}-${idx}`}
                        className={`px-2 py-0.5 rounded border font-mono ${
                          d.status === 'sent'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : d.status === 'failed'
                              ? 'bg-red-50 border-red-200 text-red-800'
                              : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                      >
                        {d.channel === 'whatsapp' ? 'WA' : 'Email'} {d.destination}:{' '}
                        {d.status === 'sent'
                          ? `Sent${d.response ? ` (${d.response})` : ''}${d.messageId ? ` [${d.messageId}]` : ''}`
                          : d.status === 'failed'
                            ? `Failed${d.error ? ` (${d.error})` : ''}`
                            : d.response || 'Manual link ready'}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
