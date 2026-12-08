import assert from 'node:assert/strict';
import test from 'node:test';
import { generateOfflineInstallerPackage } from '../offlineInstaller.ts';
import {
  buildLegalAgreementPlainText,
  LEGAL_AGREEMENT_VERSION,
  renderLegalAgreementPdf,
} from '../legalAgreement.ts';
import {
  buildWindowsAutoPayLauncherBat,
  resolveOfficialPayPortal,
} from '../portalAutoPayLauncher.ts';
import {
  buildAutoCaptchaExtensionFiles,
  buildAutoCaptchaExtensionZip,
} from '../autoCaptchaExtension.ts';
import {
  extractReceiptDetailsFromText,
  normalizePaymentMode,
  parseDataUrlFile,
  solveSimpleMathCaptcha,
} from '../paymentAutomation.ts';
import {
  buildReportDataset,
  renderReportCsv,
  renderReportExcel,
  renderReportPdf,
  type ReportViewType,
} from '../reportGenerator.ts';
import { buildWin7OfflineServerCode } from '../win7OfflineServerTemplate.ts';
import {
  preservePaidChallanOnSync,
  reconcileVehiclePortalPaymentStatus,
  type FleetStoreData,
} from '../store.ts';
import {
  readSavedReceiptBuffer,
  resolveSafeReceiptPath,
  saveGeneratedReceiptPdf,
  saveOriginalUploadedReceipt,
} from '../receiptVault.ts';
import { prepareZeroExtensionGateway } from '../portalGatewayBridge.ts';
import { buildPortalAutoFillScript } from '../../src/utils/portalAutoPay.ts';
import fs from 'node:fs';

test('generateOfflineInstallerPackage creates valid Windows 7-11 (Universal, 32-bit x86, 64-bit x64) PKZIP installers with online capability', () => {
  const baseOpts = {
    includeFleetData: true,
    sanitizedStoreJson: JSON.stringify({ vehicles: [] }),
    cloudAppUrl: 'https://fleetchallan.example.com',
    registeredProfile: {
      companyName: 'SBT Logistics Service',
      contactName: 'SBT Logistics Service',
      email: 'harjeetgs.hs@gmail.com',
      phone: '8318032033',
      cityState: 'India',
      updatedAt: '2026-11-29T00:00:00.000Z',
    },
    developer: {
      name: 'Vaibhav Balde',
      email: 'vaibhave.balde@gmail.com',
    },
  };

  // Universal (32/64-bit)
  const univ = generateOfflineInstallerPackage({ ...baseOpts, arch: 'universal' });
  assert.ok(univ.filename.startsWith('FleetChallan-Win7-11-Offline-32-64bit-'));
  assert.ok(univ.filename.endsWith('.zip'));
  assert.equal(univ.buffer.readUInt32LE(0), 0x04034b50);
  const univStr = univ.buffer.toString('latin1');
  assert.ok(univStr.includes('FleetChallan-Setup.hta'));
  assert.ok(univStr.includes('Install-FleetChallan-Win7-11.bat'));
  assert.ok(univStr.includes('Install-Windows-32bit-x86.bat'));
  assert.ok(univStr.includes('Install-Windows-64bit-x64.bat'));
  assert.ok(univStr.includes('offline-server.cjs'));
  assert.ok(univStr.includes('Launch-FleetChallan-Online-Web.url'));
  assert.ok(univStr.includes('Start-FleetChallan-Silent.vbs'));
  assert.ok(univStr.includes('Stop-FleetChallan.bat'));
  assert.ok(univStr.includes('Uninstall-FleetChallan.bat'));
  assert.ok(univStr.includes('README-WINDOWS-7-11-OFFLINE.txt'));
  assert.ok(univStr.includes('TERMS-AND-CONSENT-INDIA.txt'));
  assert.ok(univStr.includes('chrome-autofill-extension/manifest.json'));
  assert.ok(univStr.includes('chrome-autofill-extension/content.js'));

  // 32-bit (x86)
  const x86 = generateOfflineInstallerPackage({ ...baseOpts, arch: 'x86' });
  assert.ok(x86.filename.startsWith('FleetChallan-Win7-11-Offline-32bit-x86-'));
  assert.equal(x86.buffer.readUInt32LE(0), 0x04034b50);
  const x86Str = x86.buffer.toString('latin1');
  assert.ok(x86Str.includes('Install-Windows-32bit-x86.bat'));
  assert.ok(!x86Str.includes('Install-Windows-64bit-x64.bat'));
  assert.ok(x86Str.includes('FleetChallan-Setup.hta'));
  assert.ok(x86Str.includes('offline-server.cjs'));

  // 64-bit (x64)
  const x64 = generateOfflineInstallerPackage({ ...baseOpts, arch: 'x64' });
  assert.ok(x64.filename.startsWith('FleetChallan-Win7-11-Offline-64bit-x64-'));
  assert.equal(x64.buffer.readUInt32LE(0), 0x04034b50);
  const x64Str = x64.buffer.toString('latin1');
  assert.ok(x64Str.includes('Install-Windows-64bit-x64.bat'));
  assert.ok(!x64Str.includes('Install-Windows-32bit-x86.bat'));
  assert.ok(x64Str.includes('FleetChallan-Setup.hta'));
  assert.ok(x64Str.includes('offline-server.cjs'));
});

test('buildWin7OfflineServerCode produces syntactically valid ES2019 zero-dependency online-capable CommonJS code with all 42 Traffic & RTO portals', () => {
  const code = buildWin7OfflineServerCode();
  assert.ok(code.includes("require('http')"));
  assert.ok(code.includes("require('https')"));
  assert.ok(code.includes('/api/echallan/check'));
  assert.ok(code.includes('/api/reports/export'));
  assert.ok(code.includes('/api/autocheck/config'));
  assert.ok(code.includes('/api/alerts/test'));
  assert.ok(code.includes('/api/vehicles/import'));
  assert.ok(code.includes('/api/fleet/clear-sample'));
  assert.ok(code.includes('/api/consent/accept'));
  assert.ok(code.includes('/api/consent/agreement-pdf'));
  assert.ok(code.includes('/api/payments/auto-open'));
  assert.ok(code.includes('/api/payments/auto-receipt'));
  assert.ok(code.includes('/api/payments/gateway-prepare'));
  assert.ok(code.includes('/api/receipts/saved'));
  assert.ok(code.includes('saveOfflineReceiptPdf'));
  assert.ok(code.includes('/api/payments/read-captcha'));
  assert.ok(code.includes('/api/payments/autofill-extension'));
  assert.ok(code.includes('/api/events'));
  assert.ok(code.includes('/api/network/info'));
  assert.ok(code.includes("server.listen(PORT, '0.0.0.0'"));
  assert.ok(code.includes('--disable-extensions-except='));
  assert.ok(code.includes('--load-extension='));
  assert.ok(code.includes('msedge.exe'));
  assert.ok(code.includes("method === 'DELETE'"));
  assert.ok(code.includes('sendJson(res, 501,'));
  // Verify All-India Traffic & RTO portals (National + States + UTs) are embedded
  assert.ok(code.includes('parivahan_echallan'));
  assert.ok(code.includes('mp_transport'));
  assert.ok(code.includes('rj_transport'));
  assert.ok(code.includes('mh_mahatraffic'));
  assert.ok(code.includes('dl_traffic'));
  assert.ok(code.includes('up_transport'));
  assert.ok(code.includes('ka_traffic'));
  assert.ok(code.includes('tn_transport'));
  assert.ok(code.includes('wb_transport'));
  assert.ok(code.includes('tr_transport'));
  assert.ok(!code.includes('?.')); // ES2019 safe for Windows 7 Node v12/v13
  assert.ok(!code.includes('??')); // ES2019 safe for Windows 7 Node v12/v13
  // Parse syntax without executing
  assert.doesNotThrow(() => {
    // eslint-disable-next-line no-new-func
    new Function('require', 'process', '__dirname', 'Buffer', code);
  });
});

test('reportGenerator builds all 5 report views and renders valid PDF, Excel SpreadsheetML, and CSV outputs', () => {
  const mockStore = {
    vehicles: [
      {
        sno: 1,
        regNo: 'RJ09GD9899',
        stateCode: 'RJ',
        rtoCode: 'RJ09',
        rtoName: 'Chittorgarh RTO',
        yearMfg: 2022,
        chassisNo: 'MAT12345678901234',
        engineNo: 'ENG987654321',
        regDate: '2022-04-15',
        lastCheckedAt: '2026-11-29T10:00:00.000Z',
        rto: {
          fitnessValidUpto: '2026-12-10',
          taxValidUpto: '2027-03-31',
          permitValidUpto: '2026-11-20',
          insuranceValidUpto: '2027-01-15',
          pucValidUpto: '2026-12-05',
        },
      },
      {
        sno: 2,
        regNo: 'MP13ZP7899',
        stateCode: 'MP',
        rtoCode: 'MP13',
        rtoName: 'Ujjain RTO',
        yearMfg: 2023,
        chassisNo: 'MAT55555678901234',
        engineNo: 'ENG111222333',
        regDate: '2023-02-01',
        lastCheckedAt: '2026-11-29T10:00:00.000Z',
        rto: {
          fitnessValidUpto: '2028-02-01',
          taxValidUpto: '2027-06-30',
          permitValidUpto: '2028-02-01',
          insuranceValidUpto: '2027-05-01',
          pucValidUpto: '2027-01-10',
        },
      },
    ],
    challans: [
      {
        id: 'c1',
        challanNo: 'HR48334241210040680',
        vehicleRegNo: 'RJ09GD9899',
        portalId: 'parivahan_echallan',
        portalName: 'MoRTH Parivahan eChallan',
        category: 'court',
        offense: '=CMD() Speed limit violation',
        section: 'MV Act Sec 183',
        location: 'NH-48 Gurugram',
        issuedDate: '2026-10-12',
        dueDate: '2026-11-12',
        amount: 0,
        echallanPrice: 20236,
        discountAmount: null,
        discountPercent: null,
        challanType: 'Court Payable',
        receiptReported: true,
        status: 'court',
      },
      {
        id: 'c2',
        challanNo: 'RJ182475251103144115',
        vehicleRegNo: 'MP13ZP7899',
        portalId: 'parivahan_echallan',
        portalName: 'MoRTH Parivahan eChallan',
        category: 'traffic',
        offense: 'Lane discipline violation',
        section: 'MV Act Sec 184',
        location: 'Jaipur Bypass',
        issuedDate: '2026-11-05',
        dueDate: '2026-12-05',
        amount: 1000,
        echallanPrice: 2416,
        discountAmount: 0,
        discountPercent: 0,
        challanType: 'Court After Virtual',
        receiptReported: false,
        status: 'unpaid',
      },
    ],
    payments: [
      {
        id: 'p1',
        receiptNo: 'FLT-2026-0001',
        paidAt: '2026-11-28T12:00:00.000Z',
        vehicleRegNos: ['MP13ZP7899'],
        challanIds: ['c2'],
        challanNumbers: ['RJ182475251103144115'],
        totalAmount: 2416,
        mode: 'Parivahan e-Challan Gateway',
        referenceNo: 'UTR9988776655',
        remarks: 'Direct settlement',
      },
    ],
    registeredProfile: {
      companyName: 'SBT Logistics Service',
      contactName: 'SBT Logistics Service',
      email: 'harjeetgs.hs@gmail.com',
      phone: '8318032033',
      cityState: 'India',
      updatedAt: '2026-11-29T00:00:00.000Z',
    },
  } as unknown as FleetStoreData;

  const views: ReportViewType[] = [
    'challans',
    'executive_summary',
    'vehicle_liability',
    'rto_compliance',
    'payments',
  ];

  for (const view of views) {
    const dataset = buildReportDataset(mockStore, { view, format: 'pdf' });
    assert.ok(dataset.columns.length >= 4, `view ${view} should have columns`);
    assert.ok(dataset.rows.length >= 1, `view ${view} should have rows`);

    const pdf = renderReportPdf(dataset);
    assert.ok(pdf.subarray(0, 8).toString('ascii').startsWith('%PDF-1.4'));
    assert.ok(pdf.toString('latin1').includes('%%EOF'));

    const excel = renderReportExcel(dataset).toString('utf8');
    assert.ok(excel.includes('<?mso-application progid="Excel.Sheet"?>'));
    assert.ok(excel.includes('<Workbook'));
    assert.ok(excel.includes('SBT Logistics Service'));

    const csv = renderReportCsv(dataset).toString('utf8');
    assert.ok(csv.includes(dataset.columns[0].label));
  }

  // Parameter filtering + Excel formula injection protection check
  const filtered = buildReportDataset(mockStore, {
    view: 'challans',
    format: 'excel',
    vehicleRegNo: 'RJ09GD9899',
    status: 'court',
  });
  assert.equal(filtered.rows.length, 1);
  const excelFiltered = renderReportExcel(filtered).toString('utf8');
  assert.ok(!excelFiltered.includes('>=CMD()'), 'Excel output must neutralize formula injection');
});

test('legalAgreement generates complete Indian Terms, Liability Disclaimer, Dependency Consent & Indemnification text and valid PDF', () => {
  const profile = {
    companyName: 'SBT Logistics Service',
    contactName: 'Harjeet Singh',
    email: 'harjeetgs.hs@gmail.com',
    phone: '8318032033',
    cityState: 'Indore, MP',
    updatedAt: '2026-11-30T00:00:00.000Z',
  };
  const developer = {
    name: 'Vaibhav Balde',
    email: 'vaibhave.balde@gmail.com',
  };
  const consent = {
    accepted: true,
    version: LEGAL_AGREEMENT_VERSION,
    acceptedAt: '2026-11-30T03:00:00.000Z',
    acceptedByName: 'Harjeet Singh',
    organization: 'SBT Logistics Service',
    email: 'harjeetgs.hs@gmail.com',
    phone: '8318032033',
    place: 'Indore, MP',
    dependencyConsent: true,
    indemnificationConsent: true,
  };

  const txt = buildLegalAgreementPlainText({ profile, developer, consent });
  assert.ok(txt.includes('Vaibhav Balde'));
  assert.ok(txt.includes('Indian Contract Act, 1872'));
  assert.ok(txt.includes('Information Technology Act, 2000'));
  assert.ok(txt.includes('Digital Personal Data Protection Act, 2023'));
  assert.ok(txt.includes('INR 1,000'));
  assert.ok(txt.includes('Sections 124 and 125'));
  assert.ok(txt.includes('Harjeet Singh'));

  const pdf = renderLegalAgreementPdf({ profile, developer, consent });
  assert.ok(pdf.subarray(0, 8).toString('ascii').startsWith('%PDF-1.4'));
  assert.ok(pdf.toString('latin1').includes('%%EOF'));
  assert.ok(pdf.toString('latin1').includes('Vaibhav Balde'));
});

test('portalAutoPayLauncher routes directly to official government portals with zero echallan.app pay links', () => {
  const courtChallan = {
    id: 'c-court',
    challanNo: 'VCHR26001234',
    vehicleRegNo: 'HR-55-AB-1234',
    portalId: 'virtual_courts',
    portalName: 'Virtual Courts',
    category: 'court',
    offense: 'Signal violation',
    section: 'MV Act 119',
    location: 'Gurugram',
    state: 'HR',
    issuedDate: '2026-10-10',
    dueDate: '2026-11-10',
    amount: 2000,
    status: 'court',
    payUrl: 'https://vcourts.gov.in/virtualcourt/',
    source: 'auto_sync',
  } as unknown as Parameters<typeof resolveOfficialPayPortal>[0];

  const courtPortal = resolveOfficialPayPortal(courtChallan);
  assert.equal(courtPortal.portalUrl, 'https://vcourts.gov.in/virtualcourt/');
  assert.ok(!courtPortal.portalUrl.includes('echallan.app'));

  // UP Transport/Overloading court challan must route to NextGen MoRTH Parivahan first (UP migrated to NextGen & has no Transport Virtual Court)
  const upOverloadCourt = {
    ...courtChallan,
    id: 'c-up-ov',
    challanNo: 'UP512251209092727',
    vehicleRegNo: 'MP-13-ZW-7299',
    offense: 'Overloading of Goods Carriage',
    section: 'MV Act Sec 194',
    state: 'UP',
  } as unknown as Parameters<typeof resolveOfficialPayPortal>[0];
  const upOverloadPortal = resolveOfficialPayPortal(upOverloadCourt);
  assert.equal(upOverloadPortal.portalUrl, 'https://echallan.parivahan.nic.in/challan');

  // MP challans remain on Legacy Parivahan eChallan portal
  const mpChallan = {
    ...courtChallan,
    id: 'c-mp-legacy',
    challanNo: 'MP1325001122',
    vehicleRegNo: 'MP-13-ZX-7099',
    portalId: 'parivahan_echallan',
    category: 'traffic',
    state: 'MP',
    status: 'unpaid',
  } as unknown as Parameters<typeof resolveOfficialPayPortal>[0];
  const mpPortal = resolveOfficialPayPortal(mpChallan);
  assert.equal(mpPortal.portalUrl, 'https://echallan.parivahan.gov.in/index/accused-challan');

  const mhChallan = {
    ...courtChallan,
    id: 'c-mh',
    challanNo: 'MH1226009988',
    vehicleRegNo: 'MH-12-PQ-5678',
    portalId: 'mh_mahatraffic',
    category: 'traffic',
    state: 'MH',
    status: 'unpaid',
  } as unknown as Parameters<typeof resolveOfficialPayPortal>[0];

  const launcher = buildWindowsAutoPayLauncherBat({
    challan: mhChallan,
    vehicle: {
      regNo: 'MH-12-PQ-5678',
      chassisNo: 'MAT12345678954321',
      engineNo: 'ENG9988776698765',
      stateCode: 'MH',
    } as unknown as Parameters<typeof buildWindowsAutoPayLauncherBat>[0]['vehicle'],
  });
  assert.ok(launcher.portalUrl.includes('mahatraffic'));
  assert.ok(!launcher.content.includes('echallan.app'));
  assert.ok(launcher.content.includes('MH1226009988'));
  assert.ok(launcher.content.includes('54321'));
  assert.ok(launcher.content.includes('98765'));
});

test('autoCaptchaExtension builds valid Manifest V3 v2.6.0 Chrome/Edge extension ZIP with window.opener bridge, dynamic tab discovery, Auto-Captcha, and interactive Challan/Vehicle/Captcha controls', () => {
  const files = buildAutoCaptchaExtensionFiles();
  const manifestEntry = files.find((f) => f.relPath === 'manifest.json');
  const backgroundEntry = files.find((f) => f.relPath === 'background.js');
  const contentEntry = files.find((f) => f.relPath === 'content.js');
  assert.ok(manifestEntry, 'manifest.json must exist');
  assert.ok(backgroundEntry, 'background.js must exist');
  assert.ok(contentEntry, 'content.js must exist');

  const manifest = JSON.parse(manifestEntry.content);
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, '2.6.0');
  assert.equal(manifest.background.service_worker, 'background.js');
  assert.ok(Array.isArray(manifest.permissions) && manifest.permissions.includes('storage'));
  assert.ok(Array.isArray(manifest.host_permissions) && manifest.host_permissions.includes('https://*.nic.in/*'));
  assert.ok(manifest.host_permissions.includes('https://*.onlinesbi.com/*'));
  assert.ok(manifest.host_permissions.includes('https://*.razorpay.com/*'));
  assert.equal(manifest.content_scripts[0].run_at, 'document_start');
  assert.equal(manifest.content_scripts[0].all_frames, true);
  assert.ok(manifest.content_scripts[0].matches.includes('https://*.gov.in/*'));
  assert.ok(manifest.content_scripts[0].matches.includes('https://*.nic.in/*'));
  assert.ok(manifest.content_scripts[0].matches.includes('https://*.mahait.org/*'));
  assert.ok(manifest.content_scripts[0].matches.includes('https://*.onlinesbi.com/*'));
  assert.ok(manifest.content_scripts[0].matches.includes('http://*/*'));

  // Validate every Chrome MV3 match pattern (rejects invalid wildcards like http://192.168.*/*)
  const isValidChromeMatchPattern = (pattern: string): boolean => {
    const m = /^(https?|\*):\/\/([^/]+)(\/.*)$/.exec(pattern);
    if (!m) return false;
    const host = m[2];
    if (host === '*') return true;
    if (host.startsWith('*.')) {
      const rest = host.slice(2);
      return rest.length > 0 && !rest.includes('*');
    }
    return !host.includes('*');
  };
  for (const p of manifest.host_permissions as string[]) {
    assert.ok(isValidChromeMatchPattern(p), `Invalid Chrome MV3 host_permission: ${p}`);
  }
  for (const p of manifest.content_scripts[0].matches as string[]) {
    assert.ok(isValidChromeMatchPattern(p), `Invalid Chrome MV3 content_scripts match: ${p}`);
  }

  assert.ok(backgroundEntry.content.includes('FC_READ_CAPTCHA'));
  assert.ok(backgroundEntry.content.includes('FC_AUTO_RECEIPT'));
  assert.ok(backgroundEntry.content.includes('FC_REGISTER_APP_FRAME'));
  assert.ok(backgroundEntry.content.includes('FC_PROXY_API_CALL'));
  assert.ok(backgroundEntry.content.includes('tryDynamicTabDiscovery'));
  assert.ok(backgroundEntry.content.includes("credentials: 'include'"));
  assert.ok(backgroundEntry.content.includes('/api/payments/read-captcha'));
  assert.ok(backgroundEntry.content.includes('/api/payments/auto-receipt'));

  assert.ok(contentEntry.content.includes('fc_auto='));
  assert.ok(contentEntry.content.includes('data-fc-autofill-ext'));
  assert.ok(contentEntry.content.includes('callOpenerBridge'));
  assert.ok(contentEntry.content.includes('FLEETCHALLAN_PORTAL_API_REQ'));
  assert.ok(contentEntry.content.includes('FLEETCHALLAN_PORTAL_API_RES'));
  assert.ok(contentEntry.content.includes('Fill Challan'));
  assert.ok(contentEntry.content.includes('Fill Vehicle'));
  assert.ok(contentEntry.content.includes('Read Captcha'));
  assert.ok(contentEntry.content.includes('FC_REGISTER_APP_FRAME'));
  assert.ok(contentEntry.content.includes('FC_PROXY_API_CALL'));
  assert.ok(contentEntry.content.includes('FLEETCHALLAN_EXT_API_REQ'));
  assert.ok(contentEntry.content.includes('FLEETCHALLAN_EXT_API_RES'));
  assert.ok(contentEntry.content.includes('FLEETCHALLAN_STAGE_AUTOPAY'));
  assert.ok(contentEntry.content.includes('FLEETCHALLAN_RECEIPT_CAPTURED'));
  assert.ok(contentEntry.content.includes('tryAutoFillCaptcha'));
  assert.ok(contentEntry.content.includes('watchPaymentReceipt'));
  assert.ok(contentEntry.content.includes('extractChallanNoFromPage'));
  assert.ok(contentEntry.content.includes('isOfficialPortalOrGateway'));
  assert.ok(contentEntry.content.includes('echallan.parivahan.nic.in/challan'));
  assert.ok(contentEntry.content.includes('isFillableTextInput'));
  assert.ok(contentEntry.content.includes('findTextInputByLabel'));
  assert.ok(contentEntry.content.includes('activateFloatingLabel'));
  assert.ok(contentEntry.content.includes('clearInputValue'));
  assert.ok(contentEntry.content.includes('vcMainStateSwitching'));
  assert.ok(contentEntry.content.includes('watchVirtualCourtNoRecord'));
  assert.ok(contentEntry.content.includes('watchParivahanResult'));
  assert.ok(contentEntry.content.includes('highlightParivahanTargetRow'));
  assert.ok(contentEntry.content.includes('getOwnRadioText'));
  assert.ok(contentEntry.content.includes('activateParivahanRadio'));
  assert.ok(contentEntry.content.includes('invalid challan'));
  assert.ok(contentEntry.content.includes('does not exist'));
  assert.ok(contentEntry.content.includes('mainMenuActive_police'));
  assert.ok(contentEntry.content.includes('fcaptcha_code_police'));
  assert.ok(contentEntry.content.includes('payFineBTN'));
  assert.ok(contentEntry.content.includes("getElementById('txt')"));
  assert.ok(contentEntry.content.includes("getElementById('REG_NO')"));
  assert.ok(contentEntry.content.includes('findCaptchaInput'));
  assert.ok(!contentEntry.content.includes('echallan.app'));

  // Parse background.js, content.js, and zero-extension bookmarklet syntax without executing
  const bookmarkletJs = buildPortalAutoFillScript({
    challanId: 'c1',
    challanNo: 'MP253629260918165755',
    vehicleRegNo: 'MP09HH9899',
    chassisLast5: '54321',
    engineLast5: '98765',
    stateCode: 'MP',
    stateName: 'Madhya Pradesh',
    dept: 'traffic',
    parivahanMode: 'challan',
    appOrigin: 'https://example.run.app',
  });
  assert.ok(bookmarkletJs.includes('FLEETCHALLAN_PORTAL_API_REQ'));
  assert.ok(bookmarkletJs.includes('submitAfterCap'));
  assert.ok(bookmarkletJs.includes('startWatch'));
  assert.ok(bookmarkletJs.includes('/api/payments/auto-receipt'));
  assert.ok(bookmarkletJs.includes('Save Paid Receipt'));
  assert.doesNotThrow(() => {
    // eslint-disable-next-line no-new-func
    new Function(backgroundEntry.content);
    // eslint-disable-next-line no-new-func
    new Function(contentEntry.content);
    // eslint-disable-next-line no-new-func
    new Function(bookmarkletJs);
  });

  const zip = buildAutoCaptchaExtensionZip();
  assert.equal(zip.filename, 'FleetChallan-AutoCaptcha-Extension.zip');
  assert.equal(zip.buffer.readUInt32LE(0), 0x04034b50);
  const zipStr = zip.buffer.toString('latin1');
  assert.ok(zipStr.includes('FleetChallan-AutoCaptcha-Extension/manifest.json'));
  assert.ok(zipStr.includes('FleetChallan-AutoCaptcha-Extension/background.js'));
  assert.ok(zipStr.includes('FleetChallan-AutoCaptcha-Extension/content.js'));
});

test('paymentAutomation solves math captchas, validates data URLs, and extracts Parivahan/Virtual Court receipt details', () => {
  assert.equal(solveSimpleMathCaptcha('14 + 9 = ?'), '23');
  assert.equal(solveSimpleMathCaptcha('18 - 5'), '13');
  assert.equal(solveSimpleMathCaptcha('6 x 7 ='), '42');
  assert.equal(solveSimpleMathCaptcha('not math'), null);

  const sampleReceipt = [
    'MoRTH Parivahan e-Challan Payment Receipt',
    'Payment Status: Success',
    'Challan No: UP512251209092727',
    'Vehicle No: MP-13-ZW-7299',
    'GRN No: GRN20261204998877',
    'Paid Amount: Rs. 20,000',
    'Date: 04-12-2026',
  ].join('\n');

  const parsed = extractReceiptDetailsFromText(sampleReceipt);
  assert.equal(parsed.status, 'paid');
  assert.equal(parsed.challanNo, 'UP512251209092727');
  assert.equal(parsed.referenceNo, 'GRN20261204998877');
  assert.equal(parsed.paidAmount, 20000);
  assert.equal(parsed.mode, 'Parivahan e-Challan Gateway');
  assert.equal(normalizePaymentMode('', 'Paid on vcourts.gov.in'), 'Virtual Court e-Pay');

  const pngDataUrl = `data:image/png;base64,${Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')}`;
  const fileParsed = parseDataUrlFile(pngDataUrl);
  assert.equal(fileParsed.mimeType, 'image/png');
  assert.throws(() => parseDataUrlFile('data:text/html;base64,PHNjcmlwdD4='));
});

test('preservePaidChallanOnSync locks locally paid challans against stale portal API sync overwrites', () => {
  const existingPaid = {
    id: 'chl-ec-paid1',
    challanNo: 'UP512251209092727',
    vehicleRegNo: 'MP-13-ZW-7299',
    portalId: 'parivahan_echallan' as const,
    portalName: 'Parivahan e-Challan',
    category: 'court' as const,
    offense: 'Overloading',
    section: 'MV Act 194',
    location: 'Kanpur',
    state: 'UP',
    issuedDate: '2026-10-01',
    dueDate: '2026-11-01',
    amount: 20000,
    challanType: 'Paid' as const,
    status: 'paid' as const,
    paymentRef: 'GRN20261204998877',
    paymentMode: 'Parivahan e-Challan Gateway' as const,
    paidAt: '2026-12-04T10:30:00.000Z',
    remarks: 'Paid via Parivahan GRN20261204998877',
    payUrl: 'https://echallan.parivahan.gov.in/index/accused-challan',
    source: 'auto_sync' as const,
  };

  // Simulate stale government/VahanFin API still returning 'unpaid' or 'court'
  const syncedStale = preservePaidChallanOnSync(existingPaid, {
    ...existingPaid,
    status: 'court',
    challanType: 'Court Payable' as const,
    remarks: 'Verified via eChallan.app (VahanFin)',
  });
  assert.equal(syncedStale.status, 'paid');
  assert.equal(syncedStale.challanType, 'Paid');
  assert.equal(syncedStale.paymentRef, 'GRN20261204998877');
  assert.equal(syncedStale.paidAt, '2026-12-04T10:30:00.000Z');
  assert.equal(syncedStale.remarks, 'Paid via Parivahan GRN20261204998877');

  // Also verify lock via payment ledger even if challan status was somehow reverted
  const revertedChallan = { ...existingPaid, status: 'unpaid' as const, paymentRef: undefined };
  const lockedViaLedger = preservePaidChallanOnSync(
    revertedChallan,
    { ...revertedChallan, status: 'unpaid' },
    [
      {
        id: 'pay-1',
        receiptNo: 'RCPT-2026-1041',
        challanIds: ['chl-ec-paid1'],
        challanNumbers: ['UP512251209092727'],
        vehicleRegNos: ['MP-13-ZW-7299'],
        totalAmount: 20000,
        mode: 'Parivahan e-Challan Gateway',
        portalName: 'Parivahan e-Challan',
        referenceNo: 'GRN20261204998877',
        paidAt: '2026-12-04T10:30:00.000Z',
        remarks: 'Direct payment',
      },
    ],
  );
  assert.equal(lockedViaLedger.status, 'paid');
  assert.equal(lockedViaLedger.challanType, 'Paid');
});

test('receiptVault permanently saves generated PDF and uploaded receipt into data/receipts/ with strict path confinement', () => {
  const tx = {
    id: 'pay-test-vault',
    receiptNo: 'RCPT-TEST-9999',
    challanIds: ['chl-test-1'],
    challanNumbers: ['MP253629260918165755'],
    vehicleRegNos: ['MP-13-H-9399'],
    totalAmount: 2000,
    mode: 'Parivahan e-Challan Gateway' as const,
    portalName: 'Parivahan e-Challan',
    referenceNo: 'GRN2026TEST999',
    paidAt: '2026-12-05T03:00:00.000Z',
    remarks: 'Automated vault test',
  };
  const ch = {
    id: 'chl-test-1',
    challanNo: 'MP253629260918165755',
    vehicleRegNo: 'MP-13-H-9399',
    portalId: 'parivahan_echallan' as const,
    portalName: 'Parivahan e-Challan',
    category: 'traffic' as const,
    offense: 'Speed violation',
    section: 'MV Act 183',
    location: 'NH-52',
    state: 'MP',
    issuedDate: '2026-11-10',
    dueDate: '2026-12-10',
    amount: 2000,
    status: 'paid' as const,
    payUrl: 'https://echallan.parivahan.gov.in/index/accused-challan',
    source: 'auto_sync' as const,
  };

  const createdFiles: string[] = [];
  try {
    const savedPdf = saveGeneratedReceiptPdf(tx, [ch]);
    createdFiles.push(savedPdf.filename);
    assert.ok(savedPdf.filename.endsWith('.pdf'));
    assert.ok(savedPdf.relativePath.startsWith('data/receipts/'));
    const readPdf = readSavedReceiptBuffer(savedPdf.filename);
    assert.ok(readPdf);
    assert.equal(readPdf.mimeType, 'application/pdf');
    assert.ok(readPdf.buffer.subarray(0, 8).toString('ascii').startsWith('%PDF-1.4'));

    const pngDataUrl = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex').toString('base64')}`;
    const savedOrig = saveOriginalUploadedReceipt(tx, pngDataUrl);
    createdFiles.push(savedOrig.filename);
    assert.ok(savedOrig.filename.endsWith('.png'));
    const readOrig = readSavedReceiptBuffer(savedOrig.filename);
    assert.ok(readOrig);
    assert.equal(readOrig.mimeType, 'image/png');

    // Path confinement & disallowed MIME checks
    assert.throws(() => resolveSafeReceiptPath('..'));
    assert.throws(() => resolveSafeReceiptPath('bad/../../file.pdf'));
    assert.throws(() => resolveSafeReceiptPath('file with spaces?.pdf'));
    assert.equal(readSavedReceiptBuffer('../fleet-store.json'), null);
    assert.throws(() =>
      saveOriginalUploadedReceipt(tx, 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='),
    );
  } finally {
    for (const fn of createdFiles) {
      try {
        const p = resolveSafeReceiptPath(fn);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }
  }
});

test('prepareZeroExtensionGateway resolves allowlisted official .gov.in/.nic.in portals without requiring any extension', async () => {
  const ch = {
    id: 'chl-gw-1',
    challanNo: 'UP512251209092727',
    vehicleRegNo: 'MP-13-ZW-7299',
    portalId: 'parivahan_echallan' as const,
    portalName: 'Parivahan e-Challan',
    category: 'overload' as const,
    offense: 'Overloading of Goods Carriage',
    section: 'MV Act 194',
    location: 'Kanpur',
    state: 'UP',
    issuedDate: '2026-11-10',
    dueDate: '2026-12-10',
    amount: 20000,
    status: 'court' as const,
    payUrl: 'https://echallan.parivahan.nic.in/challan',
    source: 'auto_sync' as const,
  };
  const prep = await prepareZeroExtensionGateway(ch);
  assert.equal(prep.ok, true);
  assert.ok(prep.portalUrl.startsWith('https://'));
  assert.ok(
    prep.portalUrl.includes('.gov.in') || prep.portalUrl.includes('.nic.in'),
    'Must only route to official government portals',
  );
  assert.equal(prep.challanNo, 'UP512251209092727');
  assert.equal(prep.vehicleRegNo, 'MP13ZW7299');
  assert.ok(prep.steps.length >= 3);
});

test('reconcileVehiclePortalPaymentStatus auto-marks newly paid/disposed & live-cleared challans and logs Payment Ledger receipts', () => {
  const mockStore = {
    vehicles: [],
    challans: [
      {
        id: 'chl-pay-1',
        challanNo: 'MP13260000111',
        vehicleRegNo: 'MP-13-H-1141',
        portalId: 'parivahan_echallan',
        portalName: 'Parivahan e-Challan',
        category: 'traffic',
        offense: 'Over Speeding',
        section: 'MV Act 183',
        location: 'Ujjain',
        state: 'MP',
        issuedDate: '2026-11-01',
        dueDate: '2026-12-01',
        amount: 2000,
        status: 'unpaid',
        payUrl: 'https://echallan.parivahan.gov.in/',
        source: 'auto_sync',
      },
      {
        id: 'chl-pay-2',
        challanNo: 'MP13260000222',
        vehicleRegNo: 'MP-13-H-1141',
        portalId: 'parivahan_echallan',
        portalName: 'Parivahan e-Challan',
        category: 'rto',
        offense: 'Permit Violation',
        section: 'MV Act 192A',
        location: 'Indore',
        state: 'MP',
        issuedDate: '2026-11-05',
        dueDate: '2026-12-05',
        amount: 5000,
        status: 'court',
        payUrl: 'https://echallan.parivahan.gov.in/',
        source: 'auto_sync',
      },
    ],
    payments: [],
  } as unknown as FleetStoreData;

  // 1) Cached / non-live sync (allowMissingClearance = false): must NOT mark missing chl-pay-2 paid,
  //    but MUST mark chl-pay-1 paid when portal explicitly reports Disposed/Paid
  const events1 = reconcileVehiclePortalPaymentStatus(
    mockStore,
    'MP-13-H-1141',
    [
      {
        challanNo: 'MP13260000111',
        issuedDate: '2026-11-01',
        dueDate: '2026-12-01',
        amount: 2000,
        rawStatus: 'Disposed',
        status: 'paid',
        paymentRef: 'GRN-998877',
        paidAt: '2026-12-06T10:00:00.000Z',
        portalId: 'parivahan_echallan',
        category: 'traffic',
        offense: 'Over Speeding',
        section: 'MV Act 183',
        location: 'Ujjain',
        state: 'MP',
      },
    ],
    { providerLabel: 'eChallan.app', allowMissingClearance: false },
  );

  assert.equal(events1.length, 1);
  assert.equal(events1[0].challanNo, 'MP13260000111');
  assert.equal(events1[0].reason, 'portal_disposed');
  assert.equal(mockStore.challans[0].status, 'paid');
  assert.equal(mockStore.challans[0].paymentRef, 'GRN-998877');
  assert.equal(mockStore.challans[1].status, 'court'); // still unpaid on cached response
  assert.equal(mockStore.payments.length, 1);
  assert.equal(mockStore.payments[0].totalAmount, 2000);

  // 2) Fresh live sync (allowMissingClearance = true) where chl-pay-2 is cleared from pending queue
  const events2 = reconcileVehiclePortalPaymentStatus(
    mockStore,
    'MP-13-H-1141',
    [],
    { providerLabel: 'eChallan.app', allowMissingClearance: true },
  );

  assert.equal(events2.length, 1);
  assert.equal(events2[0].challanNo, 'MP13260000222');
  assert.equal(events2[0].reason, 'cleared_from_live_pending');
  assert.equal(mockStore.challans[1].status, 'paid');
  assert.equal(mockStore.payments.length, 2);

  // 3) Re-running reconciliation is idempotent (no duplicate payments)
  const events3 = reconcileVehiclePortalPaymentStatus(
    mockStore,
    'MP-13-H-1141',
    [],
    { providerLabel: 'eChallan.app', allowMissingClearance: true },
  );
  assert.equal(events3.length, 0);
  assert.equal(mockStore.payments.length, 2);
});

