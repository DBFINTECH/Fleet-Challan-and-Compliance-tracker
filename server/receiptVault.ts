import fs from 'node:fs';
import path from 'node:path';
import type {
  ChallanRecord,
  PaymentTransaction,
} from '../src/types/fleet.ts';
import { buildPaymentReceiptPdf } from './challanPdf.ts';
import { parseDataUrlFile } from './paymentAutomation.ts';

export const RECEIPTS_DIR = path.resolve(process.cwd(), 'data', 'receipts');

export interface SavedReceiptFileInfo {
  filename: string;
  relativePath: string;
  byteSize: number;
  mimeType: string;
  savedAt: string;
}

function ensureReceiptsDir(): void {
  fs.mkdirSync(RECEIPTS_DIR, { recursive: true });
}

function sanitizeReceiptFilename(name: string, ext: string): string {
  const cleanExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'pdf';
  const base = String(name || 'Receipt')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 72) || 'Receipt';
  return `${base}.${cleanExt}`;
}

export function resolveSafeReceiptPath(filename: string): string {
  const raw = String(filename || '').trim();
  if (!raw || raw.includes('/') || raw.includes('\\') || raw.includes('..')) {
    throw new Error('Invalid receipt filename.');
  }
  const base = path.basename(raw);
  if (!base || base === '.' || base === '..' || !/^[A-Za-z0-9._-]+$/.test(base)) {
    throw new Error('Invalid receipt filename.');
  }
  const resolved = path.resolve(RECEIPTS_DIR, base);
  if (!resolved.startsWith(RECEIPTS_DIR + path.sep)) {
    throw new Error('Access denied: path outside receipts vault.');
  }
  return resolved;
}

export function getReceiptMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'application/octet-stream';
}

/**
 * Generates and permanently saves the FleetChallan Payment Receipt PDF into data/receipts/.
 */
export function saveGeneratedReceiptPdf(
  transaction: PaymentTransaction,
  challans: ChallanRecord[],
): SavedReceiptFileInfo {
  ensureReceiptsDir();
  const pdfBuffer = buildPaymentReceiptPdf(transaction, challans);
  const regPart = transaction.vehicleRegNos[0] || 'Fleet';
  const filename = sanitizeReceiptFilename(`Receipt-${transaction.receiptNo}-${regPart}`, 'pdf');
  const fullPath = resolveSafeReceiptPath(filename);
  fs.writeFileSync(fullPath, pdfBuffer);
  return {
    filename,
    relativePath: `data/receipts/${filename}`,
    byteSize: pdfBuffer.length,
    mimeType: 'application/pdf',
    savedAt: new Date().toISOString(),
  };
}

/**
 * Validates and permanently saves an uploaded official government receipt (PDF/PNG/JPG/WebP)
 * into data/receipts/ with strict MIME allowlist and path confinement.
 */
export function saveOriginalUploadedReceipt(
  transaction: PaymentTransaction,
  fileDataUrl: string,
): SavedReceiptFileInfo {
  ensureReceiptsDir();
  const parsed = parseDataUrlFile(fileDataUrl);
  const extMap: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
  };
  const ext = extMap[parsed.mimeType] || 'bin';
  const regPart = transaction.vehicleRegNos[0] || 'Fleet';
  const filename = sanitizeReceiptFilename(`GovtReceipt-${transaction.receiptNo}-${regPart}`, ext);
  const fullPath = resolveSafeReceiptPath(filename);
  const buf = Buffer.from(parsed.base64, 'base64');
  fs.writeFileSync(fullPath, buf);
  return {
    filename,
    relativePath: `data/receipts/${filename}`,
    byteSize: buf.length,
    mimeType: parsed.mimeType,
    savedAt: new Date().toISOString(),
  };
}

export function readSavedReceiptBuffer(filename: string): {
  buffer: Buffer;
  filename: string;
  mimeType: string;
} | null {
  try {
    const fullPath = resolveSafeReceiptPath(filename);
    if (!fs.existsSync(fullPath)) return null;
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) return null;
    return {
      buffer: fs.readFileSync(fullPath),
      filename: path.basename(fullPath),
      mimeType: getReceiptMimeType(fullPath),
    };
  } catch {
    return null;
  }
}

export function listSavedReceiptFiles(): SavedReceiptFileInfo[] {
  try {
    ensureReceiptsDir();
    const entries = fs.readdirSync(RECEIPTS_DIR, { withFileTypes: true });
    const files: SavedReceiptFileInfo[] = [];
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      if (!/^[A-Za-z0-9._-]+$/.test(ent.name)) continue;
      const fullPath = resolveSafeReceiptPath(ent.name);
      const stat = fs.statSync(fullPath);
      files.push({
        filename: ent.name,
        relativePath: `data/receipts/${ent.name}`,
        byteSize: stat.size,
        mimeType: getReceiptMimeType(ent.name),
        savedAt: stat.mtime.toISOString(),
      });
    }
    return files.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  } catch {
    return [];
  }
}
