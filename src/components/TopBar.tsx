import { Menu, Moon, Network, Plus, RefreshCw, Sparkles, Sun } from 'lucide-react';
import type { ActiveNavSection, DisplayTheme, FetchProviderId } from '../types/fleet.ts';

interface TopBarProps {
  activeSection: ActiveNavSection;
  isChecking: boolean;
  theme: DisplayTheme;
  fetchProvider: FetchProviderId;
  echallanConfigured: boolean;
  apiSathiConfigured: boolean;
  onChangeFetchProvider: (provider: FetchProviderId) => void;
  onChangeTheme: (theme: DisplayTheme) => void;
  onRunAutoCheck: () => void;
  onOpenAddModal: () => void;
  onOpenNetworkModal: () => void;
  onOpenMobileMenu: () => void;
}

const SECTION_TITLES: Record<ActiveNavSection, string> = {
  overview: 'Fleet Overview',
  challans: 'Active Challans & Direct Payment',
  rto: 'RTO Compliance',
  alerts: 'Expiry Alerts & Reminders',
  portals: 'Official Portals',
  payments: 'Payment Ledger',
  reports: 'Reports (PDF & Excel)',
  autocheck: 'Auto-Check Schedule',
  settings: 'Profile, Theme & Installer',
};

const THEME_OPTIONS: Array<{ id: DisplayTheme; label: string; icon: typeof Sun }> = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'fantasy', label: 'Fantasy', icon: Sparkles },
];

export function TopBar({
  activeSection,
  isChecking,
  theme,
  fetchProvider,
  echallanConfigured,
  apiSathiConfigured,
  onChangeFetchProvider,
  onChangeTheme,
  onRunAutoCheck,
  onOpenAddModal,
  onOpenNetworkModal,
  onOpenMobileMenu,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md cursor-pointer"
        >
          <Menu className="h-5 w-5" />
        </button>

        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-2 text-sm min-w-0"
        >
          <span className="text-slate-500 hidden md:inline whitespace-nowrap">
            Fleet Compliance
          </span>
          <span className="text-slate-300 hidden md:inline" aria-hidden="true">
            /
          </span>
          <h1 className="font-display text-base font-semibold text-slate-900 truncate">
            {SECTION_TITLES[activeSection]}
          </h1>
        </nav>
      </div>

      <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
        {/* Fetch Provider Toggle: eChallan.app vs API Sathi */}
        <div
          role="group"
          aria-label="Challan and compliance fetch provider"
          className="hidden xl:inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg"
          title="Select live data provider for challan & compliance fetching"
        >
          <button
            type="button"
            onClick={() => onChangeFetchProvider('echallan_app')}
            aria-pressed={fetchProvider === 'echallan_app'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              fetchProvider === 'echallan_app'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                echallanConfigured ? 'bg-emerald-500' : 'bg-slate-400'
              }`}
              aria-hidden="true"
            />
            <span>eChallan.app</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeFetchProvider('api_sathi')}
            aria-pressed={fetchProvider === 'api_sathi'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              fetchProvider === 'api_sathi'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                apiSathiConfigured ? 'bg-emerald-500' : 'bg-amber-400'
              }`}
              aria-hidden="true"
            />
            <span>API Sathi</span>
          </button>
        </div>

        {/* Display Theme Switcher: Light / Dark / Fantasy */}
        <div
          role="group"
          aria-label="Display theme"
          className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg"
        >
          {THEME_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeTheme(opt.id)}
                title={`${opt.label} display theme`}
                aria-pressed={active}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">{opt.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onOpenNetworkModal}
          title="Multi-System Network Access URLs"
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700"
        >
          <Network className="h-4 w-4 text-blue-800" />
          <span className="hidden md:inline">Network</span>
        </button>

        <button
          type="button"
          onClick={onOpenAddModal}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-700"
        >
          <Plus className="h-4 w-4 text-slate-500" />
          <span className="hidden sm:inline">Add / Import</span>
        </button>

        <button
          type="button"
          onClick={onRunAutoCheck}
          disabled={isChecking}
          className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          <RefreshCw className={`h-4 w-4 ${isChecking ? 'animate-spin' : ''}`} />
          <span>{isChecking ? 'Checking...' : 'Run Auto-Check'}</span>
        </button>
      </div>
    </header>
  );
}
