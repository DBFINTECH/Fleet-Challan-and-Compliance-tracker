import { useState } from 'react';
import { CheckCircle2, Download, FileText, Scale, ShieldCheck, X } from 'lucide-react';
import type { LegalConsentRecord, RegisteredUserProfile } from '../types/fleet.ts';
import { formatDateTime } from '../utils/format.ts';

interface LegalConsentModalProps {
  profile: RegisteredUserProfile;
  consent: LegalConsentRecord | null;
  /** When true, modal cannot be dismissed until the user signs and clicks I Accept */
  blocking: boolean;
  onAccept: (payload: {
    acceptedByName: string;
    organization: string;
    email: string;
    phone: string;
    place: string;
    dependencyConsent: boolean;
    indemnificationConsent: boolean;
  }) => Promise<void>;
  onClose?: () => void;
}

const DEPENDENCY_ROWS = [
  {
    category: 'Local File System & Storage',
    scope:
      'Reading, creating, modifying, caching, and deleting configuration files, logs, temporary artifacts, and user-designated input/output directories on local or mounted drives.',
    risk: 'User must maintain independent backups of all critical files prior to executing the Software.',
  },
  {
    category: 'Operating System & Hardware APIs',
    scope:
      'Querying system environment variables, CPU/memory allocation, hardware identifiers, clipboard buffers, display/audio interfaces, and background execution processes.',
    risk: 'User confirms administrative authority over the host device and accepts resource consumption impacts.',
  },
  {
    category: 'Network, Internet & External Endpoints',
    scope:
      'Establishing outbound/inbound TCP/IP or HTTPS connections for license verification, update checks, telemetry (if enabled), or user-configured API endpoints (eChallan, Parivahan, Vahan, Virtual Courts).',
    risk: 'User is solely responsible for firewall rules, bandwidth charges, and network security controls.',
  },
  {
    category: 'Third-Party Libraries, SDKs & Runtimes',
    scope:
      'Invoking external runtime engines (Node.js), open-source packages, cloud services, or third-party plugins required as technical dependencies for Software execution.',
    risk: 'Governed by respective third-party licenses; Developer assumes zero liability for third-party defects.',
  },
  {
    category: 'Peripherals & Connected Devices',
    scope:
      'Interfacing with cameras, microphones, printers, USB devices, or serial ports solely when triggered by explicit User workflow actions.',
    risk: 'User controls OS-level permission toggles and physical device connections at all times.',
  },
];

export function LegalConsentModal({
  profile,
  consent,
  blocking,
  onAccept,
  onClose,
}: LegalConsentModalProps) {
  const [acceptedByName, setAcceptedByName] = useState(
    consent?.acceptedByName || profile.contactName || profile.companyName || '',
  );
  const [organization, setOrganization] = useState(
    consent?.organization || profile.companyName || '',
  );
  const [place, setPlace] = useState(consent?.place || profile.cityState || 'India');
  const [dependencyConsent, setDependencyConsent] = useState(Boolean(consent?.dependencyConsent));
  const [indemnificationConsent, setIndemnificationConsent] = useState(
    Boolean(consent?.indemnificationConsent),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const alreadyAccepted = Boolean(consent?.accepted);
  const canSubmit =
    acceptedByName.trim().length >= 2 &&
    organization.trim().length >= 2 &&
    place.trim().length >= 2 &&
    dependencyConsent &&
    indemnificationConsent &&
    !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) {
      setError('Enter signatory details and check both mandatory consent boxes to proceed.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onAccept({
        acceptedByName: acceptedByName.trim(),
        organization: organization.trim(),
        email: profile.email,
        phone: profile.phone,
        place: place.trim(),
        dependencyConsent,
        indemnificationConsent,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record consent.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-consent-title"
    >
      <div className="w-full max-w-4xl max-h-[92vh] bg-white border border-slate-300 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-blue-950 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3">
            <div className="h-9 w-9 rounded-lg bg-white/10 border border-white/20 flex items-center justify-center shrink-0 mt-0.5">
              <Scale className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-200">
                Binding Legal Instrument · Republic of India
              </div>
              <h2 id="legal-consent-title" className="font-display text-base sm:text-lg font-bold">
                Software Terms and Conditions, Liability Disclaimer &amp; Dependency Consent Agreement
              </h2>
              <p className="text-[11px] text-blue-100 mt-0.5">
                Software: <strong>FleetChallan</strong> · Creator / Developer:{' '}
                <strong>Vaibhav Balde (vaibhave.balde@gmail.com)</strong> · Version 1.0-IN-2026
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href="/api/consent/agreement-pdf"
              download
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-white/10 hover:bg-white/20 border border-white/25 rounded-lg whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Download PDF</span>
            </a>
            {!blocking && onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close legal terms dialog"
                className="p-1.5 text-blue-100 hover:text-white rounded-md cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Legal Clauses */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 text-xs text-slate-700 leading-relaxed">
          {/* Important Legal Notice */}
          <div className="p-3.5 bg-slate-50 border-l-4 border-blue-950 rounded-r-lg text-slate-800">
            <p className="font-semibold text-slate-900 uppercase tracking-wide text-[11px] mb-1">
              Important Legal Notice — Read Carefully Before Installation or Use
            </p>
            <p>
              This Terms and Conditions and End-User License Agreement (&ldquo;Agreement&rdquo;) constitutes
              a legally binding electronic contract under the <strong>Indian Contract Act, 1872</strong> and
              the <strong>Information Technology Act, 2000</strong>. By downloading, installing, accessing,
              clicking &ldquo;I Accept,&rdquo; or executing <strong>FleetChallan</strong> (&ldquo;Software&rdquo;),
              you (&ldquo;User&rdquo; or &ldquo;Licensee&rdquo;) unconditionally accept all terms herein, grant
              explicit consent for dependent resource access, and waive claims against the Creator/Developer (
              <strong>Vaibhav Balde</strong>) to the maximum extent permitted under the laws of India. If you
              do not agree, immediately cease all use and uninstall the Software.
            </p>
          </div>

          {/* Section 1 */}
          <section className="space-y-1.5">
            <h3 className="font-display text-xs font-bold text-slate-900 uppercase tracking-wide">
              1. Definitions and Interpretation
            </h3>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                <strong>&ldquo;Creator&rdquo; or &ldquo;Developer&rdquo;</strong> means{' '}
                <strong>Vaibhav Balde</strong> (<span className="font-mono">vaibhave.balde@gmail.com</span>),
                including its individual authors, programmers, contributors, officers, employees, affiliates,
                licensors, and assigns.
              </li>
              <li>
                <strong>&ldquo;Software&rdquo;</strong> means <strong>FleetChallan — RTO &amp; Traffic Challan Tracker</strong>,
                inclusive of all executable binaries, source code, scripts, updates, patches, user interfaces,
                documentation, and bundled libraries.
              </li>
              <li>
                <strong>&ldquo;User&rdquo; or &ldquo;Licensee&rdquo;</strong> means any natural person
                (competent to contract under Section 11 of the Indian Contract Act, 1872) or juristic entity
                that installs, accesses, operates, or derives output from the Software.
              </li>
              <li>
                <strong>&ldquo;Dependents&rdquo; or &ldquo;Dependent Resources&rdquo;</strong> means all host
                hardware components, operating system privileges, file directories, network interfaces, system
                peripherals, APIs, runtime environments, and third-party software packages accessed or utilized
                by the Software.
              </li>
            </ul>
          </section>

          {/* Section 2 */}
          <section className="space-y-1.5">
            <h3 className="font-display text-xs font-bold text-slate-900 uppercase tracking-wide">
              2. Grant of Limited, Non-Exclusive License
            </h3>
            <p>
              Subject to strict compliance with this Agreement, the Developer grants the User a personal,
              revocable, non-exclusive, non-transferable, non-sublicensable license to install and execute the
              Software solely for lawful internal or personal purposes within the territory of India or
              permissible jurisdictions. All title, intellectual property rights, and copyright under the{' '}
              <strong>Copyright Act, 1957</strong> remain exclusively vested in the Developer. The User shall
              not: (a) reverse-engineer, decompile, disassemble, or attempt to derive the source code except as
              permitted by law; (b) rent, lease, lend, sell, redistribute, or host for commercial timesharing;
              (c) remove proprietary notices or disclaimers; or (d) deploy in mission-critical, life-support,
              hazardous, or regulated environments.
            </p>
          </section>

          {/* Section 3 */}
          <section className="space-y-2">
            <h3 className="font-display text-xs font-bold text-slate-900 uppercase tracking-wide">
              3. Explicit Consent for Access to Dependents and System Resources
            </h3>
            <p>
              In accordance with <strong>Section 43 and Section 43A of the Information Technology Act, 2000</strong>{' '}
              and <strong>Section 6 of the Digital Personal Data Protection Act, 2023 (DPDP Act)</strong>, the
              User grants free, specific, informed, unconditional, and unambiguous consent for the Software to
              access, read, write, invoke, or interact with the following Dependent Resources:
            </p>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="bg-blue-950 text-white">
                    <th className="py-2 px-3 font-semibold">Dependent Category</th>
                    <th className="py-2 px-3 font-semibold">Scope of Authorized Access &amp; Technical Operation</th>
                    <th className="py-2 px-3 font-semibold">User Risk &amp; Responsibility</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {DEPENDENCY_ROWS.map((row) => (
                    <tr key={row.category} className="align-top">
                      <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">
                        {row.category}
                      </td>
                      <td className="py-2 px-3 text-slate-700">{row.scope}</td>
                      <td className="py-2 px-3 text-slate-700">{row.risk}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-slate-600">
              <strong>Right to Withdraw Consent:</strong> The User may withdraw consent at any time by
              revoking OS-level permissions or uninstalling the Software, without affecting lawfulness of prior
              operations and without liability to the Developer.
            </p>
          </section>

          {/* Section 4 */}
          <section className="space-y-1.5">
            <h3 className="font-display text-xs font-bold text-slate-900 uppercase tracking-wide">
              4. Compliance with Indian Statutory and Regulatory Framework
            </h3>
            <ol className="list-decimal pl-5 space-y-1">
              <li>
                <strong>Information Technology Act, 2000 &amp; Rules:</strong> User shall not use the Software
                for unauthorized access, data theft, computer contaminants/viruses, or denial-of-service acts
                under Sections 43, 65, 66, 66B–66F, 67, 67A, and 67B, nor violate the IT Rules, 2021.
              </li>
              <li>
                <strong>Digital Personal Data Protection Act, 2023 (DPDP Act):</strong> Where User processes
                third-party personal data, User acts exclusively as the <em>Data Fiduciary</em> with sole
                statutory obligation for verifiable consent, notices, safeguards, and breach reporting.
              </li>
              <li>
                <strong>Bharatiya Nyaya Sanhita, 2023 (BNS):</strong> User shall not deploy the Software for
                cheating, forgery, electronic impersonation, defamation, criminal intimidation, or any offense.
              </li>
              <li>
                <strong>Sectoral &amp; Regulatory Directives:</strong> User ensures independent compliance with
                CERT-In, RBI, SEBI, MoRTH, RTO, and applicable statutory directives.
              </li>
            </ol>
          </section>

          {/* Section 5 */}
          <section className="space-y-1.5">
            <h3 className="font-display text-xs font-bold text-slate-900 uppercase tracking-wide">
              5. Absolute Disclaimer of Warranties (&ldquo;AS-IS&rdquo; and &ldquo;AS-AVAILABLE&rdquo;)
            </h3>
            <p className="uppercase text-[11px] text-slate-800 font-medium">
              TO THE FULLEST EXTENT PERMISSIBLE UNDER APPLICABLE INDIAN LAW, THE SOFTWARE AND ALL ACCOMPANYING
              DOCUMENTATION ARE PROVIDED STRICTLY ON AN &ldquo;AS-IS,&rdquo; &ldquo;WHERE-IS,&rdquo; AND
              &ldquo;AS-AVAILABLE&rdquo; BASIS, WITH ALL FAULTS AND DEFECTS, WITHOUT WARRANTY OF ANY KIND. THE
              DEVELOPER EXPRESSLY DISCLAIMS ALL WARRANTIES, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR
              PURPOSE, TITLE, NON-INFRINGEMENT, ACCURACY OF OUTPUTS, UNINTERRUPTED OPERATION, OR FREEDOM FROM
              BUGS OR VULNERABILITIES. THE USER ASSUMES THE ENTIRE RISK.
            </p>
          </section>

          {/* Section 6 */}
          <section className="space-y-1.5">
            <h3 className="font-display text-xs font-bold text-slate-900 uppercase tracking-wide">
              6. Exclusion and Limitation of Liability
            </h3>
            <p>
              In no event shall the Creator or Developer (<strong>Vaibhav Balde</strong>) be liable to the User
              or any third party for any direct, indirect, incidental, special, consequential, punitive, or
              exemplary damages arising out of or relating to the use, misuse, or inability to use the Software
              or its Dependent Resources—including data loss/corruption, loss of profits, hardware/OS
              malfunction, network outages, or regulatory penalties, statutory fines, tax liabilities, or
              third-party claims incurred by the User due to Software outputs or operational decisions.
            </p>
            <p>
              <strong>Statutory Liability Cap:</strong> If any Indian court or tribunal holds the Developer
              liable notwithstanding the foregoing, aggregate cumulative liability shall strictly not exceed
              the lesser of: (a) actual license fees paid in the preceding 12 months, or (b){' '}
              <strong>Indian Rupees One Thousand (INR 1,000/-)</strong> where provided free of charge.
            </p>
          </section>

          {/* Section 7 */}
          <section className="space-y-1.5 p-3 bg-amber-50/70 border border-amber-200 rounded-lg">
            <h3 className="font-display text-xs font-bold text-slate-900 uppercase tracking-wide">
              7. Comprehensive Indemnification by User (Protection Against User Acts)
            </h3>
            <p>
              In accordance with <strong>Sections 124 and 125 of the Indian Contract Act, 1872</strong>, the
              User agrees to irrevocably defend, indemnify, and hold harmless the Creator/Developer (
              <strong>Vaibhav Balde</strong>) from and against any and all claims, demands, suits, prosecutions,
              losses, damages, liabilities, statutory penalties, costs, and reasonable legal/advocate fees
              arising out of or resulting from: (a) the User&apos;s breach of this Agreement; (b) the
              User&apos;s violation of any Indian statute, rule, or regulatory directive; (c) any unauthorized
              or unlawful processing of personal data or third-party IP infringement committed via the
              Software; or (d) any claim brought by a third party whose system, data, or Dependent Resource was
              accessed or affected by the User&apos;s operation or acts using the Software.
            </p>
          </section>

          {/* Section 8 */}
          <section className="space-y-1.5">
            <h3 className="font-display text-xs font-bold text-slate-900 uppercase tracking-wide">
              8. Termination, Severability, Governing Law &amp; Dispute Resolution
            </h3>
            <p>
              The Developer may terminate this license immediately without notice upon breach; Sections 1, 3,
              4, 5, 6, 7, and 8 survive termination indefinitely. Governed exclusively by the substantive laws
              of the <strong>Republic of India</strong>. Any dispute not amicably resolved within 30 days shall
              be referred to binding arbitration by a sole arbitrator under the{' '}
              <strong>Arbitration and Conciliation Act, 1996</strong>, in English, with seat, venue, and
              exclusive court jurisdiction at <strong>{place || 'India'}</strong>.
            </p>
          </section>

          {/* Section 9 Execution Status */}
          {alreadyAccepted && consent && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-emerald-950">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    Electronically Accepted &amp; Executed by {consent.acceptedByName}
                  </div>
                  <div className="text-[11px] text-emerald-800">
                    {consent.organization} · {consent.place} ·{' '}
                    {consent.acceptedAt ? formatDateTime(consent.acceptedAt) : 'Recorded'} · Version{' '}
                    {consent.version}
                  </div>
                </div>
              </div>
              <a
                href="/api/consent/agreement-pdf"
                download
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-900 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-100"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Download Executed PDF</span>
              </a>
            </div>
          )}
        </div>

        {/* Footer Execution Form */}
        <form
          onSubmit={handleSubmit}
          className="px-5 py-4 bg-slate-50 border-t border-slate-200 space-y-3 shrink-0"
        >
          {error && (
            <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="consent-name" className="block text-[11px] font-medium text-slate-700 mb-0.5">
                User / Authorized Signatory Full Name *
              </label>
              <input
                id="consent-name"
                type="text"
                required
                value={acceptedByName}
                onChange={(e) => setAcceptedByName(e.target.value)}
                placeholder="Full legal name"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="consent-org" className="block text-[11px] font-medium text-slate-700 mb-0.5">
                Organization / Licensee *
              </label>
              <input
                id="consent-org"
                type="text"
                required
                value={organization}
                onChange={(e) => setOrganization(e.target.value)}
                placeholder="Company or entity name"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
              />
            </div>
            <div>
              <label htmlFor="consent-place" className="block text-[11px] font-medium text-slate-700 mb-0.5">
                City / State (Jurisdiction Seat) *
              </label>
              <input
                id="consent-place"
                type="text"
                required
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                placeholder="e.g. Indore, MP, India"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
              />
            </div>
          </div>

          <div className="space-y-2 text-xs text-slate-800">
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={dependencyConsent}
                onChange={(e) => setDependencyConsent(e.target.checked)}
                className="h-4 w-4 mt-0.5 rounded border-slate-300 text-blue-900 shrink-0"
              />
              <span>
                <strong>Section 3 Dependency Consent:</strong> I grant free, specific, informed, unconditional
                consent for FleetChallan to access local files, OS APIs, network endpoints, runtimes, and
                peripherals strictly for software operation (IT Act 2000 &amp; DPDP Act 2023).
              </span>
            </label>

            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={indemnificationConsent}
                onChange={(e) => setIndemnificationConsent(e.target.checked)}
                className="h-4 w-4 mt-0.5 rounded border-slate-300 text-blue-900 shrink-0"
              />
              <span>
                <strong>Sections 5–7 Creator &amp; Developer Protection:</strong> I accept the AS-IS Warranty
                Disclaimer, Limitation of Liability (INR 1,000 cap), and irrevocably indemnify Creator &amp;
                Developer <strong>Vaibhav Balde</strong> against all claims, penalties, or legal consequences
                arising from my acts, data inputs, or use of this Software.
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500">
              Electronic execution recorded with timestamp under Indian Contract Act, 1872 &amp; IT Act, 2000.
            </span>
            <div className="flex items-center gap-2">
              {!blocking && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Close
                </button>
              )}
              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-950 border border-blue-950 hover:bg-blue-900 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <ShieldCheck className="h-4 w-4" />
                <span>
                  {submitting
                    ? 'Recording Consent...'
                    : alreadyAccepted
                      ? 'Update Electronic Consent'
                      : 'I Accept & Execute Agreement'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
