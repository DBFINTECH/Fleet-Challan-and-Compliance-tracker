import { useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, RefreshCw, Search } from 'lucide-react';
import type { PortalId, PortalInfo, PortalRegion, Vehicle } from '../types/fleet.ts';
import { copyToClipboard, getLast5 } from '../utils/format.ts';

interface PortalsViewProps {
  portals: PortalInfo[];
  vehicles: Vehicle[];
  isChecking: boolean;
  onSyncPortal: (portalId: PortalId, regNo?: string) => void;
  onOpenManualSync: (vehicle: Vehicle) => void;
}

type RegionTab = 'All' | PortalRegion;

export function PortalsView({
  portals,
  vehicles,
  isChecking,
  onSyncPortal,
  onOpenManualSync,
}: PortalsViewProps) {
  const [selectedReg, setSelectedReg] = useState<string>(vehicles[0]?.regNo || '');
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [regionTab, setRegionTab] = useState<RegionTab>('All');
  const [search, setSearch] = useState('');

  const selectedVehicle = vehicles.find((v) => v.regNo === selectedReg) || vehicles[0];

  const handleCopy = async (field: string, value: string) => {
    if (!value) return;
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1600);
    }
  };

  const regionCounts = useMemo(() => {
    const counts: Record<RegionTab, number> = {
      All: portals.length,
      National: 0,
      'West & Central': 0,
      North: 0,
      South: 0,
      'East & North-East': 0,
    };
    for (const p of portals) {
      counts[p.region] += 1;
    }
    return counts;
  }, [portals]);

  const filteredPortals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return portals.filter((p) => {
      if (regionTab !== 'All' && p.region !== regionTab) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.stateCode.toLowerCase().includes(q) ||
        p.authority.toLowerCase().includes(q) ||
        p.coverage.toLowerCase().includes(q) ||
        p.relevantStates.some((st) => st.toLowerCase().includes(q))
      );
    });
  }, [portals, regionTab, search]);

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="font-display text-base font-semibold text-slate-900">
              All-India RTO &amp; Traffic Portal Quick-Verify Helper
            </h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Covers all 6 National MoRTH/e-Courts hubs plus every Indian State &amp; Union Territory ({portals.length} official portals). Select any fleet vehicle to copy its Reg. No. and last 5 digits of Chassis/Engine in one click before opening a portal.
            </p>
          </div>

          <div className="min-w-[250px]">
            <label htmlFor="portal-vehicle-picker" className="block text-xs font-medium text-slate-600 mb-1">
              Active Vehicle for Verification
            </label>
            <select
              id="portal-vehicle-picker"
              value={selectedReg}
              onChange={(e) => setSelectedReg(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:border-blue-700"
            >
              {vehicles.map((v) => (
                <option key={v.regNo} value={v.regNo}>
                  #{v.sno} · {v.regNo} ({v.rtoCode})
                </option>
              ))}
            </select>
          </div>
        </div>

        {selectedVehicle && (
          <div className="mt-4 pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500">Reg. Number (No Hyphens)</p>
                <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums truncate">
                  {selectedVehicle.regNo.replace(/-/g, '')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleCopy('reg', selectedVehicle.regNo.replace(/-/g, ''))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 shrink-0 cursor-pointer"
              >
                {copiedField === 'reg' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500">Chassis Last 5 Digits</p>
                <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums truncate">
                  {selectedVehicle.chassisNo ? getLast5(selectedVehicle.chassisNo) : 'Missing in sheet'}
                </p>
              </div>
              {selectedVehicle.chassisNo && (
                <button
                  type="button"
                  onClick={() => handleCopy('chassis', getLast5(selectedVehicle.chassisNo))}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 shrink-0 cursor-pointer"
                >
                  {copiedField === 'chassis' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-700" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
              <div className="min-w-0">
                <p className="text-[11px] text-slate-500">Engine Last 5 Digits</p>
                <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums truncate">
                  {selectedVehicle.engineNo ? getLast5(selectedVehicle.engineNo) : 'Missing in sheet'}
                </p>
              </div>
              {selectedVehicle.engineNo && (
                <button
                  type="button"
                  onClick={() => handleCopy('engine', getLast5(selectedVehicle.engineNo))}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 shrink-0 cursor-pointer"
                >
                  {copiedField === 'engine' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-700" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      <section className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto max-w-full">
            {(
              [
                'All',
                'National',
                'West & Central',
                'North',
                'South',
                'East & North-East',
              ] as RegionTab[]
            ).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setRegionTab(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  regionTab === tab
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab === 'All' ? 'All India' : tab}{' '}
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  ({regionCounts[tab]})
                </span>
              </button>
            ))}
          </div>

          <div className="relative min-w-[260px]">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search state, code (MH, GJ, DL, KA)..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-700"
            />
          </div>
        </div>

        {filteredPortals.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl py-12 px-6 text-center">
            <p className="text-sm font-medium text-slate-900">No portals matched your search</p>
            <p className="text-xs text-slate-500 mt-1">
              Try a state name or 2-letter RTO code such as MH, GJ, MP, RJ, UP, DL, KA, TN, TS, or WB.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredPortals.map((portal) => (
              <div
                key={portal.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono font-semibold text-blue-900">
                          {portal.stateCode}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{portal.region}</span>
                        <span aria-hidden="true">·</span>
                        <span>{portal.portalType}</span>
                      </div>
                      <h3 className="font-display text-base font-semibold text-slate-900 mt-1">
                        {portal.name}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">{portal.authority}</p>
                    </div>
                  </div>

                  <p className="mt-2.5 text-sm text-slate-600 leading-relaxed">
                    {portal.description}
                  </p>

                  <div className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500 space-y-1">
                    <div>
                      <span className="font-medium text-slate-700">Coverage:</span> {portal.coverage}
                    </div>
                    <div>
                      <span className="font-medium text-slate-700">Required input:</span>{' '}
                      {portal.requiresLast5
                        ? 'Reg. No. + Last 5 of Chassis / Engine'
                        : 'Reg. No. or Challan Number'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={portal.payUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <span>Traffic e-Challan Pay</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>

                  {portal.rtoUrl && (
                    <a
                      href={portal.rtoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-900 border border-blue-200 rounded-lg hover:bg-blue-50 transition-colors whitespace-nowrap"
                    >
                      <span>{portal.rtoLabel || 'State RTO'}</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}

                  <button
                    type="button"
                    disabled={isChecking}
                    onClick={() => {
                      if (selectedVehicle) onOpenManualSync(selectedVehicle);
                      else onSyncPortal(portal.id);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
                    <span>Manual Sync Truck</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
