import type { ChallanRecord, Vehicle, VehicleCheckState } from '../types/fleet.ts';

export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function isLifetimeValue(val: string | null | undefined): boolean {
  if (!val) return false;
  const upper = val.trim().toUpperCase();
  return upper === 'LIFETIME' || upper === 'LTT' || upper === 'OTT' || upper === 'LIFE TIME' || upper === 'ONE TIME';
}

export function isIsoDateValue(val: string | null | undefined): boolean {
  if (!val) return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

export function formatShortDate(isoOrDate: string | null | undefined): string {
  if (!isoOrDate || isoOrDate === '—') return '—';
  if (isLifetimeValue(isoOrDate)) return 'Lifetime';
  const trimmed = isoOrDate.trim();
  if (!trimmed || /^N\/?A$/i.test(trimmed) || /^NOT\s+AVAILABLE$/i.test(trimmed)) return 'Not Available';
  // Handle DD/MM/YYYY from original fleet sheet cleanly
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
    const [dd, mm, yyyy] = trimmed.split('/');
    const parsed = new Date(`${yyyy}-${mm}-${dd}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
    }
    return trimmed;
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: isIsoDateValue(trimmed) ? 'UTC' : undefined,
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Not checked yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function daysUntil(dateStr: string | null | undefined): number {
  if (!dateStr) return Number.NaN;
  if (isLifetimeValue(dateStr)) return Number.POSITIVE_INFINITY;
  const trimmed = dateStr.trim();
  if (!isIsoDateValue(trimmed)) return Number.NaN;
  const target = new Date(`${trimmed}T00:00:00Z`).getTime();
  if (Number.isNaN(target)) return Number.NaN;
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.round((target - todayUtc) / (1000 * 60 * 60 * 24));
}

export function getLast5(value: string): string {
  const cleaned = value.replace(/\s+/g, '').trim();
  if (!cleaned) return 'Missing';
  return cleaned.length <= 5 ? cleaned : cleaned.slice(-5);
}

export function countVehicleRtoAlerts(vehicle: Vehicle): { expired: number; dueSoon: number } {
  const dates = [
    vehicle.rto.fitnessValidUpto,
    vehicle.rto.taxValidUpto,
    vehicle.rto.permitValidUpto,
    vehicle.rto.insuranceValidUpto,
    vehicle.rto.pucValidUpto,
  ];
  let expired = 0;
  let dueSoon = 0;
  for (const d of dates) {
    if (!d || isLifetimeValue(d)) continue;
    const diff = daysUntil(d);
    if (!Number.isFinite(diff)) continue;
    if (diff < 0) expired += 1;
    else if (diff <= 30) dueSoon += 1;
  }
  return { expired, dueSoon };
}

export function getVehicleCheckState(
  vehicle: Vehicle,
  vehicleChallans: ChallanRecord[],
): VehicleCheckState {
  if (!vehicle.chassisNo.trim() || !vehicle.engineNo.trim()) {
    return 'missing_info';
  }
  const unpaidCount = vehicleChallans.filter((c) => c.status !== 'paid').length;
  if (unpaidCount > 0) return 'pending_dues';
  const rtoAlerts = countVehicleRtoAlerts(vehicle);
  if (rtoAlerts.expired > 0 || rtoAlerts.dueSoon > 0) return 'rto_alert';
  if (!vehicle.lastCheckedAt) return 'unchecked';
  return 'clear';
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
