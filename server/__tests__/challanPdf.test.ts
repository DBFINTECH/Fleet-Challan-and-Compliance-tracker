import assert from 'node:assert/strict';
import test from 'node:test';
import { buildChallanSlipPdf, buildPaymentReceiptPdf, safePdfFilename } from '../challanPdf.ts';
import type { ChallanRecord, PaymentTransaction, Vehicle } from '../../src/types/fleet.ts';

const sampleChallan: ChallanRecord = {
  id: 'chl-ec-test1',
  challanNo: 'UP230896241126143620',
  vehicleRegNo: 'MP-13-H-7199',
  portalId: 'up_transport',
  portalName: 'UP Transport',
  category: 'traffic',
  offense: 'Driver without seat belt (Test) \\ Special chars',
  section: 'MV Act Sec 194B',
  location: 'NH 34, Uttar Pradesh',
  state: 'UP',
  issuedDate: '2024-11-26',
  dueDate: '2024-12-26',
  amount: 1500,
  status: 'unpaid',
  payUrl: 'https://echallan.parivahan.gov.in/index/accused-challan',
  source: 'auto_sync',
};

const sampleVehicle: Vehicle = {
  sno: 1,
  regNo: 'MP-13-H-7199',
  yearMfg: 2022,
  chassisNo: 'MAT566217S1K29127',
  engineNo: 'B67B62320D14152K64519618',
  regDate: '12/05/2022',
  stateCode: 'MP',
  rtoCode: 'MP13',
  rtoName: 'Ujjain RTO',
  make: 'Tata Motors',
  lastCheckedAt: '2026-11-29T08:00:00.000Z',
  lastCheckedPortals: ['parivahan_echallan'],
  rto: {
    fitnessValidUpto: '2027-05-12',
    taxValidUpto: '2026-12-31',
    permitValidUpto: '2028-05-12',
    insuranceValidUpto: '2027-05-12',
    pucValidUpto: '2027-02-01',
  },
};

test('buildChallanSlipPdf generates valid PDF 1.4 buffer with escaped text and fine amount', () => {
  const buf = buildChallanSlipPdf(sampleChallan, sampleVehicle);
  const text = buf.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'), 'PDF should start with %PDF-1.4');
  assert.ok(text.trimEnd().endsWith('%%EOF'), 'PDF should end with %%EOF');
  assert.ok(text.includes('UP230896241126143620'));
  assert.ok(text.includes('Rs. 1,500'));
  assert.ok(text.includes('\\(Test\\)'));
  assert.ok(text.includes('\\\\'));
  assert.ok(text.includes('xref'));
});

test('buildPaymentReceiptPdf generates valid PDF 1.4 receipt and safePdfFilename sanitizes unsafe chars', () => {
  const tx: PaymentTransaction = {
    id: 'pay-test1',
    receiptNo: 'RCPT-2026-1041',
    challanIds: [sampleChallan.id],
    challanNumbers: [sampleChallan.challanNo],
    vehicleRegNos: [sampleChallan.vehicleRegNo],
    totalAmount: 1500,
    mode: 'UPI / Bharat BillPay',
    portalName: 'UP Transport',
    referenceNo: 'UTR202611290001',
    paidAt: '2026-11-29T08:15:00.000Z',
    remarks: 'Paid via company UPI',
  };

  const buf = buildPaymentReceiptPdf(tx, [sampleChallan]);
  const text = buf.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  assert.ok(text.includes('RCPT-2026-1041'));
  assert.ok(text.includes('UTR202611290001'));

  assert.equal(safePdfFilename('Challan', '../UP/1234\r\n'), 'Challan-UP_1234.pdf');
});
