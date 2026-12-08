import type {
  DeveloperProfile,
  LegalConsentRecord,
  RegisteredUserProfile,
} from '../src/types/fleet.ts';

export const LEGAL_AGREEMENT_VERSION = '1.0-IN-2026';
export const SOFTWARE_TITLE = 'FleetChallan — RTO & Traffic Challan Tracker';

export function buildLegalAgreementPlainText(params: {
  developer: DeveloperProfile;
  profile: RegisteredUserProfile;
  consent?: LegalConsentRecord | null;
}): string {
  const devName = params.developer.name || 'Vaibhav Balde';
  const devEmail = params.developer.email || 'vaibhave.balde@gmail.com';
  const effectiveDate = params.consent?.acceptedAt
    ? params.consent.acceptedAt.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const place = params.consent?.place || params.profile.cityState || 'India';
  const userFullName =
    params.consent?.acceptedByName || params.profile.contactName || params.profile.companyName;
  const orgRef =
    params.consent?.organization ||
    `${params.profile.companyName} (${params.profile.email} / ${params.profile.phone})`;

  return [
    '========================================================================',
    'BINDING LEGAL INSTRUMENT • REPUBLIC OF INDIA',
    'SOFTWARE TERMS AND CONDITIONS, LIABILITY DISCLAIMER & DEPENDENCY CONSENT',
    '========================================================================',
    `Software Name       : ${SOFTWARE_TITLE}`,
    `Developer / Creator : ${devName} (${devEmail})`,
    `Agreement Version   : ${LEGAL_AGREEMENT_VERSION}`,
    `Effective Date      : ${effectiveDate}`,
    '',
    'IMPORTANT LEGAL NOTICE — READ CAREFULLY BEFORE INSTALLATION OR USE:',
    'This Terms and Conditions and End-User License Agreement ("Agreement")',
    'constitutes a legally binding electronic contract under the Indian',
    'Contract Act, 1872 and the Information Technology Act, 2000. By',
    'downloading, installing, accessing, clicking "I Accept," or executing',
    `${SOFTWARE_TITLE} ("Software"), you ("User" or "Licensee")`,
    'unconditionally accept all terms herein, grant explicit consent for',
    'dependent resource access, and waive claims against the Creator/Developer',
    'to the maximum extent permitted under the laws of India. If you do not',
    'agree, immediately cease all use and uninstall the Software.',
    '',
    '1. DEFINITIONS AND INTERPRETATION',
    `  - "Creator" or "Developer" means ${devName} (${devEmail}), including`,
    '    its individual authors, programmers, contributors, officers,',
    '    employees, affiliates, licensors, and assigns.',
    `  - "Software" means the proprietary or licensed computer program titled`,
    `    ${SOFTWARE_TITLE}, inclusive of all executable binaries, source code,`,
    '    scripts, updates, patches, user interfaces, documentation, and',
    '    bundled libraries.',
    '  - "User" or "Licensee" means any natural person (competent to contract',
    '    under Section 11 of the Indian Contract Act, 1872) or juristic entity',
    '    that installs, accesses, operates, or derives output from the Software.',
    '  - "Dependents" or "Dependent Resources" means all host hardware',
    '    components, operating system privileges, file directories, network',
    '    interfaces, system peripherals, application programming interfaces',
    '    (APIs), runtime environments, and third-party software packages',
    '    accessed or utilized by the Software to perform its intended functions.',
    '',
    '2. GRANT OF LIMITED, NON-EXCLUSIVE LICENSE',
    'Subject to strict compliance with this Agreement, the Developer grants',
    'the User a personal, revocable, non-exclusive, non-transferable,',
    'non-sublicensable license to install and execute the Software solely for',
    'lawful internal or personal purposes within the territory of India or',
    'permissible jurisdictions. All title, intellectual property rights, and',
    'copyright under the Copyright Act, 1957 remain exclusively vested in the',
    'Developer.',
    'The User shall not: (a) reverse-engineer, decompile, disassemble, or',
    'attempt to derive the source code except as expressly permitted by law;',
    '(b) rent, lease, lend, sell, redistribute, or host the Software for',
    'commercial timesharing; (c) remove or obscure any proprietary notices,',
    'disclaimers, or copyright legends; or (d) deploy the Software in',
    'mission-critical, life-support, hazardous, or regulated environments.',
    '',
    '3. EXPLICIT CONSENT FOR ACCESS TO DEPENDENTS AND SYSTEM RESOURCES',
    'In accordance with Section 43 and Section 43A of the Information',
    'Technology Act, 2000 and Section 6 of the Digital Personal Data',
    'Protection Act, 2023 (DPDP Act), the User hereby grants free, specific,',
    'informed, unconditional, and unambiguous consent for the Software to',
    'access, read, write, invoke, or interact with Dependent Resources:',
    '  [A] Local File System & Storage: Reading, creating, modifying, caching,',
    '      and deleting configuration files, logs, temporary artifacts, and',
    '      user-designated input/output directories. User maintains backups.',
    '  [B] Operating System & Hardware APIs: Querying system environment',
    '      variables, CPU/memory allocation, hardware identifiers, clipboard',
    '      buffers, display/audio interfaces, and background processes.',
    '  [C] Network, Internet & External Endpoints: Outbound/inbound TCP/IP or',
    '      HTTPS connections for license verification, update checks, and',
    '      user-configured API endpoints (e.g., eChallan / Parivahan / Vahan).',
    '  [D] Third-Party Libraries, SDKs & Runtimes: Invoking external runtime',
    '      engines (Node.js), open-source packages, cloud services, or plugins;',
    '      Developer assumes zero liability for third-party defects.',
    '  [E] Peripherals & Connected Devices: Interfacing with printers, USB',
    '      devices, or serial ports solely when triggered by User actions.',
    'Right to Withdraw Consent: The User may withdraw consent at any time by',
    'revoking OS permissions or uninstalling the Software without liability',
    'to the Developer.',
    '',
    '4. COMPLIANCE WITH INDIAN STATUTORY AND REGULATORY FRAMEWORK',
    'The User covenants and warrants that all installation, configuration,',
    'data input, and operational deployment shall strictly comply with:',
    '  1) Information Technology Act, 2000 & IT Rules, 2021 (Sections 43, 65,',
    '     66, 66B-66F, 67, 67A, 67B).',
    '  2) Digital Personal Data Protection Act, 2023 (DPDP Act) — User acts',
    '     exclusively as Data Fiduciary for any third-party personal data.',
    '  3) Bharatiya Nyaya Sanhita, 2023 (BNS) — no cheating, forgery,',
    '     electronic impersonation, defamation, or unlawful acts.',
    '  4) Sectoral & Export Regulations (CERT-In, RBI, SEBI, MoRTH, RTO).',
    '',
    '5. ABSOLUTE DISCLAIMER OF WARRANTIES ("AS-IS" AND "AS-AVAILABLE")',
    'TO THE FULLEST EXTENT PERMISSIBLE UNDER APPLICABLE INDIAN LAW, THE',
    'SOFTWARE AND ALL ACCOMPANYING DOCUMENTATION ARE PROVIDED STRICTLY ON AN',
    '"AS-IS," "WHERE-IS," AND "AS-AVAILABLE" BASIS, WITH ALL FAULTS AND',
    'DEFECTS, WITHOUT WARRANTY OF ANY KIND. THE USER ASSUMES THE ENTIRE RISK',
    'AS TO THE QUALITY, SECURITY, AND PERFORMANCE OF THE SOFTWARE.',
    '',
    '6. EXCLUSION AND LIMITATION OF LIABILITY',
    'In no event shall the Creator or Developer be liable to the User or any',
    'third party for any direct, indirect, incidental, special, consequential,',
    'punitive, or exemplary damages arising out of or relating to the use,',
    'misuse, or inability to use the Software or its Dependent Resources,',
    'including loss/corruption of data, loss of profits, hardware/OS',
    'malfunction, or regulatory penalties, statutory fines, tax liabilities,',
    'or third-party claims incurred by the User due to Software outputs or',
    'operational decisions.',
    'Statutory Liability Cap: Aggregate cumulative liability of the Developer',
    'shall strictly not exceed the lesser of (a) actual license fee paid in',
    'the preceding 12 months, or (b) Indian Rupees One Thousand (INR 1,000/-).',
    '',
    '7. COMPREHENSIVE INDEMNIFICATION BY USER',
    'In accordance with Sections 124 and 125 of the Indian Contract Act, 1872,',
    'the User agrees to irrevocably defend, indemnify, and hold harmless the',
    `Creator/Developer (${devName}) from and against any and all claims,`,
    'demands, suits, prosecutions, losses, damages, liabilities, statutory',
    'penalties, costs, and reasonable legal/advocate fees arising out of:',
    '(a) User breach of this Agreement; (b) User violation of any Indian',
    'statute, rule, or regulatory directive; (c) unauthorized/unlawful data',
    'processing or IP infringement; or (d) any third-party claim arising from',
    'the User\'s operation or misuse of the Software.',
    '',
    '8. TERMINATION, SEVERABILITY, GOVERNING LAW & DISPUTE RESOLUTION',
    'Developer may terminate immediately without notice upon User breach.',
    'Sections 1, 3, 4, 5, 6, 7, and 8 survive termination indefinitely.',
    'Governed exclusively by the laws of the Republic of India. Disputes',
    'unresolved within 30 days shall be referred to binding arbitration by a',
    'sole arbitrator under the Arbitration and Conciliation Act, 1996, in',
    `English, with seat, venue, and exclusive court jurisdiction at ${place}.`,
    '',
    '9. USER ACKNOWLEDGMENT AND ELECTRONIC EXECUTION',
    `  On Behalf of Software Creator / Developer : ${devName} (${devEmail})`,
    `  Accepted & Consented By User / Licensee   : ${userFullName}`,
    `  Organization / Reference                  : ${orgRef}`,
    `  Consent Status                            : ${params.consent?.accepted ? 'ELECTRONICALLY ACCEPTED & EXECUTED' : 'PENDING USER EXECUTION'}`,
    `  Timestamp (UTC) & Place                   : ${params.consent?.acceptedAt || 'Pending'} • ${place}`,
    '',
  ].join('\r\n');
}

function pdfEscape(raw: string): string {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export function renderLegalAgreementPdf(params: {
  developer: DeveloperProfile;
  profile: RegisteredUserProfile;
  consent?: LegalConsentRecord | null;
}): Buffer {
  const plain = buildLegalAgreementPlainText(params);
  const rawLines = plain.split(/\r?\n/);

  // Wrap lines to 86 characters for crisp Portrait A4 PDF
  const wrapped: string[] = [];
  for (const line of rawLines) {
    if (line.length <= 86) {
      wrapped.push(line);
    } else {
      let rem = line;
      while (rem.length > 86) {
        let cut = rem.lastIndexOf(' ', 86);
        if (cut < 30) cut = 86;
        wrapped.push(rem.slice(0, cut));
        rem = '  ' + rem.slice(cut).trimStart();
      }
      if (rem) wrapped.push(rem);
    }
  }

  const LINES_PER_PAGE = 52;
  const pageCount = Math.max(1, Math.ceil(wrapped.length / LINES_PER_PAGE));
  const streams: string[] = [];

  for (let p = 0; p < pageCount; p++) {
    const slice = wrapped.slice(p * LINES_PER_PAGE, (p + 1) * LINES_PER_PAGE);
    const ops: string[] = [];
    ops.push('0.118 0.227 0.541 rg');
    ops.push('36 786 523 34 re f');
    ops.push('1 1 1 rg');
    ops.push('BT /F2 11 Tf 46 803 Td (FleetChallan — Software Terms, Liability Disclaimer & Dependency Consent) Tj ET');
    ops.push('0.1 0.14 0.2 rg');
    let y = 768;
    for (const ln of slice) {
      const isHeading =
        /^[1-9]\.\s+[A-Z]/.test(ln) ||
        ln.startsWith('IMPORTANT LEGAL NOTICE') ||
        ln.startsWith('BINDING LEGAL INSTRUMENT');
      ops.push(`BT ${isHeading ? '/F2 9 Tf' : '/F1 8.5 Tf'} 40 ${y} Td (${pdfEscape(ln)}) Tj ET`);
      y -= 13.6;
    }
    ops.push('0.45 0.5 0.58 rg');
    ops.push(
      `BT /F1 7.5 Tf 40 24 Td (${pdfEscape(`Indian Legal Compliance & Dependency Consent · Developer: ${params.developer.name} · Page ${p + 1} of ${pageCount}`)}) Tj ET`,
    );
    streams.push(ops.join('\n'));
  }

  const pageIds = streams.map((_, i) => 5 + i * 2);
  const objs: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`,
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
  ];

  for (let i = 0; i < streams.length; i++) {
    const pageId = 5 + i * 2;
    const contentId = 6 + i * 2;
    const st = streams[i];
    objs.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    objs.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(st, 'latin1')} >>\nstream\n${st}\nendstream\nendobj\n`,
    );
  }

  const chunks: string[] = ['%PDF-1.4\n'];
  const offsets: number[] = [0];
  let pos = Buffer.byteLength(chunks[0], 'latin1');
  for (const obj of objs) {
    offsets.push(pos);
    chunks.push(obj);
    pos += Buffer.byteLength(obj, 'latin1');
  }
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let k = 1; k < offsets.length; k++) {
    xref += `${String(offsets[k]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  chunks.push(xref);
  return Buffer.from(chunks.join(''), 'latin1');
}
