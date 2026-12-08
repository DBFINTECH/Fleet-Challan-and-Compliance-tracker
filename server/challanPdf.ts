import type { ChallanRecord, PaymentTransaction, Vehicle } from '../src/types/fleet.ts';

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN_L = 44;
const MARGIN_R = 44;
const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R;

function toPdfAscii(input: string | number | null | undefined): string {
  return String(input ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[•·]/g, ' | ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePdfText(text: string): string {
  return toPdfAscii(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatInrAscii(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `Rs. ${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(safe)}`;
}

function formatDisplayDate(raw?: string | null): string {
  if (!raw || raw === '—') return '-';
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    const [yyyy, mm, dd] = raw.slice(0, 10).split('-');
    return `${dd}-${mm}-${yyyy}`;
  }
  return toPdfAscii(raw);
}

function last5(val?: string): string {
  const clean = (val || '').replace(/\s+/g, '').trim();
  if (!clean) return 'Not available';
  return clean.length <= 5 ? clean : clean.slice(-5);
}

function wrapText(raw: string, maxChars: number): string[] {
  const clean = toPdfAscii(raw);
  if (!clean) return ['-'];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        lines.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += maxChars) {
        lines.push(word.slice(i, i + maxChars));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : ['-'];
}

function sanitizeFilenamePart(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

export function safePdfFilename(prefix: string, identifier: string): string {
  return `${sanitizeFilenamePart(prefix, 'document')}-${sanitizeFilenamePart(identifier, 'record')}.pdf`;
}

class SimplePdfPage {
  private commands: string[] = [];

  rectFill(x: number, yFromTop: number, w: number, h: number, r: number, g: number, b: number) {
    const yPdf = PAGE_H - yFromTop - h;
    this.commands.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`);
    this.commands.push(`${x.toFixed(2)} ${yPdf.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }

  rectStroke(
    x: number,
    yFromTop: number,
    w: number,
    h: number,
    r = 0.85,
    g = 0.88,
    b = 0.91,
    lineWidth = 0.8,
  ) {
    const yPdf = PAGE_H - yFromTop - h;
    this.commands.push(`${lineWidth.toFixed(2)} w`);
    this.commands.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`);
    this.commands.push(`${x.toFixed(2)} ${yPdf.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
  }

  line(
    x1: number,
    y1FromTop: number,
    x2: number,
    y2FromTop: number,
    r = 0.88,
    g = 0.9,
    b = 0.93,
    lineWidth = 0.7,
  ) {
    const y1 = PAGE_H - y1FromTop;
    const y2 = PAGE_H - y2FromTop;
    this.commands.push(`${lineWidth.toFixed(2)} w`);
    this.commands.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`);
    this.commands.push(`${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  }

  text(
    str: string,
    x: number,
    yFromTop: number,
    opts: {
      font?: 'F1' | 'F2' | 'F3';
      size?: number;
      color?: [number, number, number];
    } = {},
  ) {
    const font = opts.font || 'F1';
    const size = opts.size || 10;
    const [r, g, b] = opts.color || [0.09, 0.13, 0.2];
    const yPdf = PAGE_H - yFromTop;
    this.commands.push('BT');
    this.commands.push(`/${font} ${size} Tf`);
    this.commands.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`);
    this.commands.push(`1 0 0 1 ${x.toFixed(2)} ${yPdf.toFixed(2)} Tm`);
    this.commands.push(`(${escapePdfText(str)}) Tj`);
    this.commands.push('ET');
  }

  buildStream(): string {
    return this.commands.join('\n') + '\n';
  }
}

function assembleSinglePagePdf(contentStream: string): Buffer {
  const streamBytes = Buffer.from(contentStream, 'latin1');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>\nendobj\n`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
    `7 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${contentStream}endstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  const chunks: Buffer[] = [Buffer.from(header, 'latin1')];
  const offsets: number[] = [0];
  let cursor = chunks[0].length;

  for (const obj of objects) {
    offsets.push(cursor);
    const buf = Buffer.from(obj, 'latin1');
    chunks.push(buf);
    cursor += buf.length;
  }

  const xrefOffset = cursor;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer =
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(Buffer.from(xref + trailer, 'latin1'));
  return Buffer.concat(chunks);
}

export function buildChallanSlipPdf(challan: ChallanRecord, vehicle?: Vehicle): Buffer {
  const page = new SimplePdfPage();
  const isPaid = challan.status === 'paid';
  const statusLabel =
    challan.status === 'paid'
      ? 'PAID / DISPOSED'
      : challan.status === 'court'
        ? 'FORWARDED TO VIRTUAL / REGULAR COURT'
        : challan.status === 'disputed'
          ? 'DISPUTED'
          : 'PENDING PAYMENT';

  // Top Header Band
  page.rectFill(0, 0, PAGE_W, 88, 0.08, 0.14, 0.27);
  page.text('FLEETCHALLAN', MARGIN_L, 34, { font: 'F2', size: 15, color: [1, 1, 1] });
  page.text(
    isPaid ? 'TRAFFIC & RTO CHALLAN PAYMENT RECEIPT' : 'TRAFFIC & RTO CHALLAN NOTICE / PAYMENT SLIP',
    MARGIN_L,
    54,
    { font: 'F1', size: 9.5, color: [0.82, 0.88, 0.96] },
  );
  page.text(`Generated: ${formatDisplayDate(new Date().toISOString())}`, MARGIN_L, 70, {
    font: 'F1',
    size: 8.5,
    color: [0.68, 0.76, 0.88],
  });

  // Right-side Amount Summary Box inside header
  page.rectFill(PAGE_W - MARGIN_R - 165, 18, 165, 52, 0.13, 0.22, 0.4);
  page.text(isPaid ? 'AMOUNT SETTLED' : 'FINE AMOUNT DUE', PAGE_W - MARGIN_R - 153, 35, {
    font: 'F1',
    size: 8,
    color: [0.78, 0.85, 0.96],
  });
  page.text(formatInrAscii(challan.amount), PAGE_W - MARGIN_R - 153, 56, {
    font: 'F3',
    size: 16,
    color: [1, 1, 1],
  });

  let y = 112;

  // Status Banner
  if (isPaid) {
    page.rectFill(MARGIN_L, y, CONTENT_W, 28, 0.92, 0.98, 0.95);
    page.rectStroke(MARGIN_L, y, CONTENT_W, 28, 0.68, 0.88, 0.78);
    page.text(`STATUS: ${statusLabel}`, MARGIN_L + 12, y + 18, {
      font: 'F2',
      size: 9.5,
      color: [0.06, 0.44, 0.28],
    });
  } else {
    page.rectFill(MARGIN_L, y, CONTENT_W, 28, 0.99, 0.95, 0.95);
    page.rectStroke(MARGIN_L, y, CONTENT_W, 28, 0.95, 0.78, 0.78);
    page.text(`STATUS: ${statusLabel}`, MARGIN_L + 12, y + 18, {
      font: 'F2',
      size: 9.5,
      color: [0.7, 0.12, 0.12],
    });
  }
  y += 46;

  // Section 1: Challan & Vehicle Details Grid
  page.text('CHALLAN & VEHICLE SUMMARY', MARGIN_L, y, {
    font: 'F2',
    size: 10,
    color: [0.08, 0.14, 0.27],
  });
  y += 8;
  page.line(MARGIN_L, y, PAGE_W - MARGIN_R, y);
  y += 18;

  const col1X = MARGIN_L;
  const col2X = MARGIN_L + 260;

  const drawField = (x: number, rowY: number, label: string, value: string, mono = false) => {
    page.text(label, x, rowY, { font: 'F1', size: 8, color: [0.42, 0.47, 0.54] });
    page.text(value || '-', x, rowY + 13, {
      font: mono ? 'F3' : 'F2',
      size: 10,
      color: [0.09, 0.13, 0.2],
    });
  };

  drawField(col1X, y, 'CHALLAN NUMBER', challan.challanNo, true);
  drawField(col2X, y, 'VEHICLE REGISTRATION NO.', challan.vehicleRegNo, true);
  y += 36;

  drawField(col1X, y, 'ISSUED DATE', formatDisplayDate(challan.issuedDate));
  drawField(col2X, y, isPaid ? 'PAID DATE' : 'DUE DATE', formatDisplayDate(isPaid ? challan.paidAt : challan.dueDate));
  y += 36;

  drawField(col1X, y, 'PORTAL / AUTHORITY', challan.portalName);
  drawField(col2X, y, 'STATE / CATEGORY', `${challan.state || '-'}  |  ${challan.category.toUpperCase()}`);
  y += 36;

  if (vehicle) {
    drawField(col1X, y, 'RTO OFFICE & MAKE', `${vehicle.rtoName} (${vehicle.make})`);
    drawField(
      col2X,
      y,
      'CHASSIS / ENGINE (LAST 5)',
      `CHS: ${last5(vehicle.chassisNo)}  |  ENG: ${last5(vehicle.engineNo)}`,
      true,
    );
    y += 36;
  }

  y += 8;

  // Section 2: Offense & Location
  page.text('OFFENSE & LOCATION DETAILS', MARGIN_L, y, {
    font: 'F2',
    size: 10,
    color: [0.08, 0.14, 0.27],
  });
  y += 8;
  page.line(MARGIN_L, y, PAGE_W - MARGIN_R, y);
  y += 18;

  page.text('VIOLATION DESCRIPTION', MARGIN_L, y, { font: 'F1', size: 8, color: [0.42, 0.47, 0.54] });
  y += 14;
  for (const line of wrapText(challan.offense, 82)) {
    page.text(line, MARGIN_L, y, { font: 'F2', size: 9.5, color: [0.09, 0.13, 0.2] });
    y += 14;
  }
  y += 8;

  drawField(col1X, y, 'MOTOR VEHICLES ACT / SECTION', challan.section || 'MV Act');
  y += 34;

  page.text('OFFENSE LOCATION / CHECKPOST', MARGIN_L, y, { font: 'F1', size: 8, color: [0.42, 0.47, 0.54] });
  y += 14;
  for (const line of wrapText(challan.location || challan.state, 82)) {
    page.text(line, MARGIN_L, y, { font: 'F1', size: 9.5, color: [0.16, 0.22, 0.3] });
    y += 14;
  }
  y += 16;

  // Section 3: Payment Settlement or Payment Portal Instructions
  const boxH = isPaid ? 114 : 132;
  page.rectFill(MARGIN_L, y, CONTENT_W, boxH, 0.97, 0.98, 0.99);
  page.rectStroke(MARGIN_L, y, CONTENT_W, boxH, 0.84, 0.87, 0.91);

  let boxY = y + 20;
  if (isPaid) {
    page.text('PAYMENT SETTLEMENT RECORD', MARGIN_L + 14, boxY, {
      font: 'F2',
      size: 10,
      color: [0.06, 0.44, 0.28],
    });
    boxY += 20;
    drawField(MARGIN_L + 14, boxY, 'PAYMENT MODE', challan.paymentMode || 'Official Government Portal');
    drawField(MARGIN_L + 265, boxY, 'UTR / GRN / RECEIPT REF', challan.paymentRef || 'Settled on Portal', true);
    boxY += 36;
    page.text(
      `Remarks: ${toPdfAscii(challan.remarks || 'Verified paid/disposed in FleetChallan ledger.')}`.slice(0, 92),
      MARGIN_L + 14,
      boxY + 4,
      { font: 'F1', size: 8.5, color: [0.32, 0.38, 0.46] },
    );
  } else {
    page.text('HOW TO PAY THIS CHALLAN ONLINE', MARGIN_L + 14, boxY, {
      font: 'F2',
      size: 10,
      color: [0.08, 0.14, 0.27],
    });
    boxY += 18;
    page.text('1. Visit official payment portal:', MARGIN_L + 14, boxY, {
      font: 'F1',
      size: 9,
      color: [0.22, 0.28, 0.36],
    });
    boxY += 14;
    page.text(challan.payUrl, MARGIN_L + 24, boxY, {
      font: 'F3',
      size: 8.5,
      color: [0.09, 0.26, 0.62],
    });
    boxY += 18;
    page.text(
      `2. Enter Challan No. ${challan.challanNo} or Vehicle Reg. ${challan.vehicleRegNo.replace(/-/g, '')}${vehicle?.chassisNo ? ` (Chassis last 5: ${last5(vehicle.chassisNo)})` : ''}.`,
      MARGIN_L + 14,
      boxY,
      { font: 'F1', size: 9, color: [0.22, 0.28, 0.36] },
    );
    boxY += 16;
    page.text(
      '3. Complete UPI / NetBanking treasury payment and record the GRN / UTR number in FleetChallan.',
      MARGIN_L + 14,
      boxY,
      { font: 'F1', size: 9, color: [0.22, 0.28, 0.36] },
    );
    if (challan.remarks) {
      boxY += 18;
      page.text(`Notes: ${toPdfAscii(challan.remarks).slice(0, 88)}`, MARGIN_L + 14, boxY, {
        font: 'F1',
        size: 8,
        color: [0.42, 0.47, 0.54],
      });
    }
  }

  // Footer
  page.line(MARGIN_L, PAGE_H - 54, PAGE_W - MARGIN_R, PAGE_H - 54);
  page.text(
    `FleetChallan Fleet Compliance System  |  Record ID: ${challan.id}  |  Source: ${challan.source}`,
    MARGIN_L,
    PAGE_H - 38,
    { font: 'F1', size: 8, color: [0.48, 0.53, 0.6] },
  );

  return assembleSinglePagePdf(page.buildStream());
}

export function buildPaymentReceiptPdf(
  tx: PaymentTransaction,
  matchedChallans: ChallanRecord[],
): Buffer {
  const page = new SimplePdfPage();

  // Header
  page.rectFill(0, 0, PAGE_W, 86, 0.06, 0.36, 0.24);
  page.text('FLEETCHALLAN PAYMENT RECEIPT', MARGIN_L, 34, { font: 'F2', size: 14, color: [1, 1, 1] });
  page.text(`Receipt No.: ${tx.receiptNo}  |  Paid On: ${formatDisplayDate(tx.paidAt)}`, MARGIN_L, 54, {
    font: 'F1',
    size: 9.5,
    color: [0.85, 0.96, 0.9],
  });

  page.rectFill(PAGE_W - MARGIN_R - 165, 18, 165, 50, 0.04, 0.27, 0.18);
  page.text('TOTAL PAID', PAGE_W - MARGIN_R - 153, 35, {
    font: 'F1',
    size: 8,
    color: [0.8, 0.94, 0.87],
  });
  page.text(formatInrAscii(tx.totalAmount), PAGE_W - MARGIN_R - 153, 54, {
    font: 'F3',
    size: 16,
    color: [1, 1, 1],
  });

  let y = 114;

  const drawField = (x: number, rowY: number, label: string, value: string, mono = false) => {
    page.text(label, x, rowY, { font: 'F1', size: 8, color: [0.42, 0.47, 0.54] });
    page.text(value || '-', x, rowY + 13, {
      font: mono ? 'F3' : 'F2',
      size: 10,
      color: [0.09, 0.13, 0.2],
    });
  };

  drawField(MARGIN_L, y, 'PAYMENT MODE', tx.mode);
  drawField(MARGIN_L + 260, y, 'UTR / GRN / PORTAL REF', tx.referenceNo, true);
  y += 38;
  drawField(MARGIN_L, y, 'PORTAL / AUTHORITY', tx.portalName);
  drawField(MARGIN_L + 260, y, 'VEHICLES COVERED', tx.vehicleRegNos.join(', '), true);
  y += 42;

  page.text(`SETTLED CHALLANS (${tx.challanNumbers.length})`, MARGIN_L, y, {
    font: 'F2',
    size: 10,
    color: [0.08, 0.14, 0.27],
  });
  y += 8;
  page.line(MARGIN_L, y, PAGE_W - MARGIN_R, y);
  y += 16;

  // Table header
  page.rectFill(MARGIN_L, y - 10, CONTENT_W, 20, 0.95, 0.96, 0.98);
  page.text('CHALLAN NO.', MARGIN_L + 6, y + 3, { font: 'F2', size: 8, color: [0.35, 0.4, 0.48] });
  page.text('VEHICLE', MARGIN_L + 165, y + 3, { font: 'F2', size: 8, color: [0.35, 0.4, 0.48] });
  page.text('OFFENSE', MARGIN_L + 255, y + 3, { font: 'F2', size: 8, color: [0.35, 0.4, 0.48] });
  page.text('AMOUNT', PAGE_W - MARGIN_R - 72, y + 3, { font: 'F2', size: 8, color: [0.35, 0.4, 0.48] });
  y += 22;

  const rowsToShow = tx.challanNumbers.slice(0, 18);
  for (const chNo of rowsToShow) {
    const record = matchedChallans.find((c) => c.challanNo === chNo);
    page.text(chNo.slice(0, 24), MARGIN_L + 6, y, { font: 'F3', size: 8.5 });
    page.text((record?.vehicleRegNo || tx.vehicleRegNos[0] || '-').slice(0, 15), MARGIN_L + 165, y, {
      font: 'F1',
      size: 8.5,
    });
    page.text(toPdfAscii(record?.offense || 'Settled Traffic / RTO Challan').slice(0, 32), MARGIN_L + 255, y, {
      font: 'F1',
      size: 8.5,
    });
    page.text(record ? formatInrAscii(record.amount) : '-', PAGE_W - MARGIN_R - 72, y, {
      font: 'F3',
      size: 8.5,
    });
    y += 18;
    page.line(MARGIN_L, y - 6, PAGE_W - MARGIN_R, y - 6, 0.92, 0.94, 0.96, 0.5);
  }

  if (tx.challanNumbers.length > rowsToShow.length) {
    page.text(
      `+ ${tx.challanNumbers.length - rowsToShow.length} additional challan(s) included in this batch settlement.`,
      MARGIN_L + 6,
      y + 4,
      { font: 'F1', size: 8.5, color: [0.42, 0.47, 0.54] },
    );
    y += 20;
  }

  y += 14;
  page.text(`Remarks: ${toPdfAscii(tx.remarks || 'Payment verified and recorded.')}`, MARGIN_L, y, {
    font: 'F1',
    size: 9,
    color: [0.3, 0.36, 0.44],
  });

  page.line(MARGIN_L, PAGE_H - 54, PAGE_W - MARGIN_R, PAGE_H - 54);
  page.text(
    `FleetChallan Fleet Compliance System  |  Transaction ID: ${tx.id}`,
    MARGIN_L,
    PAGE_H - 38,
    { font: 'F1', size: 8, color: [0.48, 0.53, 0.6] },
  );

  return assembleSinglePagePdf(page.buildStream());
}
