import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { PaymentMode } from '../src/types/fleet.ts';

const GEMINI_MODEL = 'gemini-4-hydrogen';
const GEMINI_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB decoded limit
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

export interface ParsedDataUrl {
  mimeType: string;
  base64: string;
  byteLength: number;
}

export interface CaptchaReadResult {
  ok: boolean;
  text: string;
  source: 'math' | 'gemini';
  confidence?: string;
  error?: string;
}

export interface ExtractedReceiptDetails {
  referenceNo: string;
  challanNo: string;
  vehicleRegNo: string;
  paidAmount: number | null;
  paidAt: string;
  mode: PaymentMode;
  portalName: string;
  status: 'paid' | 'pending' | 'failed' | 'unknown';
  remarks: string;
  source: 'gemini' | 'text-parser';
}

const VALID_MODES: PaymentMode[] = [
  'Parivahan e-Challan Gateway',
  'Virtual Court e-Pay',
  'State Traffic Portal Gateway',
  'Vahan RTO Portal',
  'UPI Direct QR / Link',
  'UPI / Bharat BillPay',
  'NEFT / RTGS Treasury',
  'Lok Adalat Settlement',
  'RTO Counter Cash/DD',
];

function createGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY in .env to enable AI captcha reading and receipt scanning.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

function formatFriendlyGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'AI service unavailable');
  const lower = raw.toLowerCase();
  if (lower.includes('gemini_api_key')) return raw;
  if (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return 'AI reader temporarily busy — click captcha refresh or enter manually';
  }
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return 'AI rate limit reached — try again in a few seconds';
  }
  if (lower.includes('403') || lower.includes('permission_denied') || lower.includes('api_key_invalid')) {
    return 'Invalid GEMINI_API_KEY in server secrets';
  }
  return raw.length > 140 ? `${raw.slice(0, 140)}...` : raw;
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('429') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('timeout')
  );
}

async function generateWithFallback(
  ai: GoogleGenAI,
  contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'],
  schemaConfig: Omit<
    NonNullable<Parameters<GoogleGenAI['models']['generateContent']>[0]['config']>,
    'thinkingConfig'
  >,
  options?: { fastFirst?: boolean },
) {
  const attempts: Array<{ model: string; thinkingLevel: ThinkingLevel; delayMs: number }> = options?.fastFirst
    ? [
        { model: GEMINI_FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 0 },
        { model: GEMINI_MODEL, thinkingLevel: ThinkingLevel.LOW, delayMs: 250 },
        { model: GEMINI_FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 700 },
      ]
    : [
        { model: GEMINI_MODEL, thinkingLevel: ThinkingLevel.LOW, delayMs: 0 },
        { model: GEMINI_FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 300 },
        { model: GEMINI_MODEL, thinkingLevel: ThinkingLevel.LOW, delayMs: 900 },
        { model: GEMINI_FALLBACK_MODEL, thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 1200 },
      ];

  let lastErr: unknown = null;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.delayMs));
    }
    try {
      return await ai.models.generateContent({
        model: attempt.model,
        contents,
        config: {
          ...schemaConfig,
          thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
        },
      });
    } catch (err) {
      lastErr = err;
      if (!isTransientGeminiError(err)) {
        break;
      }
    }
  }
  throw new Error(formatFriendlyGeminiError(lastErr));
}

export function parseDataUrlFile(dataUrl: string): ParsedDataUrl {
  const trimmed = String(dataUrl || '').trim();
  const match = /^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(trimmed);
  if (!match) {
    throw new Error('Invalid file format. Provide a valid base64 PNG, JPEG, WebP, or PDF data URL.');
  }
  const rawMime = match[1].toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error(`Unsupported file type "${mimeType}". Use PNG, JPEG, WebP, or PDF.`);
  }
  const base64 = match[2].replace(/\s+/g, '');
  const byteLength = Buffer.byteLength(base64, 'base64');
  if (byteLength < 16 || byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('File size must be between 16 bytes and 5 MB.');
  }
  return { mimeType, base64, byteLength };
}

/**
 * Evaluates simple plain-text arithmetic captcha expressions (e.g. "12 + 7 = ?", "18 - 4", "6 x 3").
 * Returns null if the string is not a safe simple arithmetic captcha.
 */
export function solveSimpleMathCaptcha(rawText: string): string | null {
  const clean = String(rawText || '')
    .replace(/[=?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const match = /^(\d{1,3})\s*([+\-xX*÷/])\s*(\d{1,3})$/.exec(clean);
  if (!match) return null;
  const a = Number(match[1]);
  const op = match[2];
  const b = Number(match[3]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (op === '+') return String(a + b);
  if (op === '-') return String(a - b);
  if (op === '*' || op === 'x' || op === 'X') return String(a * b);
  if ((op === '/' || op === '÷') && b !== 0 && a % b === 0) return String(a / b);
  return null;
}

export function sanitizeCaptchaAnswer(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, '')
    .replace(/[^A-Za-z0-9-]/g, '')
    .slice(0, 12);
}

/**
 * Reads an official portal CAPTCHA image (or evaluates a math prompt) for operator-assisted auto-filling.
 */
export async function readPortalCaptchaWithAi(params: {
  imageDataUrl?: string;
  mathText?: string;
}): Promise<CaptchaReadResult> {
  if (params.mathText) {
    const mathAnswer = solveSimpleMathCaptcha(params.mathText);
    if (mathAnswer !== null) {
      return {
        ok: true,
        text: mathAnswer,
        source: 'math',
        confidence: 'high',
      };
    }
  }

  if (!params.imageDataUrl) {
    return {
      ok: false,
      text: '',
      source: 'gemini',
      error: 'No captcha image or math prompt provided.',
    };
  }

  const parsed = parseDataUrlFile(params.imageDataUrl);
  if (!parsed.mimeType.startsWith('image/')) {
    return {
      ok: false,
      text: '',
      source: 'gemini',
      error: 'Captcha input must be an image.',
    };
  }

  const ai = createGeminiClient();
  const response = await generateWithFallback(
    ai,
    [
      {
        inlineData: {
          mimeType: parsed.mimeType,
          data: parsed.base64,
        },
      },
      'Read the exact security code / CAPTCHA shown in this Indian government e-Challan portal image (often white distorted letters/digits on a black speckled background, typically 5-6 characters). ' +
        'Ignore tiny background dots/noise. Preserve exact uppercase/lowercase letters and digits (distinguish 0 vs O, 1 vs l vs I, 5 vs S, 6 vs G, v vs V, w vs W carefully). Do not include spaces. ' +
        'If the image shows an arithmetic equation (e.g. "7 + 5 ="), return only the numeric answer in "text" and set isMath=true.',
    ],
    {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          text: {
            type: Type.STRING,
            description: 'Exact captcha characters with no spaces, or numeric answer if math captcha',
          },
          isMath: { type: Type.BOOLEAN },
          confidence: { type: Type.STRING, description: 'high, medium, or low' },
        },
        required: ['text'],
      },
    },
    { fastFirst: true },
  );

  const rawJson = (response.text || '').trim();
  let parsedOut: { text?: string; isMath?: boolean; confidence?: string } = {};
  try {
    parsedOut = JSON.parse(rawJson);
  } catch {
    parsedOut = { text: rawJson };
  }

  const rawText = String(parsedOut.text || '').trim();
  const maybeMath = solveSimpleMathCaptcha(rawText);
  const answer = maybeMath !== null ? maybeMath : sanitizeCaptchaAnswer(rawText);

  if (!answer || answer.length < 2) {
    return {
      ok: false,
      text: '',
      source: 'gemini',
      error: 'Could not clearly read the captcha image. Refresh captcha or enter manually.',
    };
  }

  return {
    ok: true,
    text: answer,
    source: 'gemini',
    confidence: parsedOut.confidence || 'medium',
  };
}

export function normalizePaymentMode(rawMode: string, contextText = ''): PaymentMode {
  const combined = `${rawMode || ''} ${contextText || ''}`.toLowerCase();
  const exact = VALID_MODES.find((m) => m.toLowerCase() === String(rawMode || '').trim().toLowerCase());
  if (exact) return exact;
  if (combined.includes('virtual court') || combined.includes('vcourts')) return 'Virtual Court e-Pay';
  if (combined.includes('lok adalat')) return 'Lok Adalat Settlement';
  if (combined.includes('mahatraffic') || combined.includes('tspolice') || combined.includes('delhipolice') || combined.includes('state traffic')) {
    return 'State Traffic Portal Gateway';
  }
  if (combined.includes('parivahan') || combined.includes('e-challan') || combined.includes('echallan')) {
    return 'Parivahan e-Challan Gateway';
  }
  if (/\bvahan\b/.test(combined)) return 'Vahan RTO Portal';
  if (combined.includes('neft') || combined.includes('rtgs') || combined.includes('treasury')) {
    return 'NEFT / RTGS Treasury';
  }
  if (combined.includes('upi') || combined.includes('bharat billpay') || combined.includes('gpay') || combined.includes('phonepe') || combined.includes('paytm')) {
    return 'UPI / Bharat BillPay';
  }
  return 'Parivahan e-Challan Gateway';
}

const REF_BAD_WORDS = new Set([
  'SUCCESS',
  'SUCCESSFUL',
  'PAID',
  'PENDING',
  'FAILED',
  'RECEIPT',
  'PAYMENT',
  'STATUS',
  'CHALLAN',
  'COMPLETED',
  'CONFIRMED',
  'PRINT',
  'DOWNLOAD',
  'DISPOSED',
  'AMOUNT',
  'NUMBER',
  'DETAILS',
]);

/**
 * Deterministic extractor for Indian e-Challan / Parivahan / Virtual Court / SBIePay / UPI receipt text.
 */
export function extractReceiptDetailsFromText(rawText: string): ExtractedReceiptDetails {
  const text = String(rawText || '').replace(/\r/g, '\n');
  const lower = text.toLowerCase();

  let status: ExtractedReceiptDetails['status'] = 'unknown';
  if (
    /payment\s*failed|transaction\s*failed|declined|cancelled|unsuccessful|rejected/i.test(text)
  ) {
    status = 'failed';
  } else if (
    /payment\s*success|transaction\s*success|challan\s*paid|successfully\s*paid|status\s*[:\-]?\s*(paid|success|disposed|settled)|e-?receipt|payment\s*receipt|grn\s*no|utr\s*no/i.test(
      text,
    )
  ) {
    status = 'paid';
  } else if (/pending|unpaid|processing/i.test(text)) {
    status = 'pending';
  }

  // Extract Challan Number
  let challanNo = '';
  const challanLabelMatch =
    /(?:challan\s*(?:no\.?|number|id)|notice\s*(?:no\.?|number))\s*[:#\-]?\s*([A-Z]{2}[A-Z0-9-]{6,26})/i.exec(
      text,
    );
  if (challanLabelMatch) {
    challanNo = challanLabelMatch[1].trim().toUpperCase();
  } else {
    const genericChallan = /\b((?:VC)?[A-Z]{2}\d{10,22})\b/.exec(text.toUpperCase());
    if (genericChallan) challanNo = genericChallan[1];
  }

  // Extract Vehicle Registration Number
  let vehicleRegNo = '';
  const vehMatch = /\b([A-Z]{2}[-\s]?\d{1,2}[-\s]?[A-Z]{1,3}[-\s]?\d{3,4})\b/.exec(
    text.toUpperCase(),
  );
  if (vehMatch) {
    vehicleRegNo = vehMatch[1].replace(/\s+/g, '-');
  }

  // Extract UTR / GRN / Receipt / Transaction ID / Bank Ref
  const refPatterns = [
    /(?:grn(?:\s*no\.?|\s*number)?|e-?grn)\s*[:#\-]?\s*([A-Z0-9/_-]{6,40})/i,
    /(?:utr(?:\s*no\.?|\s*number)?|rrn)\s*[:#\-]?\s*([A-Z0-9/_-]{6,40})/i,
    /(?:sbiepay\s*ref(?:erence)?(?:\s*id|\s*no\.?)?|bank\s*ref(?:erence)?(?:\s*no\.?|\s*id)?)\s*[:#\-]?\s*([A-Z0-9/_-]{6,40})/i,
    /(?:transaction\s*(?:id|no\.?|number|ref(?:erence)?)|txn\s*(?:id|no\.?|ref))\s*[:#\-]?\s*([A-Z0-9/_-]{6,40})/i,
    /(?:e-?receipt\s*(?:no\.?|number|id)|receipt\s*(?:no\.?|number|id)|payment\s*(?:id|ref(?:erence)?(?:\s*no\.?)?)|cin\s*(?:no\.?)?)\s*[:#\-]?\s*([A-Z0-9/_-]{6,40})/i,
  ];
  let referenceNo = '';
  for (const rx of refPatterns) {
    const m = rx.exec(text);
    if (m && m[1]) {
      const cand = m[1].trim().replace(/[.,;:]+$/, '');
      if (
        cand.length >= 6 &&
        /\d/.test(cand) &&
        !REF_BAD_WORDS.has(cand.toUpperCase()) &&
        cand.toUpperCase() !== challanNo
      ) {
        referenceNo = cand.slice(0, 56);
        break;
      }
    }
  }

  // Extract Paid Amount
  let paidAmount: number | null = null;
  const amountPatterns = [
    /(?:paid\s*amount|amount\s*paid|total\s*(?:amount|paid|fine)|challan\s*amount|fine\s*amount)\s*[:\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i,
    /(?:₹|inr\.?|rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i,
  ];
  for (const rx of amountPatterns) {
    const m = rx.exec(text);
    if (m && m[1]) {
      const n = Number(m[1].replace(/,/g, ''));
      if (Number.isFinite(n) && n > 0 && n <= 5_000_000) {
        paidAmount = Math.round(n);
        break;
      }
    }
  }

  // Extract Date if present (YYYY-MM-DD or DD-MM-YYYY / DD/MM/YYYY)
  let paidAt = '';
  const isoDate = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(text);
  const dmyDate = /\b(\d{2})[-/](\d{2})[-/](20\d{2})\b/.exec(text);
  if (isoDate) {
    paidAt = `${isoDate[1]}T12:00:00.000Z`;
  } else if (dmyDate) {
    paidAt = `${dmyDate[3]}-${dmyDate[2]}-${dmyDate[1]}T12:00:00.000Z`;
  }

  const portalName = lower.includes('virtual court') || lower.includes('vcourts')
    ? 'eCourts Virtual Court'
    : lower.includes('parivahan')
      ? 'MoRTH Parivahan e-Challan'
      : lower.includes('mahatraffic')
        ? 'Maharashtra Traffic Police'
        : 'Official Government Portal';

  return {
    referenceNo,
    challanNo,
    vehicleRegNo,
    paidAmount,
    paidAt,
    mode: normalizePaymentMode('', text),
    portalName,
    status,
    remarks: referenceNo
      ? `Auto-parsed official payment receipt (${referenceNo}).`
      : 'Parsed from official receipt text.',
    source: 'text-parser',
  };
}

/**
 * Parses an uploaded receipt screenshot/PDF or pasted receipt text using Gemini multimodal AI
 * with a deterministic regex fallback for text.
 */
export async function parsePaymentReceiptWithAi(params: {
  fileDataUrl?: string;
  receiptText?: string;
}): Promise<ExtractedReceiptDetails> {
  const receiptText = String(params.receiptText || '').trim();
  const hasFile = Boolean(params.fileDataUrl && params.fileDataUrl.trim());
  const textFallback = receiptText ? extractReceiptDetailsFromText(receiptText) : null;

  if (!hasFile && !receiptText) {
    throw new Error('Upload a payment receipt image/PDF or paste receipt text.');
  }

  // If only text was provided and GEMINI_API_KEY is missing, return deterministic parse cleanly
  if (!hasFile && !(process.env.GEMINI_API_KEY || '').trim() && textFallback) {
    return textFallback;
  }

  const ai = createGeminiClient();
  const parts: Array<string | { inlineData: { mimeType: string; data: string } }> = [];

  if (hasFile) {
    const parsed = parseDataUrlFile(params.fileDataUrl!);
    parts.push({
      inlineData: {
        mimeType: parsed.mimeType,
        data: parsed.base64,
      },
    });
  }

  if (receiptText) {
    parts.push(`Receipt Text:\n${receiptText.slice(0, 6000)}`);
  }

  parts.push(
    'Extract Indian e-Challan / Traffic / Virtual Court payment receipt details from this receipt. ' +
      'Identify the official payment reference number (GRN, UTR, Transaction ID, Bank Ref, SBIePay Ref, or Receipt No — NOT the Challan No), ' +
      'the Challan Number, Vehicle Registration Number, Paid Amount in INR (integer), Payment Date (YYYY-MM-DD), ' +
      'Payment Portal Name, Payment Mode, and whether payment status is paid, pending, failed, or unknown.',
  );

  const response = await generateWithFallback(ai, parts, {
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        referenceNo: {
          type: Type.STRING,
          description: 'GRN, UTR, Transaction ID, Bank Reference, or Receipt Number (not Challan No)',
        },
        challanNo: { type: Type.STRING, description: 'Challan or Notice Number if shown' },
        vehicleRegNo: { type: Type.STRING, description: 'Vehicle registration number if shown' },
        paidAmount: { type: Type.NUMBER, description: 'Paid amount in INR if shown' },
        paidDate: { type: Type.STRING, description: 'Payment date in YYYY-MM-DD format if shown' },
        portalName: { type: Type.STRING, description: 'Government portal or gateway name' },
        mode: {
          type: Type.STRING,
          description:
            'One of: Parivahan e-Challan Gateway, Virtual Court e-Pay, State Traffic Portal Gateway, Vahan RTO Portal, UPI / Bharat BillPay, NEFT / RTGS Treasury, Lok Adalat Settlement, RTO Counter Cash/DD',
        },
        status: {
          type: Type.STRING,
          description: 'paid, pending, failed, or unknown',
        },
      },
      required: ['status'],
    },
  });

  const rawJson = (response.text || '').trim();
  let parsedOut: Record<string, unknown> = {};
  try {
    parsedOut = JSON.parse(rawJson);
  } catch {
    if (textFallback) return textFallback;
    throw new Error('Could not parse structured receipt details from the uploaded file.');
  }

  const challanNo = String(parsedOut.challanNo || textFallback?.challanNo || '')
    .replace(/[^A-Za-z0-9-]/g, '')
    .toUpperCase()
    .slice(0, 40);

  let referenceNo = String(parsedOut.referenceNo || textFallback?.referenceNo || '')
    .trim()
    .replace(/\s+/g, '')
    .slice(0, 56);
  if (
    referenceNo.length < 3 ||
    REF_BAD_WORDS.has(referenceNo.toUpperCase()) ||
    (challanNo && referenceNo.toUpperCase() === challanNo)
  ) {
    referenceNo = textFallback?.referenceNo || '';
  }

  const rawAmt = Number(parsedOut.paidAmount);
  const paidAmount =
    Number.isFinite(rawAmt) && rawAmt > 0 && rawAmt <= 5_000_000
      ? Math.round(rawAmt)
      : textFallback?.paidAmount ?? null;

  const rawDate = String(parsedOut.paidDate || '').trim();
  const paidAt = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? `${rawDate}T12:00:00.000Z`
    : textFallback?.paidAt || '';

  const rawStatus = String(parsedOut.status || '').toLowerCase();
  const status: ExtractedReceiptDetails['status'] =
    rawStatus === 'paid' || rawStatus === 'success' || rawStatus === 'disposed'
      ? 'paid'
      : rawStatus === 'failed'
        ? 'failed'
        : rawStatus === 'pending'
          ? 'pending'
          : textFallback?.status || (referenceNo ? 'paid' : 'unknown');

  const portalName =
    String(parsedOut.portalName || textFallback?.portalName || 'Official Government Portal')
      .trim()
      .slice(0, 80);

  return {
    referenceNo,
    challanNo,
    vehicleRegNo: String(parsedOut.vehicleRegNo || textFallback?.vehicleRegNo || '')
      .trim()
      .toUpperCase()
      .slice(0, 20),
    paidAmount,
    paidAt,
    mode: normalizePaymentMode(String(parsedOut.mode || ''), `${portalName} ${receiptText}`),
    portalName,
    status,
    remarks: referenceNo
      ? `Auto-scanned official receipt (${referenceNo}) from ${portalName}.`
      : `Scanned receipt from ${portalName}.`,
    source: 'gemini',
  };
}
