import type { FetchProviderId, VltdStatusInfo } from '../src/types/fleet.ts';
import {
  EchallanAppClient,
  EchallanAppError,
  extractVltdFromPayload,
  isEchallanAppConfigured,
  isSafePublicHttpsUrl,
  validateNormalizedRcNo,
  type NormalizedVahanVehicleInfo,
} from './echallanAppClient.ts';
import {
  ApiSathiClient,
  isApiSathiConfigured,
  resolveApiSathiApiKey,
  resolveApiSathiBaseUrl,
  resolveApiSathiVltdPath,
} from './apiSathiClient.ts';

function sanitizeEnv(raw?: string): string {
  let val = (raw ?? '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  if (/^MY_[A-Z0-9_]+$/i.test(val) || /^YOUR_[A-Z0-9_]+$/i.test(val)) return '';
  return val;
}

export function isDedicatedVltdApiConfigured(): boolean {
  const url = sanitizeEnv(process.env.VLTD_API_URL);
  return Boolean(url && isSafePublicHttpsUrl(url));
}

export interface VltdPortalFetchResult {
  rcNo: string;
  vltd: VltdStatusInfo;
  foundInPortal: boolean;
  providerUsed: string;
  vehicleInfo?: NormalizedVahanVehicleInfo;
}

async function queryDedicatedVltdApi(rcNo: string): Promise<VltdStatusInfo | null> {
  const rawUrl = sanitizeEnv(process.env.VLTD_API_URL);
  if (!rawUrl || !isSafePublicHttpsUrl(rawUrl)) return null;

  const apiKey = sanitizeEnv(process.env.VLTD_API_KEY);
  const customHeader = sanitizeEnv(process.env.VLTD_API_HEADER);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers['X-API-Key'] = apiKey;
    if (customHeader && customHeader.toLowerCase() === 'authorization') {
      headers.Authorization = apiKey.toLowerCase().startsWith('bearer ') ? apiKey : `Bearer ${apiKey}`;
    } else if (customHeader && /^[a-zA-Z0-9-]+$/.test(customHeader)) {
      headers[customHeader] = apiKey;
    }
  }

  const endpoint = rawUrl.replace(/\/+$/, '');
  let res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      rc_no: rcNo,
      rc_number: rcNo,
      vehicle_number: rcNo,
      registration_number: rcNo,
    }),
    signal: AbortSignal.timeout(20_000),
  });

  if (res.status === 405 || res.status === 404) {
    const qs = new URLSearchParams({ rc_no: rcNo, rc_number: rcNo, vehicle_number: rcNo });
    res = await fetch(`${endpoint}?${qs.toString()}`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(20_000),
    });
  }

  if (!res.ok) {
    throw new EchallanAppError({
      code: res.status === 401 ? 'INVALID_API_KEY' : res.status === 402 ? 'INSUFFICIENT_BALANCE' : 'VLTD_API_ERROR',
      message: `VLTD portal API returned HTTP ${res.status}.`,
      httpStatus: res.status,
    });
  }

  const text = await res.text();
  if (!text) return null;
  let parsed: Record<string, unknown> | null = null;
  try {
    const json = JSON.parse(text) as unknown;
    if (json && typeof json === 'object') {
      parsed = Array.isArray(json) ? { data: json } : (json as Record<string, unknown>);
    }
  } catch {
    return null;
  }
  if (!parsed) return null;
  return extractVltdFromPayload(parsed, 'vltd_portal_api') || null;
}

async function queryApiSathiVltdPath(rcNo: string): Promise<VltdStatusInfo | null> {
  const vltdPath = resolveApiSathiVltdPath();
  if (!vltdPath || !isApiSathiConfigured()) return null;

  const baseUrl = resolveApiSathiBaseUrl();
  const cleanPath = vltdPath.startsWith('/') ? vltdPath : `/${vltdPath}`;
  const fullUrl = `${baseUrl}${cleanPath}`;
  if (!isSafePublicHttpsUrl(fullUrl)) return null;

  const apiKey = resolveApiSathiApiKey();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-API-Key': apiKey,
  };

  let res = await fetch(fullUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ rc_number: rcNo, rc_no: rcNo, vehicle_number: rcNo }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 405 || res.status === 404) {
    const qs = new URLSearchParams({ rc_number: rcNo, rc_no: rcNo });
    res = await fetch(`${fullUrl}?${qs.toString()}`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(20_000),
    });
  }
  if (!res.ok) return null;
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!json || typeof json !== 'object') return null;
  return extractVltdFromPayload(json, 'api_sathi_vltd') || null;
}

/**
 * Auto-fetches AIS-140 VLTD status from:
 *   1) Dedicated VLTD_API_URL (if configured in server secrets)
 *   2) API Sathi VLTD path (if provider === 'api_sathi' and APISATHI_VLTD_PATH set)
 *   3) Active Vahan RC portal provider (eChallan.app /vahanfin/vehicle or API Sathi RC)
 */
export async function fetchVltdStatusFromPortal(
  rawRcNo: string,
  options: {
    provider: FetchProviderId;
    refresh?: boolean;
  },
): Promise<VltdPortalFetchResult> {
  const validation = validateNormalizedRcNo(rawRcNo);
  if (!validation.valid) {
    throw new EchallanAppError({
      code: 'INVALID_INPUT',
      message: validation.error,
      httpStatus: 422,
    });
  }

  const nowIso = new Date().toISOString();

  // 1. Dedicated VLTD API (state / AIS-140 vendor backend)
  if (isDedicatedVltdApiConfigured()) {
    const dedicated = await queryDedicatedVltdApi(validation.rcNo);
    if (dedicated) {
      return {
        rcNo: validation.rcNo,
        vltd: dedicated,
        foundInPortal: true,
        providerUsed: 'vltd_portal_api',
      };
    }
  }

  // 2. API Sathi dedicated VLTD route if configured
  if (options.provider === 'api_sathi' && resolveApiSathiVltdPath()) {
    const apiSathiVltd = await queryApiSathiVltdPath(validation.rcNo);
    if (apiSathiVltd) {
      return {
        rcNo: validation.rcNo,
        vltd: apiSathiVltd,
        foundInPortal: true,
        providerUsed: 'api_sathi',
      };
    }
  }

  // 3. Active Vahan RC provider (eChallan.app or API Sathi)
  if (options.provider === 'api_sathi') {
    if (!isApiSathiConfigured()) {
      throw new EchallanAppError({
        code: 'API_KEY_NOT_CONFIGURED',
        message: 'APISATHI_API_KEY is not configured in Settings -> Secrets. Add it or switch provider to eChallan.app.',
        httpStatus: 503,
      });
    }
    const client = new ApiSathiClient();
    const info = await client.getVehicleDetails(validation.rcNo, options.refresh ?? true);
    if (info.vltd) {
      return {
        rcNo: validation.rcNo,
        vltd: { ...info.vltd, source: 'api_sathi', checkedAt: nowIso },
        foundInPortal: true,
        providerUsed: 'api_sathi',
        vehicleInfo: info,
      };
    }
    return {
      rcNo: validation.rcNo,
      vltd: {
        status: 'not_available',
        source: 'api_sathi',
        checkedAt: nowIso,
        rawStatus: 'Not returned by API Sathi RC — verify on Vahan VLTD Portal',
      },
      foundInPortal: false,
      providerUsed: 'api_sathi',
      vehicleInfo: info,
    };
  }

  if (!isEchallanAppConfigured()) {
    throw new EchallanAppError({
      code: 'API_KEY_NOT_CONFIGURED',
      message: 'ECHALLAN_API_KEY is not configured in Settings -> Secrets. Add it or configure VLTD_API_URL.',
      httpStatus: 503,
    });
  }

  const client = new EchallanAppClient();
  const info = await client.getVehicleDetails(validation.rcNo, options.refresh ?? false);
  if (info.vltd) {
    return {
      rcNo: validation.rcNo,
      vltd: { ...info.vltd, source: 'echallan_app', checkedAt: nowIso },
      foundInPortal: true,
      providerUsed: 'echallan_app',
      vehicleInfo: info,
    };
  }

  return {
    rcNo: validation.rcNo,
    vltd: {
      status: 'not_available',
      source: 'echallan_app',
      checkedAt: nowIso,
      rawStatus: 'Not returned by Vahan RC API — verify on Vahan VLTD Portal',
    },
    foundInPortal: false,
    providerUsed: 'echallan_app',
    vehicleInfo: info,
  };
}
