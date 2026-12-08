import {
  BellRing,
  Building2,
  CalendarClock,
  CreditCard,
  FileCheck2,
  FileSpreadsheet,
  Globe,
  ReceiptText,
  Scale,
  Settings,
  Truck,
  X,
} from 'lucide-react';
import type { ActiveNavSection, RegisteredUserProfile } from '../types/fleet.ts';

interface SidebarProps {
  activeSection: ActiveNavSection;
  onSelectSection: (section: ActiveNavSection) => void;
  counts: {
    vehicles: number;
    pendingChallans: number;
    rtoAlerts: number;
    dueAlerts: number;
    portals: number;
    payments: number;
  };
  registeredProfile?: RegisteredUserProfile;
  legalAccepted?: boolean;
  onOpenLegalTerms: () => void;
  apiMode: 'live' | 'sandbox';
  autoCheckEnabled: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeSection,
  onSelectSection,
  counts,
  registeredProfile,
  legalAccepted,
  onOpenLegalTerms,
  apiMode,
  autoCheckEnabled,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const navItems: Array<{
    id: ActiveNavSection;
    label: string;
    icon: typeof Truck;
    metric?: string;
    alert?: boolean;
  }> = [
    {
      id: 'overview',
      label: 'Fleet Overview',
      icon: Truck,
      metric: String(counts.vehicles),
    },
    {
      id: 'challans',
      label: 'Traffic & RTO Challans',
      icon: ReceiptText,
      metric: counts.pendingChallans > 0 ? String(counts.pendingChallans) : '0',
      alert: counts.pendingChallans > 0,
    },
    {
      id: 'rto',
      label: 'RTO Compliance',
      icon: FileCheck2,
      metric: counts.rtoAlerts > 0 ? String(counts.rtoAlerts) : '0',
      alert: counts.rtoAlerts > 0,
    },
    {
      id: 'alerts',
      label: 'Expiry Alerts',
      icon: BellRing,
      metric: counts.dueAlerts > 0 ? String(counts.dueAlerts) : '0',
      alert: counts.dueAlerts > 0,
    },
    {
      id: 'portals',
      label: 'Official Portals',
      icon: Globe,
      metric: String(counts.portals),
    },
    {
      id: 'payments',
      label: 'Payment Ledger',
      icon: CreditCard,
      metric: String(counts.payments),
    },
    {
      id: 'reports',
      label: 'Reports (PDF / Excel)',
      icon: FileSpreadsheet,
      metric: 'PDF/XLS',
    },
    {
      id: 'autocheck',
      label: 'Auto-Check Schedule',
      icon: CalendarClock,
      metric: autoCheckEnabled ? 'On' : 'Off',
    },
    {
      id: 'settings',
      label: 'Profile & Installer',
      icon: Settings,
    },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      <div className="flex h-16 items-center justify-between px-5 border-b border-slate-200">
        <button
          type="button"
          onClick={() => {
            onSelectSection('overview');
            onCloseMobile();
          }}
          className="text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 rounded"
        >
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            FleetChallan
          </span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-2 text-slate-500 hover:text-slate-900 rounded-md"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Workspace sections">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-700 ${
                isActive
                  ? 'bg-blue-950 text-white'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-blue-200' : 'text-slate-400'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {item.metric !== undefined && (
                <span
                  className={`font-mono text-xs tabular-nums shrink-0 ${
                    isActive
                      ? 'text-blue-100'
                      : item.alert
                        ? 'text-red-700 font-semibold'
                        : 'text-slate-500'
                  }`}
                >
                  {item.metric}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-3.5 border-t border-slate-200 text-xs text-slate-500 space-y-2.5">
        {registeredProfile && (
          <button
            type="button"
            onClick={() => {
              onSelectSection('settings');
              onCloseMobile();
            }}
            className="w-full text-left p-2.5 rounded-lg bg-slate-50 border border-slate-200 hover:bg-slate-100 transition-colors cursor-pointer space-y-0.5"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-900 truncate">
              <Building2 className="h-3.5 w-3.5 text-blue-900 shrink-0" />
              <span className="truncate">{registeredProfile.companyName}</span>
            </div>
            <div className="font-mono text-[11px] text-slate-600 truncate">
              {registeredProfile.phone}
            </div>
            <div className="text-[10px] text-slate-500 truncate">
              {registeredProfile.email}
            </div>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            onOpenLegalTerms();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <Scale className="h-3.5 w-3.5 text-blue-900 shrink-0" />
            <span className="truncate">Legal Terms &amp; Consent</span>
          </span>
          <span
            className={`text-[10px] font-semibold shrink-0 ${
              legalAccepted ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {legalAccepted ? 'Signed' : 'Pending'}
          </span>
        </button>

        <div className="flex items-center justify-between px-0.5">
          <span>Portal Sync Engine</span>
          <span className="font-medium text-slate-700">
            {apiMode === 'live' ? 'Live API' : 'Hybrid Sync'}
          </span>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-500 px-0.5">
          Developer: <strong className="text-slate-700">Vaibhav Balde</strong>
        </p>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[252px] shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-[264px] max-w-[82vw] h-full z-10">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
