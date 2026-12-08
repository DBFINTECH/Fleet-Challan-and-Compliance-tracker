import type { ActiveNavSection, ChallanRecord, Vehicle } from '../types/fleet.ts';
import { countVehicleRtoAlerts, formatInr } from '../utils/format.ts';

interface KpiStripProps {
  vehicles: Vehicle[];
  challans: ChallanRecord[];
  onNavigate: (section: ActiveNavSection) => void;
}

export function KpiStrip({ vehicles, challans, onNavigate }: KpiStripProps) {
  const unpaidChallans = challans.filter((c) => c.status !== 'paid');
  const courtCount = unpaidChallans.filter((c) => c.status === 'court').length;
  const totalPayable = unpaidChallans.reduce((sum, c) => sum + c.amount, 0);
  const totalPaid = challans
    .filter((c) => c.status === 'paid')
    .reduce((sum, c) => sum + c.amount, 0);

  let expiredRtoDocs = 0;
  let dueSoonRtoDocs = 0;
  let vehiclesWithRtoAlert = 0;
  for (const v of vehicles) {
    const res = countVehicleRtoAlerts(v);
    expiredRtoDocs += res.expired;
    dueSoonRtoDocs += res.dueSoon;
    if (res.expired > 0 || res.dueSoon > 0) vehiclesWithRtoAlert += 1;
  }

  const mpCount = vehicles.filter((v) => v.stateCode === 'MP').length;
  const rjCount = vehicles.filter((v) => v.stateCode === 'RJ').length;
  const missingInfoCount = vehicles.filter((v) => !v.chassisNo || !v.engineNo).length;

  const metrics: Array<{
    label: string;
    value: string;
    subtext: string;
    emphasis?: 'danger' | 'warning' | 'default';
    target: ActiveNavSection;
  }> = [
    {
      label: 'Registered Fleet',
      value: `${vehicles.length} trucks`,
      subtext: `${mpCount} MP · ${rjCount} RJ${missingInfoCount > 0 ? ` · ${missingInfoCount} missing IDs` : ''}`,
      target: 'overview',
    },
    {
      label: 'Pending Challans',
      value: `${unpaidChallans.length} active`,
      subtext: `${courtCount} in Virtual Court · ${challans.length - unpaidChallans.length} settled`,
      emphasis: unpaidChallans.length > 0 ? 'danger' : 'default',
      target: 'challans',
    },
    {
      label: 'Total Payable Dues',
      value: formatInr(totalPayable),
      subtext: `${formatInr(totalPaid)} settled in ledger`,
      emphasis: totalPayable > 0 ? 'danger' : 'default',
      target: 'challans',
    },
    {
      label: 'RTO Renewals Due',
      value: `${vehiclesWithRtoAlert} vehicles`,
      subtext: `${expiredRtoDocs} expired · ${dueSoonRtoDocs} due within 30 days`,
      emphasis: expiredRtoDocs > 0 ? 'warning' : 'default',
      target: 'rto',
    },
  ];

  return (
    <section
      aria-label="Fleet compliance summary"
      className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 overflow-hidden"
    >
      {metrics.map((m) => (
        <button
          key={m.label}
          type="button"
          onClick={() => onNavigate(m.target)}
          className="p-5 text-left hover:bg-slate-50/80 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-blue-700"
        >
          <p className="text-xs font-medium text-slate-500">{m.label}</p>
          <p
            className={`mt-1.5 font-mono text-2xl font-semibold tracking-tight tabular-nums ${
              m.emphasis === 'danger'
                ? 'text-red-700'
                : m.emphasis === 'warning'
                  ? 'text-amber-700'
                  : 'text-slate-900'
            }`}
          >
            {m.value}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums truncate">
            {m.subtext}
          </p>
        </button>
      ))}
    </section>
  );
}
