import { OFFICIAL_PORTALS } from '../src/data/initialFleet.ts';
import type { ChallanRecord, Vehicle } from '../src/types/fleet.ts';

const NEXTGEN_PARIVAHAN_URL = 'https://echallan.parivahan.nic.in/challan';
const PARIVAHAN_URL = 'https://echallan.parivahan.gov.in/index/accused-challan';
const VIRTUAL_COURTS_URL = 'https://vcourts.gov.in/virtualcourt/';

const NEXTGEN_ECHALLAN_STATES = new Set([
  'AN', 'AR', 'AS', 'BR', 'CH', 'CG', 'DD', 'DL', 'GA', 'GJ',
  'HP', 'HR', 'JH', 'JK', 'KA', 'KL', 'LA', 'MH', 'ML', 'MN',
  'MZ', 'NL', 'PB', 'PY', 'RJ', 'SK', 'TN', 'TR', 'UK', 'UP',
  'WB', 'AP',
]);

const STATE_NAMES: Record<string, string> = {
  AN: 'Andaman and Nicobar Islands',
  AP: 'Andhra Pradesh',
  AR: 'Arunachal Pradesh',
  AS: 'Assam',
  BR: 'Bihar',
  CG: 'Chhattisgarh',
  CH: 'Chandigarh',
  DL: 'Delhi',
  GA: 'Goa',
  GJ: 'Gujarat',
  HP: 'Himachal Pradesh',
  HR: 'Haryana',
  JH: 'Jharkhand',
  JK: 'Jammu and Kashmir',
  KA: 'Karnataka',
  KL: 'Kerala',
  MH: 'Maharashtra',
  MP: 'Madhya Pradesh',
  OD: 'Odisha',
  PB: 'Punjab',
  RJ: 'Rajasthan',
  TG: 'Telangana',
  TN: 'Tamil Nadu',
  TS: 'Telangana',
  UK: 'Uttarakhand',
  UP: 'Uttar Pradesh',
  WB: 'West Bengal',
};

function sanitizeAlnum(val: string, maxLen: number): string {
  return String(val || '')
    .replace(/[^A-Za-z0-9-]/g, '')
    .toUpperCase()
    .slice(0, maxLen);
}

function sanitizeLabel(val: string, maxLen: number): string {
  return String(val || '')
    .replace(/[\r\n\t&|<>^%!"`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function resolveOfficialPayPortal(challan: ChallanRecord, vehicle?: Vehicle): {
  portalName: string;
  portalUrl: string;
  stateCode: string;
  stateName: string;
} {
  const stateCode = sanitizeAlnum(
    challan.state || challan.challanNo.replace(/^VC/i, '').slice(0, 2) || vehicle?.stateCode || 'IN',
    2,
  );
  const stateName = STATE_NAMES[stateCode] || stateCode || 'India';
  const VC_TRANSPORT_STATES = new Set(['AS', 'CG', 'GJ', 'KL', 'MH', 'MN', 'UK']);
  const isTransportOffense =
    challan.category === 'rto' ||
    challan.category === 'overload' ||
    /overload|permit|goods|transport|fitness|tax|alteration|rto|sec\s*194/i.test(
      `${challan.offense || ''} ${challan.section || ''}`,
    );
  const isRegularCourtOnly = Boolean(
    challan.challanType && /^court payable$/i.test(challan.challanType.trim()),
  );
  const isCourt =
    challan.status === 'court' ||
    challan.category === 'court' ||
    /^VC/i.test(challan.challanNo) ||
    Boolean(challan.challanType && /court/i.test(challan.challanType));

  if (isCourt && !isRegularCourtOnly && (!isTransportOffense || VC_TRANSPORT_STATES.has(stateCode))) {
    return {
      portalName: `eCourts Virtual Court (${stateName})`,
      portalUrl: VIRTUAL_COURTS_URL,
      stateCode,
      stateName,
    };
  }

  const isDedicatedStateUrl = (url?: string) =>
    Boolean(url && url !== PARIVAHAN_URL && url !== NEXTGEN_PARIVAHAN_URL && url !== VIRTUAL_COURTS_URL);

  const byId = OFFICIAL_PORTALS.find((p) => p.id === challan.portalId);
  if (byId && isDedicatedStateUrl(byId.payUrl)) {
    return {
      portalName: byId.shortName,
      portalUrl: byId.payUrl,
      stateCode,
      stateName,
    };
  }

  const byState = OFFICIAL_PORTALS.find(
    (p) => p.stateCode.toUpperCase() === stateCode && isDedicatedStateUrl(p.payUrl),
  );
  if (byState) {
    return {
      portalName: byState.shortName,
      portalUrl: byState.payUrl,
      stateCode,
      stateName,
    };
  }

  if (NEXTGEN_ECHALLAN_STATES.has(stateCode)) {
    return {
      portalName: `NextGen e-Challan Portal (${stateName})`,
      portalUrl: NEXTGEN_PARIVAHAN_URL,
      stateCode,
      stateName,
    };
  }

  return {
    portalName: 'MoRTH Parivahan Official e-Challan Gateway',
    portalUrl: PARIVAHAN_URL,
    stateCode,
    stateName,
  };
}

/**
 * Generates a safe, zero-dependency Windows 7-11 Auto-Open & Guided Portal Payment Launcher (.bat)
 * that opens the exact relevant government portal in the default browser and automatically stages
 * Challan No, Vehicle No, Chassis Last 5, and Engine Last 5 into the Windows clipboard step-by-step
 * right up to the official government Payment Gateway screen.
 */
export function buildWindowsAutoPayLauncherBat(params: {
  challan: ChallanRecord;
  vehicle?: Vehicle;
}): { filename: string; content: string; portalName: string; portalUrl: string } {
  const { challan, vehicle } = params;
  const resolved = resolveOfficialPayPortal(challan, vehicle);

  const challanNo = sanitizeAlnum(challan.challanNo, 40);
  const regNoCompact = sanitizeAlnum(challan.vehicleRegNo, 20).replace(/-/g, '');
  const chassisFull = sanitizeAlnum(vehicle?.chassisNo || '', 30);
  const engineFull = sanitizeAlnum(vehicle?.engineNo || '', 30);
  const chassisLast5 = chassisFull.length >= 5 ? chassisFull.slice(-5) : chassisFull;
  const engineLast5 = engineFull.length >= 5 ? engineFull.slice(-5) : engineFull;
  const amount = Math.max(0, Math.round(Number(challan.echallanPrice ?? challan.amount) || 0));
  const safePortalName = sanitizeLabel(resolved.portalName, 80);
  const safeStateName = sanitizeLabel(resolved.stateName, 40);

  const lines = [
    '@echo off',
    'setlocal',
    `title FleetChallan Direct Official Portal Auto-Pay - ${challanNo}`,
    'color 0B',
    'echo ========================================================================',
    'echo   FLEETCHALLAN - DIRECT OFFICIAL GOVERNMENT PORTAL AUTO-PAY LAUNCHER',
    'echo ========================================================================',
    `echo   Official Portal : ${safePortalName}`,
    `echo   Portal URL      : ${resolved.portalUrl}`,
    `echo   State           : ${safeStateName}`,
    `echo   Challan No.     : ${challanNo}`,
    `echo   Vehicle Reg No. : ${regNoCompact}`,
    `echo   Chassis Last 5  : ${chassisLast5 || 'Not recorded'}`,
    `echo   Engine Last 5   : ${engineLast5 || 'Not recorded'}`,
    `echo   Payable Amount  : INR ${amount}`,
    'echo ========================================================================',
    'echo.',
    `echo [1/3] Opening official portal: ${resolved.portalUrl}`,
    `start "" "${resolved.portalUrl}"`,
    'echo.',
    `echo [2/3] Challan Number "${challanNo}" has been COPIED to your clipboard!`,
    `<nul set /p="${challanNo}" | clip`,
    'echo       In the opened portal: Click Challan No. field, press Ctrl+V, solve Captcha, and click Get Detail / Pay Now.',
    'echo.',
    'echo   Press ENTER to copy Vehicle Reg. No. to clipboard instead (or close this window once paid)...',
    'pause >nul',
    `<nul set /p="${regNoCompact}" | clip`,
    `echo [COPIED] Vehicle Reg. No. "${regNoCompact}" is now in your clipboard (Ctrl+V).`,
    ...(chassisLast5
      ? [
          'echo   Press ENTER to copy Chassis Last 5 digits to clipboard...',
          'pause >nul',
          `<nul set /p="${chassisLast5}" | clip`,
          `echo [COPIED] Chassis Last 5 "${chassisLast5}" is now in your clipboard (Ctrl+V).`,
        ]
      : []),
    ...(engineLast5
      ? [
          'echo   Press ENTER to copy Engine Last 5 digits to clipboard...',
          'pause >nul',
          `<nul set /p="${engineLast5}" | clip`,
          `echo [COPIED] Engine Last 5 "${engineLast5}" is now in your clipboard (Ctrl+V).`,
        ]
      : []),
    'echo.',
    'echo [3/3] Complete payment on the official .gov.in portal and enter the UTR/GRN receipt in FleetChallan.',
    'pause',
    '',
  ];

  return {
    filename: `AutoPay-${challanNo || 'Challan'}.bat`,
    content: lines.join('\r\n'),
    portalName: resolved.portalName,
    portalUrl: resolved.portalUrl,
  };
}
