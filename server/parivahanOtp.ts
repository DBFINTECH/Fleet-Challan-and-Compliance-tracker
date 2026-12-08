import crypto from 'node:crypto';
import type { ChallanStatus, PortalId } from '../src/types/fleet.ts';

interface ParivahanSession {
  id: string;
  regNo: string;
  cookies: string;
  csrfToken: string;
  baseUrl: string;
  createdAt: number;
  otpRequested: boolean;
  last5?: string;
  idType?: 'chassis' | 'engine';
}

const SESSION_TTL_MS = 5 * 60 * 1000;
const MAX_SESSIONS = 200;
const sessions = new Map<string, ParivahanSession>();

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function pruneExpiredSessions() {
  const now = Date.now();
  for (const [key, session] of sessions.entries()) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      sessions.delete(key);
    }
  }
  if (sessions.size > MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (oldestKey) sessions.delete(oldestKey);
  }
}

function isSafeHttpsOrigin(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function resolveParivahanBaseUrl(): string {
  const relay = (process.env.PARIVAHAN_RELAY_URL || '').trim();
  if (relay && isSafeHttpsOrigin(relay)) {
    return relay.replace(/\/+$/, '');
  }
  return 'https://echallan.parivahan.gov.in';
}

function extractCookies(response: Response): string {
  const getSetCookie = (response.headers as unknown as { getSetCookie?: () => string[] })
    .getSetCookie;
  const rawList = typeof getSetCookie === 'function'
    ? getSetCookie.call(response.headers)
    : response.headers.get('set-cookie')
      ? [response.headers.get('set-cookie') as string]
      : [];

  return rawList
    .map((c) => c.split(';')[0]?.trim())
    .filter(Boolean)
    .join('; ');
}

function extractCsrfToken(html: string): string {
  const patterns = [
    /name=["']_token["'][^>]*value=["']([^"']+)["']/i,
    /name=["']csrf[_-]?token["'][^>]*value=["']([^"']+)["']/i,
    /meta[^>]*name=["']csrf-token["'][^>]*content=["']([^"']+)["']/i,
    /id=["']token["'][^>]*value=["']([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) return m[1];
  }
  return '';
}

function extractCaptchaUrl(html: string, baseUrl: string): string | null {
  const match = html.match(/<img[^>]*(?:id=["'][^"']*captcha[^"']*["']|src=["']([^"']*captcha[^"']*)["'])[^>]*>/i);
  if (!match) return null;
  const srcMatch = match[0].match(/src=["']([^"']+)["']/i);
  if (!srcMatch?.[1]) return null;
  const src = srcMatch[1];
  if (src.startsWith('data:image/')) return src;
  try {
    return new URL(src, baseUrl + '/').toString();
  } catch {
    return null;
  }
}

export async function startParivahanOtpSession(regNo: string): Promise<
  | {
      reachable: true;
      sessionId: string;
      captchaDataUrl: string | null;
      requiresCaptcha: boolean;
      provider: 'parivahan_direct' | 'otp_api';
    }
  | {
      reachable: false;
      reason: 'NIC_GEO_BLOCKED' | 'UPSTREAM_ERROR';
      message: string;
    }
> {
  pruneExpiredSessions();

  // If a licensed OTP-based e-Challan API is configured in server env, initialize an API session
  const otpApiUrl = process.env.ECHALLAN_OTP_API_URL?.trim();
  const otpApiKey = process.env.ECHALLAN_API_KEY?.trim();
  if (otpApiUrl && otpApiKey && isSafeHttpsOrigin(otpApiUrl)) {
    const sessionId = crypto.randomBytes(16).toString('hex');
    sessions.set(sessionId, {
      id: sessionId,
      regNo,
      cookies: '',
      csrfToken: '',
      baseUrl: otpApiUrl.replace(/\/+$/, ''),
      createdAt: Date.now(),
      otpRequested: false,
    });
    return {
      reachable: true,
      sessionId,
      captchaDataUrl: null,
      requiresCaptcha: false,
      provider: 'otp_api',
    };
  }

  const baseUrl = resolveParivahanBaseUrl();
  const pageUrl = `${baseUrl}/index/accused-challan`;

  try {
    const pageRes = await fetch(pageUrl, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-IN,en;q=0.9',
      },
      signal: AbortSignal.timeout(7000),
    });

    if (!pageRes.ok) {
      return {
        reachable: false,
        reason: 'NIC_GEO_BLOCKED',
        message: `Parivahan e-Challan returned HTTP ${pageRes.status} from this cloud server region. Use the Browser OTP Fetch below (from your Indian IP) to enter your OTP on Parivahan and paste the result directly into this vehicle.`,
      };
    }

    const html = await pageRes.text();
    const cookies = extractCookies(pageRes);
    const csrfToken = extractCsrfToken(html);
    let captchaDataUrl = extractCaptchaUrl(html, baseUrl);

    if (captchaDataUrl && !captchaDataUrl.startsWith('data:image/')) {
      const capRes = await fetch(captchaDataUrl, {
        headers: {
          'User-Agent': BROWSER_UA,
          Cookie: cookies,
          Referer: pageUrl,
        },
        signal: AbortSignal.timeout(6000),
      });
      if (capRes.ok) {
        const contentType = capRes.headers.get('content-type') || 'image/png';
        const buf = Buffer.from(await capRes.arrayBuffer());
        captchaDataUrl = `data:${contentType};base64,${buf.toString('base64')}`;
      } else {
        captchaDataUrl = null;
      }
    }

    const sessionId = crypto.randomBytes(16).toString('hex');
    sessions.set(sessionId, {
      id: sessionId,
      regNo,
      cookies,
      csrfToken,
      baseUrl,
      createdAt: Date.now(),
      otpRequested: false,
    });

    return {
      reachable: true,
      sessionId,
      captchaDataUrl,
      requiresCaptcha: Boolean(captchaDataUrl),
      provider: 'parivahan_direct',
    };
  } catch {
    return {
      reachable: false,
      reason: 'NIC_GEO_BLOCKED',
      message:
        'Parivahan e-Challan (NIC) blocks direct server connections from outside India (this preview server runs outside India). Open Parivahan directly in your browser below to enter your CAPTCHA & Mobile OTP, then paste the challan table to sync immediately—or configure an Indian PARIVAHAN_RELAY_URL / ECHALLAN_OTP_API_URL in server secrets.',
    };
  }
}

export async function requestParivahanOtp(input: {
  sessionId: string;
  regNo: string;
  last5: string;
  idType: 'chassis' | 'engine';
  captcha?: string;
}): Promise<{
  ok: boolean;
  maskedMobile?: string;
  message: string;
}> {
  pruneExpiredSessions();
  const session = sessions.get(input.sessionId);
  if (!session || session.regNo !== input.regNo) {
    return { ok: false, message: 'Session expired. Start a fresh Parivahan OTP session.' };
  }

  const otpApiUrl = process.env.ECHALLAN_OTP_API_URL?.trim();
  const otpApiKey = process.env.ECHALLAN_API_KEY?.trim();

  if (otpApiUrl && otpApiKey && isSafeHttpsOrigin(otpApiUrl)) {
    try {
      const res = await fetch(`${otpApiUrl.replace(/\/+$/, '')}/send-otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${otpApiKey}`,
        },
        body: JSON.stringify({
          rc_number: input.regNo.replace(/-/g, ''),
          last5: input.last5,
          id_type: input.idType,
        }),
        signal: AbortSignal.timeout(10000),
      });
      const json = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        return {
          ok: false,
          message: String(json.message || json.error || 'Unable to send OTP via API.'),
        };
      }
      session.otpRequested = true;
      session.last5 = input.last5;
      session.idType = input.idType;
      return {
        ok: true,
        maskedMobile: typeof json.masked_mobile === 'string' ? json.masked_mobile : undefined,
        message: 'OTP sent to the mobile number registered on Vahan RC.',
      };
    } catch {
      return { ok: false, message: 'Unable to reach OTP gateway right now.' };
    }
  }

  // Direct Parivahan / Indian relay OTP request
  try {
    const form = new URLSearchParams();
    form.set('vehicle_no', input.regNo.replace(/-/g, ''));
    if (input.idType === 'chassis') form.set('chasis_no', input.last5);
    else form.set('engine_no', input.last5);
    if (input.captcha) form.set('captcha', input.captcha.trim());
    if (session.csrfToken) form.set('_token', session.csrfToken);

    const res = await fetch(`${session.baseUrl}/index/send-otp`, {
      method: 'POST',
      headers: {
        'User-Agent': BROWSER_UA,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Cookie: session.cookies,
        Referer: `${session.baseUrl}/index/accused-challan`,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(10000),
    });

    const newCookies = extractCookies(res);
    if (newCookies) {
      session.cookies = [session.cookies, newCookies].filter(Boolean).join('; ');
    }

    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // Non-JSON response
    }

    if (!res.ok || parsed.status === false || parsed.error) {
      return {
        ok: false,
        message: String(
          parsed.message || parsed.error || 'Parivahan rejected CAPTCHA or vehicle details. Try again.',
        ),
      };
    }

    session.otpRequested = true;
    session.last5 = input.last5;
    session.idType = input.idType;
    return {
      ok: true,
      maskedMobile: typeof parsed.mobile === 'string' ? parsed.mobile : undefined,
      message: String(parsed.message || 'OTP sent to your Vahan-registered mobile number.'),
    };
  } catch {
    return {
      ok: false,
      message: 'Connection to Parivahan was interrupted. Complete OTP directly in your browser below.',
    };
  }
}

export interface FetchedOtpChallan {
  challanNo: string;
  portalId: PortalId;
  category: 'traffic' | 'rto' | 'overload' | 'court';
  offense: string;
  section: string;
  location: string;
  issuedDate: string;
  dueDate: string;
  amount: number;
  status: ChallanStatus;
}

export async function verifyParivahanOtpAndFetch(input: {
  sessionId: string;
  regNo: string;
  otp: string;
}): Promise<{
  ok: boolean;
  challans?: FetchedOtpChallan[];
  message: string;
}> {
  pruneExpiredSessions();
  const session = sessions.get(input.sessionId);
  if (!session || session.regNo !== input.regNo || !session.otpRequested) {
    return { ok: false, message: 'OTP session expired or not initialized. Request a new OTP.' };
  }

  const otpApiUrl = process.env.ECHALLAN_OTP_API_URL?.trim();
  const otpApiKey = process.env.ECHALLAN_API_KEY?.trim();

  const normalizeItems = (rawList: unknown[]): FetchedOtpChallan[] => {
    const todayIso = new Date().toISOString().slice(0, 10);
    return rawList
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .filter((item) => Boolean(item.challan_no || item.challan_number || item.challanNo))
      .map((item) => {
        const challanNo = String(item.challan_no || item.challan_number || item.challanNo)
          .trim()
          .toUpperCase()
          .slice(0, 40);
        const rawStatus = String(item.status || item.challan_status || '').toLowerCase();
        const status: ChallanStatus =
          rawStatus.includes('paid') || rawStatus.includes('disposed')
            ? 'paid'
            : rawStatus.includes('court')
              ? 'court'
              : 'unpaid';
        const rawDate = String(item.date || item.challan_date || item.challan_date_time || '');
        const issuedDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : todayIso;
        return {
          challanNo,
          portalId: status === 'court' ? 'virtual_courts' : 'parivahan_echallan',
          category: status === 'court' ? 'court' : 'traffic',
          offense: String(item.offence || item.offense_details || item.violation || 'Traffic / RTO Violation').slice(0, 220),
          section: String(item.act || item.section || 'MV Act').slice(0, 60),
          location: String(item.place || item.challan_place || item.area || '').slice(0, 140),
          issuedDate,
          dueDate: issuedDate,
          amount: Math.max(0, Math.round(Number(item.amount || item.fine_imposed || 0))),
          status,
        };
      });
  };

  try {
    let payload: Record<string, unknown> = {};

    if (otpApiUrl && otpApiKey && isSafeHttpsOrigin(otpApiUrl)) {
      const res = await fetch(`${otpApiUrl.replace(/\/+$/, '')}/verify-otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${otpApiKey}`,
        },
        body: JSON.stringify({
          rc_number: input.regNo.replace(/-/g, ''),
          otp: input.otp,
        }),
        signal: AbortSignal.timeout(12000),
      });
      payload = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        return {
          ok: false,
          message: String(payload.message || payload.error || 'Invalid OTP or verification failed.'),
        };
      }
    } else {
      const form = new URLSearchParams();
      form.set('otp', input.otp);
      form.set('vehicle_no', input.regNo.replace(/-/g, ''));
      if (session.csrfToken) form.set('_token', session.csrfToken);

      const res = await fetch(`${session.baseUrl}/index/verify-otp`, {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_UA,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Cookie: session.cookies,
          Referer: `${session.baseUrl}/index/accused-challan`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(12000),
      });
      payload = (await res.json()) as Record<string, unknown>;
      if (!res.ok || payload.status === false) {
        return {
          ok: false,
          message: String(payload.message || 'OTP verification failed on Parivahan.'),
        };
      }
    }

    sessions.delete(input.sessionId);
    const dataObj = (payload.data && typeof payload.data === 'object' ? payload.data : {}) as Record<string, unknown>;
    const rawList =
      (Array.isArray(payload.results) && payload.results) ||
      (Array.isArray(payload.challans) && payload.challans) ||
      (Array.isArray(dataObj.challans) && dataObj.challans) ||
      (Array.isArray(dataObj.challan_details) && dataObj.challan_details) ||
      [];

    const challans = normalizeItems(rawList);
    return {
      ok: true,
      challans,
      message:
        challans.length > 0
          ? `Fetched ${challans.length} live challan${challans.length > 1 ? 's' : ''} after OTP verification.`
          : 'OTP verified — 0 pending challans found on Parivahan.',
    };
  } catch {
    return {
      ok: false,
      message: 'Could not verify OTP with upstream portal.',
    };
  }
}
