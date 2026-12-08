import { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  Download,
  Edit3,
  Moon,
  Package,
  Save,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { DisplayTheme, RegisteredUserProfile } from '../types/fleet.ts';
import { formatDateTime } from '../utils/format.ts';

interface ProfileSettingsViewProps {
  profile: RegisteredUserProfile;
  theme: DisplayTheme;
  onChangeTheme: (next: DisplayTheme) => void;
  onSaveProfile: (next: {
    companyName: string;
    contactName: string;
    email: string;
    phone: string;
    cityState: string;
  }) => Promise<void>;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export function ProfileSettingsView({
  profile,
  theme,
  onChangeTheme,
  onSaveProfile,
  onNotify,
}: ProfileSettingsViewProps) {
  const [editingProfile, setEditingProfile] = useState(false);
  const [companyName, setCompanyName] = useState(profile.companyName);
  const [contactName, setContactName] = useState(profile.contactName);
  const [profileEmail, setProfileEmail] = useState(profile.email);
  const [profilePhone, setProfilePhone] = useState(profile.phone);
  const [cityState, setCityState] = useState(profile.cityState);
  const [savingProfile, setSavingProfile] = useState(false);

  const [includeFleetData, setIncludeFleetData] = useState(true);
  const [installerArch, setInstallerArch] = useState<'universal' | 'x86' | 'x64'>('universal');

  useEffect(() => {
    setCompanyName(profile.companyName);
    setContactName(profile.contactName);
    setProfileEmail(profile.email);
    setProfilePhone(profile.phone);
    setCityState(profile.cityState);
  }, [profile]);

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await onSaveProfile({
        companyName,
        contactName,
        email: profileEmail,
        phone: profilePhone,
        cityState,
      });
      setEditingProfile(false);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Row 1: Registered User Profile (Editable) + Fresh Offline Installer */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Registered User Profile Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
                <Building2 className="h-4 w-4 text-blue-900" />
              </div>
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Registered User Profile
                </h2>
                <p className="text-xs text-slate-500">
                  Licensed fleet operator details bundled into reports &amp; offline installers
                </p>
              </div>
            </div>

            {!editingProfile && (
              <button
                type="button"
                onClick={() => setEditingProfile(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span>Edit Profile</span>
              </button>
            )}
          </div>

          {editingProfile ? (
            <form onSubmit={handleProfileSubmit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="prof-company" className="block text-xs font-medium text-slate-700 mb-1">
                    Registered Company / Organization
                  </label>
                  <input
                    id="prof-company"
                    type="text"
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="prof-contact" className="block text-xs font-medium text-slate-700 mb-1">
                    Contact Name / Desk
                  </label>
                  <input
                    id="prof-contact"
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="prof-email" className="block text-xs font-medium text-slate-700 mb-1">
                    Registered Email
                  </label>
                  <input
                    id="prof-email"
                    type="email"
                    required
                    value={profileEmail}
                    onChange={(e) => setProfileEmail(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="prof-phone" className="block text-xs font-medium text-slate-700 mb-1">
                    Contact Number
                  </label>
                  <input
                    id="prof-phone"
                    type="text"
                    required
                    value={profilePhone}
                    onChange={(e) => setProfilePhone(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="prof-city" className="block text-xs font-medium text-slate-700 mb-1">
                    Operating Location
                  </label>
                  <input
                    id="prof-city"
                    type="text"
                    value={cityState}
                    onChange={(e) => setCityState(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setEditingProfile(false);
                    setCompanyName(profile.companyName);
                    setContactName(profile.contactName);
                    setProfileEmail(profile.email);
                    setProfilePhone(profile.phone);
                    setCityState(profile.cityState);
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingProfile ? 'Saving...' : 'Save Profile'}</span>
                </button>
              </div>
            </form>
          ) : (
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-4">
              <div>
                <dt className="text-slate-500">Registered Organization</dt>
                <dd className="font-semibold text-slate-900 mt-0.5 text-sm">{profile.companyName}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Contact Number</dt>
                <dd className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {profile.phone}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Email Address</dt>
                <dd className="font-mono text-slate-800 mt-0.5 break-all">{profile.email}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Region / Updated</dt>
                <dd className="text-slate-800 mt-0.5">
                  {profile.cityState} · {formatDateTime(profile.updatedAt)}
                </dd>
              </div>
            </dl>
          )}
        </section>

        {/* Fresh Offline Installer Generator Card (Windows 7 SP1 to Windows 11 — 32/64-bit) */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                <Package className="h-4 w-4 text-emerald-700" />
              </div>
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Offline Installer · Online-Workable App (Win 7–11, 32/64-bit)
                </h2>
                <p className="text-xs text-slate-500">
                  Installs 100% offline with zero npm · Works online for live eChallan sync, direct pay &amp; PDF/Excel reports
                </p>
              </div>
            </div>

            {/* Architecture Picker */}
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Windows Architecture">
              {(
                [
                  { id: 'universal' as const, label: '32 / 64-bit Universal', sub: 'Win 7–11 + Source' },
                  { id: 'x86' as const, label: '32-bit (x86)', sub: 'Win 7–10 32-bit' },
                  { id: 'x64' as const, label: '64-bit (x64)', sub: 'Win 7–11 64-bit' },
                ]
              ).map((opt) => {
                const active = installerArch === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setInstallerArch(opt.id)}
                    className={`px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-50 border-blue-400 text-blue-950'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="text-xs font-semibold leading-tight">{opt.label}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">{opt.sub}</div>
                  </button>
                );
              })}
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-1.5 leading-relaxed">
              <p>
                <strong>Offline Setup + Online-Capable Runtime:</strong> Includes native{' '}
                <code className="font-mono">FleetChallan-Setup.hta</code> GUI wizard,{' '}
                <code className="font-mono">Install-FleetChallan-Win7-11.bat</code>, zero-npm{' '}
                <code className="font-mono">offline-server.cjs</code> (live <code className="font-mono">api.echallan.app</code> HTTPS sync, direct payment links, auto-saved receipts, PDF &amp; Excel reporting, plus local offline JSON fallback), cloud web shortcut, and{' '}
                <strong>{profile.companyName}</strong> registration manifest.
              </p>
              <p className="text-[11px] text-slate-500">
                Installs offline without Admin rights or npm; works seamlessly online whenever internet is available.
              </p>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeFleetData}
                onChange={(e) => setIncludeFleetData(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-900"
              />
              <span>Bundle current fleet register, challans, alerts &amp; profile snapshot</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
            <div className="flex items-center gap-2 text-[11px]">
              <a
                href={`/api/installer/download?arch=x86&includeData=${includeFleetData ? 'true' : 'false'}`}
                download
                className="font-medium text-blue-900 hover:underline whitespace-nowrap"
              >
                Direct 32-bit (x86)
              </a>
              <span className="text-slate-300">·</span>
              <a
                href={`/api/installer/download?arch=x64&includeData=${includeFleetData ? 'true' : 'false'}`}
                download
                className="font-medium text-blue-900 hover:underline whitespace-nowrap"
              >
                Direct 64-bit (x64)
              </a>
            </div>
            <a
              href={`/api/installer/download?arch=${installerArch}&includeData=${includeFleetData ? 'true' : 'false'}`}
              download
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-900 border border-blue-900 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>
                Download{' '}
                {installerArch === 'x86'
                  ? '32-bit (x86)'
                  : installerArch === 'x64'
                    ? '64-bit (x64)'
                    : '32/64-bit Universal'}{' '}
                Installer (.zip)
              </span>
            </a>
          </div>
        </section>
      </div>

      {/* Row 2: Display Theme Selector (Light, Dark, Fantasy) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-900">Display Theme</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Switch instantaneously between Light, Dark, and Fantasy themes (also accessible anytime from the top bar).
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {(
            [
              {
                id: 'light' as DisplayTheme,
                label: 'Light',
                desc: 'Crisp corporate slate & cobalt clarity',
                icon: Sun,
              },
              {
                id: 'dark' as DisplayTheme,
                label: 'Dark',
                desc: 'Obsidian night cockpit for low-glare shifts',
                icon: Moon,
              },
              {
                id: 'fantasy' as DisplayTheme,
                label: 'Fantasy',
                desc: 'Arcane twilight indigo, royal gold & Cinzel serif',
                icon: Sparkles,
              },
            ]
          ).map((opt) => {
            const Icon = opt.icon;
            const active = theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeTheme(opt.id)}
                className={`p-3.5 rounded-lg border text-left transition-colors cursor-pointer flex items-start justify-between gap-2 ${
                  active
                    ? 'bg-blue-50 border-blue-300'
                    : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <Icon className="h-4 w-4 mt-0.5 text-blue-900 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{opt.label} Theme</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</div>
                  </div>
                </div>
                {active && <Check className="h-4 w-4 text-blue-900 shrink-0" />}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
