import type { ChallanStatus, PortalId, RtoComplianceDates } from '../src/types/fleet.ts';
import {
  EchallanAppError,
  isSafePublicHttpsUrl,
  normalizeEchallanAppChallans,
  normalizeVahanVehicleResponse,
  validateNormalizedRcNo,
  type NormalizedEchallanAppItem,
  type NormalizedVahanVehicleInfo,
} from './echallanAppClient.ts';

export const DEFAULT_APISATHI_BASE_URL = 'https://apisathi.in';
export const DEFAULT_APISATHI_CHALLAN_PATH = '/gw/v1/rc-challan/';
export const DEFAULT_APISATHI_RC_PATH = '/gw/v1/vehicle-rc-v1/';
export const DEFAULT_APISATHI_GOODS_RC_PATH = '/gw/v1/goods-vehicle-rc-v1/';
export const APISATHI_TIMEOUT_MS = 45_000;

const API_SATHI_KEY_ENV_CANDIDATES = [
  'APISATHI_API_KEY',
  'API_SATHI_API_KEY',
  'API_SATHI_KEY',
  'APISATHI_KEY',
  'APISATHI_LIVE_KEY',
  'API_SATHI_LIVE_KEY',
  'APISATHI_TOKEN',
  'API_SATHI_TOKEN',
  'APISATHI_SECRET',
  'API_SATHI_SECRET',
  'SATHI_API_KEY',
  'SATHI_KEY',
  'APISATHI_TEST_KEY',
  'API_SATHI_TEST_KEY',
  'APISATHI_SANDBOX_KEY',
  'API_SATHI_SANDBOX_KEY',
  'VITE_APISATHI_API_KEY',
  'VITE_API_SATHI_API_KEY',
  'VITE_API_SATHI_KEY',
] as const;

const API_SATHI_BASE_URL_ENV_CANDIDATES = [
  'APISATHI_BASE_URL',
  'API_SATHI_BASE_URL',
  'APISATHI_URL',
  'API_SATHI_URL',
  'SATHI_BASE_URL',
] as const;

function sanitizeSecret(raw?: string): string {
  let val = (raw ?? '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function isPlaceholder(val: string): boolean {
  return (
    /^MY_[A-Z0-9_]+$/i.test(val) ||
    /^YOUR_[A-Z0-9_]+$/i.test(val) ||
    /^<[^>]+>$/.test(val)
  );
}

function sanitizeApiSathiKey(raw?: string): string {
  let val = sanitizeSecret(raw);
  val = val.replace(/^(?:API_?SATHI|SATHI)_[A-Z0-9_]*\s*=\s*/i, '');
  val = val.replace(/^X-API-Key\s*:\s*/i, '');
  val = val.replace(/^Authorization\s*:\s*/i, '');
  val = sanitizeSecret(val);
  if (!val || isPlaceholder(val)) return '';
  return val;
}

function pickEnvValue(candidates: readonly string[], regexFallback?: RegExp): string {
  for (const name of candidates) {
    const raw = process.env[name];
    if (typeof raw === 'string' && raw.trim()) {
      return raw;
    }
  }
  if (regexFallback) {
    for (const key of Object.keys(process.env)) {
      if (!regexFallback.test(key)) continue;
      const raw = process.env[key];
      if (typeof raw === 'string' && raw.trim()) {
        return raw;
      }
    }
  }
  return '';
}

export function resolveApiSathiApiKey(explicit?: string): string {
  if (explicit !== undefined) {
    return sanitizeApiSathiKey(explicit);
  }
  for (const name of API_SATHI_KEY_ENV_CANDIDATES) {
    const cleaned = sanitizeApiSathiKey(process.env[name]);
    if (cleaned) return cleaned;
  }
  // Fallback: match any case-insensitive SATHI key/token/secret env var
  for (const envName of Object.keys(process.env)) {
    if (!/sathi/i.test(envName)) continue;
    if (!/(key|token|secret)/i.test(envName)) continue;
    if (/(url|host|path|header|mode|env|timeout)/i.test(envName)) continue;
    const cleaned = sanitizeApiSathiKey(process.env[envName]);
    if (cleaned) return cleaned;
  }
  return '';
}

export function resolveApiSathiVltdPath(): string {
  const raw = pickEnvValue(
    ['APISATHI_VLTD_PATH', 'API_SATHI_VLTD_PATH'],
    /sathi.*vltd.*path/i,
  );
  const s = sanitizeSecret(raw);
  if (!s || isPlaceholder(s)) return '';
  return s.startsWith('/') ? s : `/${s}`;
}

function normalizeBaseUrl(raw?: string): string {
  let val = sanitizeSecret(raw);
  if (!val || isPlaceholder(val)) return DEFAULT_APISATHI_BASE_URL;
  val = val.replace(/^(?:API_?SATHI|SATHI)_[A-Z0-9_]*\s*=\s*/i, '');
  val = sanitizeSecret(val);
  if (!val || isPlaceholder(val)) return DEFAULT_APISATHI_BASE_URL;

  const mdLink = val.match(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/i);
  if (mdLink?.[1]) {
    val = mdLink[1].trim();
  }
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(val) && /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(val)) {
    val = `https://${val}`;
  }
  return val.replace(/\/+$/, '') || DEFAULT_APISATHI_BASE_URL;
}

function normalizePath(raw: string | undefined, fallback: string): string {
  const s = sanitizeSecret(raw);
  if (!s || isPlaceholder(s)) return fallback;
  return s.startsWith('/') ? s : `/${s}`;
}

export function resolveApiSathiBaseUrl(explicit?: string): string {
  const raw =
    explicit ??
    pickEnvValue(API_SATHI_BASE_URL_ENV_CANDIDATES, /sathi.*(?:base_)?url$/i);
  const candidate = normalizeBaseUrl(raw);
  if (!isSafePublicHttpsUrl(candidate)) {
    if (explicit !== undefined) {
      throw new EchallanAppError({
        code: 'INVALID_BASE_URL',
        message: 'APISATHI_BASE_URL must be a valid public HTTPS URL (e.g. https://apisathi.in).',
        httpStatus: 500,
      });
    }
    return DEFAULT_APISATHI_BASE_URL;
  }
  return candidate;
}

export function isApiSathiConfigured(): boolean {
  const key = resolveApiSathiApiKey();
  const candidate = resolveApiSathiBaseUrl();
  return Boolean(key && isSafePublicHttpsUrl(candidate));
}

export function getApiSathiStatus(): { configured: boolean; baseUrlHost: string } {
  const configured = isApiSathiConfigured();
  let baseUrlHost = new URL(DEFAULT_APISATHI_BASE_URL).host;
  try {
    baseUrlHost = new URL(resolveApiSathiBaseUrl()).host;
  } catch {
    // keep default host label
  }
  return { configured, baseUrlHost };
}

export interface ApiSathiClientOptions {
  apiKey?: string;
  baseUrl?: string;
  challanPath?: string;
  rcPath?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export class ApiSathiClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly challanPath: string;
  private readonly rcPath: string;
  private readonly goodsRcPath: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: ApiSathiClientOptions = {}) {
    this.apiKey = resolveApiSathiApiKey(options.apiKey);
    this.baseUrl = resolveApiSathiBaseUrl(options.baseUrl);
    const defaultChallanPath = this.isOfficialApiSathiInHost()
      ? DEFAULT_APISATHI_CHALLAN_PATH
      : '/api/v1/challan';
    const defaultRcPath = this.isOfficialApiSathiInHost()
      ? DEFAULT_APISATHI_RC_PATH
      : '/api/v1/rc';
    const defaultGoodsRcPath = this.isOfficialApiSathiInHost()
      ? DEFAULT_APISATHI_GOODS_RC_PATH
      : defaultRcPath;

    this.challanPath = normalizePath(
      options.challanPath ??
        pickEnvValue(['APISATHI_CHALLAN_PATH', 'API_SATHI_CHALLAN_PATH']),
      defaultChallanPath,
    );
    this.rcPath = normalizePath(
      options.rcPath ??
        pickEnvValue(['APISATHI_RC_PATH', 'API_SATHI_RC_PATH']),
      defaultRcPath,
    );
    this.goodsRcPath = normalizePath(
      pickEnvValue(['APISATHI_GOODS_RC_PATH', 'API_SATHI_GOODS_RC_PATH', 'APISATHI_PERMIT_PATH']),
      defaultGoodsRcPath,
    );
    this.timeoutMs = Math.max(10_000, options.timeoutMs ?? APISATHI_TIMEOUT_MS);
    this.fetchFn = options.fetchFn ?? fetch;
  }

  private isOfficialApiSathiInHost(): boolean {
    try {
      const host = new URL(this.baseUrl).hostname.toLowerCase();
      return host === 'apisathi.in' || host.endsWith('.apisathi.in');
    } catch {
      return true;
    }
  }

  private buildAuthHeaders(): Record<string, string> {
    const customHeader = sanitizeSecret(
      pickEnvValue(['APISATHI_API_HEADER', 'API_SATHI_API_HEADER']),
    );
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-API-Key': this.apiKey,
    };
    if (customHeader && customHeader.toLowerCase() === 'authorization') {
      headers.Authorization = this.apiKey.toLowerCase().startsWith('bearer ')
        ? this.apiKey
        : `Bearer ${this.apiKey}`;
    } else if (customHeader && /^[a-zA-Z0-9-]+$/.test(customHeader)) {
      headers[customHeader] = this.apiKey;
    } else if (!this.isOfficialApiSathiInHost()) {
      headers['x-api-key'] = this.apiKey;
      headers.Authorization = this.apiKey.toLowerCase().startsWith('bearer ')
        ? this.apiKey
        : `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  private async requestWithFallback(
    endpointPath: string,
    rcNo: string,
    refresh?: boolean,
    fallbackPaths: string[] = [],
  ): Promise<Record<string, unknown>> {
    if (!this.apiKey) {
      throw new EchallanAppError({
        code: 'API_KEY_NOT_CONFIGURED',
        message: 'APISATHI_API_KEY is not configured in Settings -> Secrets (or .env).',
        httpStatus: 503,
      });
    }

    const headers = this.buildAuthHeaders();
    const postBody: Record<string, unknown> = this.isOfficialApiSathiInHost()
      ? { rc_number: rcNo }
      : {
          rc_number: rcNo,
          rc_no: rcNo,
          vehicle_number: rcNo,
          registration_number: rcNo,
          ...(refresh !== undefined ? { refresh } : {}),
        };

    const candidatePaths = Array.from(new Set([endpointPath, ...fallbackPaths]));
    let response: Response | null = null;

    try {
      for (const pathCandidate of candidatePaths) {
        const postUrl = `${this.baseUrl}${pathCandidate}`;
        response = await this.fetchFn(postUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(postBody),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (response.status === 405) {
          const qs = new URLSearchParams({ rc_number: rcNo, rc_no: rcNo });
          if (refresh !== undefined) qs.set('refresh', refresh ? 'true' : 'false');
          response = await this.fetchFn(`${postUrl}?${qs.toString()}`, {
            method: 'GET',
            headers,
            signal: AbortSignal.timeout(this.timeoutMs),
          });
        }

        if (response.status !== 404) {
          break;
        }
      }
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new EchallanAppError({
        code: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: isTimeout
          ? 'API Sathi timed out waiting for Vahan/Parivahan. Please try again shortly.'
          : 'Unable to reach API Sathi right now. Please check APISATHI_BASE_URL or try eChallan.app.',
        httpStatus: isTimeout ? 504 : 503,
      });
    }

    if (!response) {
      throw new EchallanAppError({
        code: 'NETWORK_ERROR',
        message: 'Unable to reach API Sathi right now.',
        httpStatus: 503,
      });
    }

    const rawText = await response.text();
    let parsed: Record<string, unknown> | null = null;
    if (rawText) {
      try {
        const json = JSON.parse(rawText) as unknown;
        if (json && typeof json === 'object') {
          parsed = Array.isArray(json) ? { data: json } : (json as Record<string, unknown>);
        }
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const errObj =
        parsed && parsed.error && typeof parsed.error === 'object'
          ? (parsed.error as Record<string, unknown>)
          : null;
      const msg =
        (typeof errObj?.message === 'string' && errObj.message.trim()) ||
        (typeof parsed?.message === 'string' && parsed.message.trim()) ||
        (typeof parsed?.detail === 'string' && parsed.detail.trim()) ||
        (typeof parsed?.error === 'string' && parsed.error.trim()) ||
        `API Sathi returned HTTP ${response.status}.`;
      const lower = msg.toLowerCase();
      const isProviderOutage =
        response.status >= 500 ||
        lower.includes('temporarily unavailable') ||
        lower.includes('supplier account') ||
        lower.includes('wallet is not affected') ||
        lower.includes('not been charged');
      const isInsufficientBalance =
        !isProviderOutage &&
        (response.status === 402 ||
          lower.includes('insufficient balance') ||
          lower.includes('wallet balance is insufficient') ||
          lower.includes('insufficient wallet') ||
          lower.includes('insufficient credit') ||
          lower.includes('low balance'));

      const code = isProviderOutage
        ? 'PROVIDER_UNAVAILABLE'
        : isInsufficientBalance
          ? 'INSUFFICIENT_BALANCE'
          : response.status === 401
            ? 'INVALID_API_KEY'
            : response.status === 403
              ? 'FORBIDDEN'
              : response.status === 429
                ? 'RATE_LIMITED'
                : response.status === 404
                  ? 'NOT_FOUND'
                  : 'API_ERROR';
      throw new EchallanAppError({
        code,
        message: msg,
        httpStatus: response.status,
        rawBody: parsed ?? undefined,
      });
    }

    if (!parsed) {
      throw new EchallanAppError({
        code: 'UPSTREAM_ERROR',
        message: 'API Sathi returned a non-JSON response.',
        httpStatus: 502,
      });
    }

    // Handle API Sathi JSON-level error payloads that return HTTP 200 with wallet/error result_code
    const resultCode = parsed.result_code ?? parsed.resultCode ?? parsed.status_code;
    const apiMessage =
      (typeof parsed.message === 'string' && parsed.message.trim()) ||
      (typeof parsed.detail === 'string' && parsed.detail.trim()) ||
      '';
    const lowerMsg = apiMessage.toLowerCase();
    if (
      parsed.success === false ||
      parsed.status === false ||
      (typeof resultCode === 'number' && resultCode >= 400) ||
      lowerMsg.includes('wallet balance is insufficient') ||
      lowerMsg.includes('insufficient balance')
    ) {
      const code =
        lowerMsg.includes('wallet') || lowerMsg.includes('insufficient') || lowerMsg.includes('balance')
          ? 'INSUFFICIENT_BALANCE'
          : lowerMsg.includes('invalid api') || lowerMsg.includes('unauthorized')
            ? 'INVALID_API_KEY'
            : 'API_ERROR';
      throw new EchallanAppError({
        code,
        message: apiMessage || 'API Sathi returned an error response.',
        httpStatus: code === 'INSUFFICIENT_BALANCE' ? 402 : code === 'INVALID_API_KEY' ? 401 : 400,
        rawBody: parsed,
      });
    }

    return parsed;
  }

  public async getVehicleDetails(
    rawRcNo: string,
    refresh = true,
  ): Promise<NormalizedVahanVehicleInfo> {
    const validation = validateNormalizedRcNo(rawRcNo);
    if (!validation.valid) {
      throw new EchallanAppError({
        code: 'INVALID_INPUT',
        message: validation.error,
        httpStatus: 422,
      });
    }
    const fallbacks = this.isOfficialApiSathiInHost()
      ? ['/gw/v1/vehicle-rc-v2/', this.goodsRcPath, '/gw/v1/rc-advance/']
      : ['/gw/v1/vehicle-rc-v1/'];

    const raw = await this.requestWithFallback(this.rcPath, validation.rcNo, refresh, fallbacks);
    return normalizeVahanVehicleResponse(validation.rcNo, raw, 'api_sathi_vehicle_rc_v1');
  }

  public async getNationalPermitDetails(
    rawRcNo: string,
  ): Promise<NormalizedVahanVehicleInfo> {
    const validation = validateNormalizedRcNo(rawRcNo);
    if (!validation.valid) {
      throw new EchallanAppError({
        code: 'INVALID_INPUT',
        message: validation.error,
        httpStatus: 422,
      });
    }
    const raw = await this.requestWithFallback(
      this.rcPath,
      validation.rcNo,
      true,
      [this.goodsRcPath, '/gw/v1/vehicle-rc-v2/', '/gw/v1/rc-advance/'],
    );
    return normalizeVahanVehicleResponse(validation.rcNo, raw, 'api_sathi_vehicle_rc_v1');
  }

  public async checkVehicleChallans(
    rawRcNo: string,
    refresh = true,
  ): Promise<{
    rcNo: string;
    challans: NormalizedEchallanAppItem[];
    raw: Record<string, unknown>;
    storedSource: boolean;
    lastRefreshedAt: string | null;
    providerUnavailable: boolean;
    providerMessage: string | null;
  }> {
    const validation = validateNormalizedRcNo(rawRcNo);
    if (!validation.valid) {
      throw new EchallanAppError({
        code: 'INVALID_INPUT',
        message: validation.error,
        httpStatus: 422,
      });
    }

    const raw = await this.requestWithFallback(
      this.challanPath,
      validation.rcNo,
      refresh,
      this.isOfficialApiSathiInHost()
        ? ['/gw/v1/rc-challan-v2/', '/gw/v1/echallan/']
        : ['/gw/v1/rc-challan/'],
    );
    const challans = normalizeEchallanAppChallans(raw, validation.rcNo.slice(0, 2));
    return {
      rcNo: validation.rcNo,
      challans,
      raw,
      storedSource: false,
      lastRefreshedAt: new Date().toISOString(),
      providerUnavailable: false,
      providerMessage: null,
    };
  }
}

export type { ChallanStatus, PortalId, RtoComplianceDates };
