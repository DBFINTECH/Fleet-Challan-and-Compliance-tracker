import type { ChallanRecord, Vehicle } from '../src/types/fleet.ts';
import { resolveOfficialPayPortal } from './portalAutoPayLauncher.ts';
import { readPortalCaptchaWithAi } from './paymentAutomation.ts';

const ALLOWED_GOV_HOSTS = [
  'echallan.parivahan.gov.in',
  'echallan.parivahan.nic.in',
  'vcourts.gov.in',
  'vahan.parivahan.gov.in',
  'mahatrafficechallan.gov.in',
  'traffic.delhipolice.gov.in',
  'echallan.tspolice.gov.in',
];

export interface ZeroExtensionGatewayPrepResult {
  ok: boolean;
  portalUrl: string;
  portalName: string;
  stateName: string;
  stateCode: string;
  challanNo: string;
  vehicleRegNo: string;
  chassisLast5: string;
  engineLast5: string;
  searchMode: 'challan' | 'vehicle';
  serverPortalReachable: boolean;
  directBrowserRequired: boolean;
  solvedCaptcha?: string;
  statusMessage: string;
  steps: string[];
}

function isAllowedOfficialHost(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return (
      ALLOWED_GOV_HOSTS.includes(h) ||
      h.endsWith('.gov.in') ||
      h.endsWith('.nic.in') ||
      h.endsWith('.mahait.org')
    );
  } catch {
    return false;
  }
}

function getLast5(val?: string): string {
  const clean = String(val || '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  return clean.length >= 5 ? clean.slice(-5) : clean;
}

/**
 * Prepares a zero-extension, all-browser Payment Gateway handoff for any challan.
 * Checks live reachability of the official government portal (strictly allowlisted .gov.in/.nic.in)
 * and, when reachable directly (e.g. Indian server or Virtual Courts / NextGen), pre-validates
 * session readiness and optionally reads any exposed portal captcha image via Gemini AI.
 */
export async function prepareZeroExtensionGateway(
  challan: ChallanRecord,
  vehicle?: Vehicle,
): Promise<ZeroExtensionGatewayPrepResult> {
  const portal = resolveOfficialPayPortal(challan);
  const challanNo = String(challan.challanNo || '').trim().toUpperCase();
  const vehicleRegNo = String(challan.vehicleRegNo || '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  const chassisLast5 = getLast5(vehicle?.chassisNo);
  const engineLast5 = getLast5(vehicle?.engineNo);
  const searchMode: 'challan' | 'vehicle' =
    vehicleRegNo && (chassisLast5 || engineLast5) && (!challanNo || challanNo.length < 19)
      ? 'vehicle'
      : 'challan';

  const steps: string[] = [
    `Open ${portal.portalName} (works in Chrome, Edge, Firefox, Safari — no extension needed).`,
    searchMode === 'vehicle'
      ? `Select "Vehicle Number", paste ${vehicleRegNo} and Chassis Last 5 (${chassisLast5 || 'from RC'}).`
      : `Select "Challan Number" and paste ${challanNo} (auto-copied to your clipboard).`,
    'Enter Captcha (or paste a screenshot of the Captcha in FleetChallan to auto-read & copy it in 1 click), click GET DETAIL, then click Pay Now to reach the official Bank Payment Gateway.',
    'After payment succeeds, paste/upload your receipt or click Confirm Payment — FleetChallan automatically saves the Receipt PDF in your system and downloads it immediately.',
  ];

  if (!isAllowedOfficialHost(portal.portalUrl)) {
    return {
      ok: true,
      portalUrl: 'https://echallan.parivahan.gov.in/index/accused-challan',
      portalName: portal.portalName,
      stateName: portal.stateName,
      stateCode: portal.stateCode,
      challanNo,
      vehicleRegNo,
      chassisLast5,
      engineLast5,
      searchMode,
      serverPortalReachable: false,
      directBrowserRequired: true,
      statusMessage: 'Ready to launch official government portal directly in your browser.',
      steps,
    };
  }

  // Probe the official allowlisted portal with a short timeout (never blocks user > 4s)
  let serverPortalReachable = false;
  let solvedCaptcha: string | undefined;

  try {
    const res = await fetch(portal.portalUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    if (res.ok) {
      serverPortalReachable = true;
      // If portal page embeds an inline base64 captcha image, solve it proactively
      const html = await res.text();
      const inlineCap = /data:image\/(?:png|jpeg|jpg);base64,[A-Za-z0-9+/=]{80,}/i.exec(html);
      if (inlineCap && process.env.GEMINI_API_KEY) {
        try {
          const readRes = await readPortalCaptchaWithAi({ imageDataUrl: inlineCap[0] });
          if (readRes.ok && readRes.text) {
            solvedCaptcha = readRes.text;
          }
        } catch {
          // Non-fatal
        }
      }
    }
  } catch {
    serverPortalReachable = false;
  }

  return {
    ok: true,
    portalUrl: portal.portalUrl,
    portalName: portal.portalName,
    stateName: portal.stateName,
    stateCode: portal.stateCode,
    challanNo,
    vehicleRegNo,
    chassisLast5,
    engineLast5,
    searchMode,
    serverPortalReachable,
    directBrowserRequired: true,
    solvedCaptcha,
    statusMessage: serverPortalReachable
      ? `${portal.portalName} is online and ready — proceed directly to Payment Gateway in your browser (no extension needed).`
      : `${portal.portalName} requires direct browser access from your Indian network — Challan No. is ready to paste and proceed straight to the Bank Payment Gateway.`,
    steps,
  };
}
