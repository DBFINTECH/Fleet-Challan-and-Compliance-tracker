import { useEffect, useState } from 'react';
import { Check, Copy, Globe, Laptop, Network, RefreshCw, X } from 'lucide-react';
import type { NetworkAccessInfo } from '../types/fleet.ts';
import { copyToClipboard } from '../utils/format.ts';

interface NetworkAccessModalProps {
  onClose: () => void;
}

export function NetworkAccessModal({ onClose }: NetworkAccessModalProps) {
  const [info, setInfo] = useState<NetworkAccessInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const loadInfo = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/network/info');
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Unable to fetch network addresses.');
      setInfo(data as NetworkAccessInfo);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch network addresses.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInfo();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopy = async (url: string) => {
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopiedUrl(url);
      window.setTimeout(() => setCopiedUrl((cur) => (cur === url ? null : cur)), 1800);
    }
  };

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const isLocalHost =
    currentOrigin.includes('127.0.0.1') || currentOrigin.includes('localhost');

  const shareableUrls: Array<{ label: string; url: string; hint: string }> = [];
  if (info?.lanUrls && info.lanUrls.length > 0) {
    info.lanUrls.forEach((u, idx) => {
      shareableUrls.push({
        label: idx === 0 ? 'Office LAN / Wi-Fi URL (Primary)' : `Office LAN / Wi-Fi URL #${idx + 1}`,
        url: u,
        hint: 'Open this URL on any other PC, laptop, or mobile connected to the same Wi-Fi / LAN.',
      });
    });
  }
  if (currentOrigin && !isLocalHost && !shareableUrls.some((item) => item.url === currentOrigin)) {
    shareableUrls.unshift({
      label: 'Shared Web Network URL',
      url: currentOrigin,
      hint: 'Open this URL from any computer or mobile device with internet access.',
    });
  }
  if (info?.localUrl && !shareableUrls.some((item) => item.url === info.localUrl)) {
    shareableUrls.push({
      label: 'Host System URL (This Computer)',
      url: info.localUrl,
      hint: 'Use on the host machine running FleetChallan.',
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="network-modal-title"
        className="w-full max-w-xl bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-blue-800 border border-blue-600 flex items-center justify-center shrink-0">
              <Network className="h-4 w-4 text-white" />
            </div>
            <div className="min-w-0">
              <h2 id="network-modal-title" className="font-display text-sm font-semibold truncate">
                Multi-System Network Access
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                Use FleetChallan simultaneously across multiple office computers &amp; phones with live sync.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close network access dialog"
            className="p-1.5 text-slate-300 hover:text-white border border-slate-700 rounded-md cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {loading ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Detecting network addresses...
            </div>
          ) : error ? (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
              {error}
            </div>
          ) : (
            <>
              <div className="space-y-2.5">
                {shareableUrls.map((entry) => (
                  <div
                    key={entry.url}
                    className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                        {entry.url.startsWith('https://') ? (
                          <Globe className="h-3.5 w-3.5 text-blue-800" />
                        ) : (
                          <Laptop className="h-3.5 w-3.5 text-blue-800" />
                        )}
                        <span>{entry.label}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(entry.url)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-900 bg-white border border-blue-200 hover:bg-blue-50 rounded-md cursor-pointer shrink-0"
                      >
                        {copiedUrl === entry.url ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-700" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy URL</span>
                          </>
                        )}
                      </button>
                    </div>
                    <div className="font-mono text-xs text-blue-950 bg-white border border-slate-200 rounded px-2.5 py-1.5 select-all break-all">
                      {entry.url}
                    </div>
                    <p className="text-[11px] text-slate-500">{entry.hint}</p>
                  </div>
                ))}
              </div>

              <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-lg text-xs text-slate-700 space-y-1.5 leading-relaxed">
                <div className="font-semibold text-blue-950">How Multiple Systems Work Together</div>
                <ol className="list-decimal pl-4 space-y-1 text-[11px] text-slate-700">
                  <li>Connect all office computers, laptops, or phones to the same LAN / Wi-Fi (or share the web URL above).</li>
                  <li>Open the URL above in Chrome or Microsoft Edge on each system — no separate installation needed on client PCs.</li>
                  <li>Any vehicle edit, challan update, payment entry, or RTO renewal made on one system automatically syncs live to every other connected system.</li>
                </ol>
              </div>
            </>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={loadInfo}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh Addresses</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
