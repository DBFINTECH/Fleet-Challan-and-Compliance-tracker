import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EchallanAppClient,
  EchallanAppError,
  extractNationalPermitFromPayload,
  extractVltdFromPayload,
  normalizeRcNo,
  normalizeVahanVehicleResponse,
  validateNormalizedRcNo,
} from '../echallanAppClient.ts';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('normalizeRcNo strips spaces/hyphens/symbols and uppercases RC numbers', () => {
  assert.equal(normalizeRcNo('mp-13 h 7199!'), 'MP13H7199');
  assert.equal(normalizeRcNo('  hr 26-bx-1334 '), 'HR26BX1334');

  const valid = validateNormalizedRcNo('hr-26 bx 1334');
  assert.equal(valid.valid, true);
  if (valid.valid) {
    assert.equal(valid.rcNo, 'HR26BX1334');
  }

  const invalid = validateNormalizedRcNo('1234');
  assert.equal(invalid.valid, false);
});

test('getVehicleDetails calls GET /vahanfin/vehicle?rc_no=...&refresh=false with X-API-Key header', async () => {
  let seenUrl = '';
  let seenMethod = '';
  let seenHeaderKey = '';

  const mockFetch: typeof fetch = async (input, init) => {
    seenUrl = String(input);
    seenMethod = String(init?.method || 'GET');
    const headers = init?.headers as Record<string, string>;
    seenHeaderKey = headers['X-API-Key'];
    return jsonResponse(200, {
      status: true,
      data: {
        rc_no: 'HR26BX1334',
        maker_model: 'ASHOK LEYLAND 4825',
        reg_date: '15-03-2023',
        fit_upto: '14-03-2027',
        tax_upto: '31-12-2026',
        insurance_upto: '10-08-2027',
        pucc_upto: '20-02-2027',
      },
    });
  };

  const client = new EchallanAppClient({
    apiKey: 'mock_test_key_only',
    baseUrl: 'https://api.echallan.app',
    fetchFn: mockFetch,
  });

  const info = await client.getVehicleDetails('hr-26 bx 1334', false);
  assert.equal(seenMethod, 'GET');
  assert.equal(seenUrl, 'https://api.echallan.app/vahanfin/vehicle?rc_no=HR26BX1334&refresh=false');
  assert.equal(seenHeaderKey, 'mock_test_key_only');
  assert.equal(info.rcNo, 'HR26BX1334');
  assert.equal(info.make, 'ASHOK LEYLAND 4825');
  assert.equal(info.rtoPatch.fitnessValidUpto, '2027-03-14');
  assert.equal(info.rtoPatch.taxValidUpto, '2026-12-31');
});

test('checkVehicleChallans calls GET /vahanfin/echallan?rc_no=... and normalizes challans', async () => {
  let seenUrl = '';
  let seenHeaderKey = '';

  const mockFetch: typeof fetch = async (input, init) => {
    seenUrl = String(input);
    const headers = init?.headers as Record<string, string>;
    seenHeaderKey = headers['X-API-Key'];
    return jsonResponse(200, {
      VRN: 'MP13H7199',
      challans: [
        {
          challan_no: 'UP230896241126143620',
          challan_date_time: '26-11-2024 14:36:20',
          fine_imposed: '500',
          challan_status: 'Pending',
          department: 'Traffic',
          offence_details: [{ act: '177', name: 'violation of parking rules.' }],
          challan_place: 'NH 34, Uttar Pradesh',
          state_code: 'UP',
          court_name: null,
        },
        {
          challan_no: 'UP512250106150510',
          challan_date_time: '06-01-2025 15:05:10',
          fine_imposed: '2000',
          challan_status: 'Pending',
          department: 'Transport',
          offence_details: [{ act: '194', name: 'Overloading' }],
          challan_place: 'Moradabad, UP',
          state_code: 'UP',
          court_name: 'CJM COURT UP21',
        },
      ],
    });
  };

  const client = new EchallanAppClient({
    apiKey: 'mock_test_key_only',
    baseUrl: 'https://api.echallan.app',
    fetchFn: mockFetch,
  });

  const res = await client.checkVehicleChallans('MP-13-H-7199');
  assert.equal(seenUrl, 'https://api.echallan.app/vahanfin/echallan?rc_no=MP13H7199');
  assert.equal(seenHeaderKey, 'mock_test_key_only');
  assert.equal(res.rcNo, 'MP13H7199');
  assert.equal(res.challans.length, 2);
  assert.equal(res.challans[0].challanNo, 'UP230896241126143620');
  assert.equal(res.challans[0].amount, 500);
  assert.equal(res.challans[0].offense, 'violation of parking rules.');
  assert.equal(res.challans[0].section, 'MV Act Sec 177');
  assert.equal(res.challans[0].status, 'unpaid');
  assert.equal(res.challans[1].status, 'court');
  assert.equal(res.challans[1].issuedDate, '2025-01-06');
});

test('EchallanAppClient classifies 401, 402, and missing key cleanly', async () => {
  const noKeyClient = new EchallanAppClient({
    apiKey: '',
    baseUrl: 'https://api.echallan.app',
  });
  await assert.rejects(
    () => noKeyClient.checkVehicleChallans('HR26BX1334'),
    (err: unknown) =>
      err instanceof EchallanAppError &&
      err.code === 'API_KEY_NOT_CONFIGURED' &&
      err.httpStatus === 503,
  );

  const client402 = new EchallanAppClient({
    apiKey: 'mock_key',
    baseUrl: 'https://api.echallan.app',
    fetchFn: async () => jsonResponse(402, { message: 'Insufficient credits' }),
  });
  await assert.rejects(
    () => client402.checkVehicleChallans('HR26BX1334'),
    (err: unknown) =>
      err instanceof EchallanAppError &&
      err.code === 'INSUFFICIENT_BALANCE' &&
      err.httpStatus === 402 &&
      err.isAdminAlert === true,
  );

  const client401 = new EchallanAppClient({
    apiKey: 'mock_key',
    baseUrl: 'https://api.echallan.app',
    fetchFn: async () => jsonResponse(401, { message: 'Invalid API key' }),
  });
  await assert.rejects(
    () => client401.getVehicleDetails('HR26BX1334'),
    (err: unknown) =>
      err instanceof EchallanAppError &&
      err.code === 'INVALID_API_KEY' &&
      err.httpStatus === 401 &&
      err.isAdminAlert === true,
  );
});

test('checkVehicleChallans distinguishes Unpaid vs Disposed/Paid, extracts receipt_no & stored_source metadata', async () => {
  const mockFetch: typeof fetch = async () =>
    jsonResponse(200, {
      VRN: 'MP13ZX7099',
      stored_source: true,
      last_refreshed_at: '2026-11-29T08:14:47.116Z',
      challans: [
        {
          challan_no: 'UP999000111222',
          challan_date_time: '12-11-2026 10:15:00',
          fine_imposed: '1000',
          challan_status: 'Unpaid',
          department: 'Traffic',
          challan_place: 'Agra, UP',
          state_code: 'UP',
        },
        {
          challan_no: 'UP999000333444',
          challan_date_time: '05-11-2026 09:00:00',
          fine_imposed: '2000',
          challan_status: 'Disposed',
          receipt_no: '6694779360537',
          payment_date: '06-11-2026 11:30:00',
          department: 'Transport',
          challan_place: 'Kanpur, UP',
          state_code: 'UP',
        },
        {
          challan_no: 'MP13000555666',
          challan_date_time: '01-11-2026 08:00:00',
          fine_imposed: '500',
          challan_data: {
            challan_status: 'Completed',
            transaction_id: 'TXN20261102001',
          },
          department: 'Traffic',
          challan_place: 'Ujjain, MP',
          state_code: 'MP',
        },
      ],
    });

  const client = new EchallanAppClient({
    apiKey: 'mock_test_key_only',
    baseUrl: 'https://api.echallan.app',
    fetchFn: mockFetch,
  });

  const res = await client.checkVehicleChallans('MP-13-ZX-7099', true);
  assert.equal(res.storedSource, true);
  assert.equal(res.lastRefreshedAt, '2026-11-29T08:14:47.116Z');
  assert.equal(res.challans.length, 3);

  // 'Unpaid' must NEVER falsely match 'paid'
  assert.equal(res.challans[0].status, 'unpaid');
  assert.equal(res.challans[0].paymentRef, undefined);

  // Disposed challan extracts receipt_no and paid status
  assert.equal(res.challans[1].status, 'paid');
  assert.equal(res.challans[1].paymentRef, '6694779360537');
  assert.ok(res.challans[1].paidAt);

  // Nested challan_data.challan_status='Completed' + transaction_id marks paid
  assert.equal(res.challans[2].status, 'paid');
  assert.equal(res.challans[2].paymentRef, 'TXN20261102001');
});

test('extractVltdFromPayload normalizes active, expired, inactive, not_fitted, and absent VLTD responses', () => {
  const active = extractVltdFromPayload({
    data: {
      rc_vltd_status: 'ACTIVE',
      rc_vltd_upto: '31-Dec-2029',
      rc_vltd_imei: '865234051234567',
      rc_vltd_maker: 'Rosmerta Autotech',
    },
  });
  assert.ok(active);
  assert.equal(active.status, 'active');
  assert.equal(active.validUpto, '2029-12-31');
  assert.equal(active.deviceImei, '865234051234567');
  assert.equal(active.manufacturer, 'Rosmerta Autotech');

  const expiredByDate = extractVltdFromPayload({
    vltd_details: {
      status: 'ACTIVE',
      valid_upto: '2022-01-15',
      imei: '861111111111111',
    },
  });
  assert.ok(expiredByDate);
  assert.equal(expiredByDate.status, 'expired');

  const notFitted = extractVltdFromPayload({ is_vltd_fitted: false });
  assert.ok(notFitted);
  assert.equal(notFitted.status, 'not_fitted');

  const inactive = extractVltdFromPayload({ vltd_status: 'OFFLINE / INACTIVE' });
  assert.ok(inactive);
  assert.equal(inactive.status, 'inactive');

  const absent = extractVltdFromPayload({ rc_regn_no: 'MP13H8799', rc_status: 'ACTIVE' });
  assert.equal(absent, undefined);
});

test('extractNationalPermitFromPayload extracts NP dates/numbers and never wipes permit when RC schema omits permit keys', () => {
  const fromGoodsRc = extractNationalPermitFromPayload({
    data: {
      rc_np_no: 'NP/MP/13/2025/09123',
      rc_np_upto: '15-Aug-2028',
      rc_np_issued_by: 'RTO Ujjain',
    },
  });
  assert.equal(fromGoodsRc.hasPermitField, true);
  assert.equal(fromGoodsRc.validUpto, '2028-08-15');
  assert.equal(fromGoodsRc.permitMeta?.permitNumber, 'NP/MP/13/2025/09123');
  assert.equal(fromGoodsRc.permitMeta?.permitType, 'National Permit');

  const fromNestedNp = extractNationalPermitFromPayload({
    result: {
      national_permit: {
        permit_number: 'NP/RJ/09/4421',
        valid_until: '2029-03-31',
      },
    },
  });
  assert.equal(fromNestedNp.validUpto, '2029-03-31');
  assert.equal(fromNestedNp.permitMeta?.permitNumber, 'NP/RJ/09/4421');

  // When eChallan.app returns RC data without ANY permit key, permitValidUpto MUST stay undefined (not '')
  const echallanRc = normalizeVahanVehicleResponse('RJ09GD8966', {
    rc_regn_no: 'RJ09GD8966',
    rc_fit_upto: '06-Aug-2027',
    rc_tax_upto: '31-Mar-2027',
    rc_insurance_upto: '30-Jul-2027',
    rc_pucc_upto: '11-May-2027',
  });
  assert.equal(echallanRc.permitFieldPresentInPayload, false);
  assert.equal(echallanRc.rtoPatch.permitValidUpto, undefined);
  assert.equal(echallanRc.rtoPatch.fitnessValidUpto, '2027-08-06');

  // API Sathi Goods RC camelCase nested raw + rc_expiry_date must extract all dates accurately
  const sathiGoodsRc = normalizeVahanVehicleResponse('RJ09GD8966', {
    data: {
      reg_no: 'RJ09GD8966',
      rc_expiry_date: '06-08-2027',
      tax_upto: '31-03-2027',
      insurance_upto: '30-07-2027',
      pucc_upto: '11-05-2027',
      raw: {
        rcFitUpto: '06-Aug-2027',
        rcNpUpto: '31-Mar-2028',
        rcNpNo: 'NP/RJ/09/2026/881',
      },
    },
  });
  assert.equal(sathiGoodsRc.rtoPatch.fitnessValidUpto, '2027-08-06');
  assert.equal(sathiGoodsRc.rtoPatch.taxValidUpto, '2027-03-31');
  assert.equal(sathiGoodsRc.rtoPatch.permitValidUpto, '2028-03-31');
  assert.equal(sathiGoodsRc.permitMeta?.permitNumber, 'NP/RJ/09/2026/881');
});
