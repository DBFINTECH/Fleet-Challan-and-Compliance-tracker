import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { DeveloperProfile, RegisteredUserProfile } from '../src/types/fleet.ts';
import { buildLegalAgreementPlainText } from './legalAgreement.ts';
import { buildWin7OfflineServerCode } from './win7OfflineServerTemplate.ts';
import { buildAutoCaptchaExtensionFiles } from './autoCaptchaExtension.ts';

export type InstallerArch = 'universal' | 'x86' | 'x64';

interface ZipEntryInput {
  name: string;
  data: Buffer;
  executable?: boolean;
}

// Precomputed standard IEEE 802.3 CRC-32 table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildZipArchive(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 6 });
    const checksum = crc32(uncompressed);

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // compression method: deflate
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressed);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // version made by: Unix
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    const unixMode = entry.executable ? 0o100755 : 0o100644;
    centralHeader.writeUInt32LE((unixMode << 16) >>> 0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function collectDirectoryFiles(
  absDir: string,
  zipPrefix: string,
  out: ZipEntryInput[],
  skipNames: Set<string>,
): void {
  if (!fs.existsSync(absDir)) return;
  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') || skipNames.has(entry.name)) continue;
    const childAbs = path.join(absDir, entry.name);
    const childZip = `${zipPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      collectDirectoryFiles(childAbs, childZip, out, skipNames);
    } else if (entry.isFile()) {
      out.push({
        name: childZip,
        data: fs.readFileSync(childAbs),
      });
    }
  }
}

/** Strip characters that could interpret commands in Windows .bat scripts */
function safeBatchText(value: string): string {
  return String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[&|<>^%!"`]/g, '')
    .trim()
    .slice(0, 120);
}

/** Strip characters that could expand in POSIX .sh double-quoted strings */
function safeShellText(value: string): string {
  return String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[$`"\\;|&<>]/g, '')
    .trim()
    .slice(0, 120);
}

/** Escape text safely for HTML/HTA rendering */
function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getArchLabel(arch: InstallerArch): string {
  if (arch === 'x86') return 'Windows 7-11 32-bit (x86)';
  if (arch === 'x64') return 'Windows 7-11 64-bit (x64)';
  return 'Windows 7-11 Universal (32-bit x86 + 64-bit x64)';
}

function buildWin7SetupHta(params: {
  arch: InstallerArch;
  companyName: string;
  email: string;
  phone: string;
  developerName: string;
  developerEmail: string;
  dateStamp: string;
}): string {
  const editionTitle = escapeHtml(getArchLabel(params.arch));
  const companyHtml = escapeHtml(params.companyName);
  const emailHtml = escapeHtml(params.email);
  const phoneHtml = escapeHtml(params.phone);
  const devHtml = escapeHtml(params.developerName);
  const devEmailHtml = escapeHtml(params.developerEmail);

  return `<!DOCTYPE html>
<html>
<head>
  <meta http-equiv="X-UA-Compatible" content="IE=9" />
  <meta charset="utf-8" />
  <title>FleetChallan Offline Setup Wizard (Windows 7 - Windows 11)</title>
  <HTA:APPLICATION
    ID="FleetChallanSetup"
    APPLICATIONNAME="FleetChallan Offline Setup"
    BORDER="dialog"
    BORDERSTYLE="normal"
    CAPTION="yes"
    MAXIMIZEBUTTON="no"
    MINIMIZEBUTTON="yes"
    SCROLL="auto"
    SINGLEINSTANCE="yes"
    SYSMENU="yes"
    WINDOWSTATE="normal"
  />
  <style type="text/css">
    body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; background: #f1f5f9; color: #0f172a; margin: 0; padding: 0; font-size: 13px; }
    .hdr { background: #1e3a8a; color: #ffffff; padding: 18px 22px; border-bottom: 3px solid #1d4ed8; }
    .hdr h1 { margin: 0; font-size: 19px; font-weight: 700; }
    .hdr p { margin: 4px 0 0 0; font-size: 12px; color: #dbeafe; }
    .wrap { padding: 18px 22px; }
    .card { background: #ffffff; border: 1px solid #cbd5e1; padding: 14px 16px; margin-bottom: 14px; }
    .card h2 { margin: 0 0 8px 0; font-size: 13px; color: #1e3a8a; text-transform: uppercase; letter-spacing: 0.4px; }
    .row { margin-bottom: 6px; }
    .lbl { color: #475569; display: inline-block; width: 135px; }
    .val { font-weight: 600; color: #0f172a; }
    .mono { font-family: Consolas, "Courier New", monospace; font-size: 12px; }
    input[type="text"] { width: 96%; padding: 6px 8px; border: 1px solid #94a3b8; font-family: Consolas, monospace; font-size: 12px; }
    .chk { margin: 6px 0; }
    .status { padding: 10px 12px; border: 1px solid #cbd5e1; background: #f8fafc; font-size: 12px; line-height: 1.5; margin-bottom: 12px; }
    .ok { background: #ecfdf5; border-color: #6ee7b7; color: #065f46; }
    .warn { background: #fffbeb; border-color: #fcd34d; color: #92400e; }
    .err { background: #fef2f2; border-color: #fca5a5; color: #991b1b; }
    .btns { text-align: right; margin-top: 10px; }
    button { padding: 8px 16px; font-size: 13px; font-weight: 600; cursor: pointer; border: 1px solid #1e3a8a; margin-left: 8px; }
    .btn-primary { background: #1e3a8a; color: #ffffff; }
    .btn-secondary { background: #ffffff; color: #1e293b; border-color: #94a3b8; }
    .links { font-size: 11px; color: #334155; margin-top: 6px; }
    .links code { background: #e2e8f0; padding: 1px 4px; }
  </style>
  <script type="text/javascript">
    var shell = new ActiveXObject("WScript.Shell");
    var fso = new ActiveXObject("Scripting.FileSystemObject");
    var PREFERRED_ARCH = "${params.arch}";
    var detectedArch = "x86";
    var isWin7 = false;
    var nodePathFound = "";
    var sourceDir = "";

    function getSourceDir() {
      var href = String(window.location.href || window.location.pathname || "");
      href = href.replace(/^file:\\/\\/\\//i, "").replace(/^file:\\/\\//i, "");
      try { href = decodeURIComponent(href); } catch (e) { href = unescape(href); }
      if (href.charAt(0) === "/" && href.charAt(2) === ":") href = href.substr(1);
      href = href.replace(/\\//g, "\\\\");
      return fso.GetParentFolderName(href);
    }

    function detectSystem() {
      try {
        window.resizeTo(720, 740);
      } catch (e) {}

      sourceDir = getSourceDir();
      var procArch = String(shell.ExpandEnvironmentStrings("%PROCESSOR_ARCHITECTURE%")).toUpperCase();
      var wow64 = String(shell.ExpandEnvironmentStrings("%PROCESSOR_ARCHITEW6432%")).toUpperCase();
      if (procArch.indexOf("64") >= 0 || wow64.indexOf("64") >= 0) {
        detectedArch = "x64";
      } else {
        detectedArch = "x86";
      }

      var osVer = "";
      try {
        var exec = shell.Exec("cmd /c ver");
        osVer = exec.StdOut.ReadAll().replace(/[\\r\\n]+/g, " ").replace(/^\\s+|\\s+$/g, "");
      } catch (e) {
        osVer = "Windows";
      }
      isWin7 = osVer.indexOf("6.1.") >= 0;

      document.getElementById("sysInfo").innerHTML =
        escapeText(osVer) + " | Architecture: <b>" + (detectedArch === "x64" ? "64-bit (x64)" : "32-bit (x86)") + "</b>";

      var localApp = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%");
      if (!localApp || localApp.indexOf("%") >= 0) {
        localApp = shell.ExpandEnvironmentStrings("%USERPROFILE%");
      }
      document.getElementById("installDir").value = localApp + "\\\\FleetChallan";

      nodePathFound = findNodeExecutable();
      var box = document.getElementById("nodeStatus");
      if (nodePathFound) {
        box.className = "status ok";
        box.innerHTML = "<b>Runtime Ready (Zero npm install needed):</b><br/>Detected Node.js at <span class='mono'>" + escapeText(nodePathFound) + "</span>";
      } else {
        box.className = "status warn";
        var recUrl = isWin7
          ? (detectedArch === "x64"
              ? "https://nodejs.org/dist/v13.14.0/node-v13.14.0-x64.msi"
              : "https://nodejs.org/dist/v13.14.0/node-v13.14.0-x86.msi")
          : (detectedArch === "x64"
              ? "https://nodejs.org/dist/v20.18.1/node-v20.18.1-x64.msi"
              : "https://nodejs.org/dist/v20.18.1/node-v20.18.1-x86.msi");
        box.innerHTML =
          "<b>Node.js runtime not yet detected on this PC.</b><br/>" +
          "Install the matching one-time runtime (or drop portable <code>node.exe</code> in <code>runtime\\\\" + detectedArch + "\\\\</code>):<br/>" +
          "<span class='mono'>" + recUrl + "</span>";
      }
    }

    function escapeText(s) {
      return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }

    function findNodeExecutable() {
      var candidates = [];
      if (PREFERRED_ARCH === "x86") {
        candidates.push(sourceDir + "\\\\runtime\\\\x86\\\\node.exe");
      } else if (PREFERRED_ARCH === "x64") {
        candidates.push(sourceDir + "\\\\runtime\\\\x64\\\\node.exe");
      } else {
        candidates.push(sourceDir + "\\\\runtime\\\\" + detectedArch + "\\\\node.exe");
        candidates.push(sourceDir + "\\\\runtime\\\\x86\\\\node.exe");
        candidates.push(sourceDir + "\\\\runtime\\\\x64\\\\node.exe");
      }
      candidates.push(shell.ExpandEnvironmentStrings("%ProgramFiles%") + "\\\\nodejs\\\\node.exe");
      candidates.push(shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") + "\\\\nodejs\\\\node.exe");
      candidates.push("C:\\\\Program Files\\\\nodejs\\\\node.exe");
      candidates.push("C:\\\\Program Files (x86)\\\\nodejs\\\\node.exe");

      for (var i = 0; i < candidates.length; i++) {
        try {
          if (candidates[i] && candidates[i].indexOf("%") < 0 && fso.FileExists(candidates[i])) {
            return candidates[i];
          }
        } catch (e) {}
      }

      try {
        var ex = shell.Exec("cmd /c where node 2>nul");
        var out = ex.StdOut.ReadAll().replace(/\\r/g, "").split("\\n")[0];
        if (out && fso.FileExists(out)) return out;
      } catch (e) {}
      return "";
    }

    function copyFolderRecursive(src, dst) {
      if (!fso.FolderExists(src)) return;
      if (!fso.FolderExists(dst)) fso.CreateFolder(dst);
      var folder = fso.GetFolder(src);
      var files = new Enumerator(folder.Files);
      for (; !files.atEnd(); files.moveNext()) {
        var f = files.item();
        fso.CopyFile(f.Path, dst + "\\\\" + f.Name, true);
      }
      var subs = new Enumerator(folder.SubFolders);
      for (; !subs.atEnd(); subs.moveNext()) {
        var sf = subs.item();
        copyFolderRecursive(sf.Path, dst + "\\\\" + sf.Name);
      }
    }

    function ensureFolderTree(dirPath) {
      if (fso.FolderExists(dirPath)) return;
      var parent = fso.GetParentFolderName(dirPath);
      if (parent && !fso.FolderExists(parent)) ensureFolderTree(parent);
      fso.CreateFolder(dirPath);
    }

    function createShortcut(lnkPath, targetPath, args, workingDir, desc) {
      var sc = shell.CreateShortcut(lnkPath);
      sc.TargetPath = targetPath;
      if (args) sc.Arguments = args;
      sc.WorkingDirectory = workingDir;
      sc.Description = desc;
      sc.IconLocation = shell.ExpandEnvironmentStrings("%SystemRoot%") + "\\\\System32\\\\shell32.dll,13";
      sc.Save();
    }

    function stopExistingServer() {
      try {
        var wmi = GetObject("winmgmts:\\\\\\\\.\\\\root\\\\cimv2");
        var procs = wmi.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'node.exe'");
        var en = new Enumerator(procs);
        for (; !en.atEnd(); en.moveNext()) {
          var p = en.item();
          if (p.CommandLine && String(p.CommandLine).toLowerCase().indexOf("offline-server.cjs") >= 0) {
            try { p.Terminate(); } catch (e) {}
          }
        }
      } catch (e) {}
    }

    function runInstall() {
      var log = document.getElementById("installLog");
      var targetDir = String(document.getElementById("installDir").value || "")
        .replace(/^\\s+|\\s+$/g, "")
        .replace(/\\\\+$/, "");
      if (!targetDir || targetDir.length < 4) {
        log.className = "status err";
        log.innerHTML = "Please enter a valid destination folder path.";
        return;
      }

      if (!document.getElementById("chkLegalConsent").checked) {
        log.className = "status err";
        log.innerHTML = "<b>Consent Required:</b> You must read and accept the Software Terms, Liability Disclaimer, Dependency Consent &amp; Creator/Developer Indemnification Agreement (India) before installing.";
        return;
      }

      // Guard against double-clicking Setup directly inside an unextracted ZIP preview!
      var reqServer = sourceDir + "\\\\offline-server.cjs";
      var reqVbs = sourceDir + "\\\\Start-FleetChallan-Silent.vbs";
      var reqDist = sourceDir + "\\\\dist\\\\index.html";
      if (!fso.FileExists(reqServer) || !fso.FileExists(reqVbs) || !fso.FileExists(reqDist)) {
        log.className = "status err";
        log.innerHTML =
          "<b>Please extract the ZIP file first!</b><br/>" +
          "Setup was launched from a temporary ZIP preview folder (<span class='mono'>" + escapeText(sourceDir) + "</span>) where companion files are missing.<br/>" +
          "<b>Fix:</b> Right-click the downloaded <code>.zip</code> file &rarr; click <b>Extract All...</b> &rarr; open the extracted folder &rarr; double-click <b>FleetChallan-Setup.hta</b> again.";
        return;
      }

      try {
        log.className = "status";
        log.innerHTML = "Stopping any previous FleetChallan instance and installing to <span class='mono'>" + escapeText(targetDir) + "</span> ...";
        stopExistingServer();
        ensureFolderTree(targetDir);

        var singleFiles = [
          "offline-server.cjs",
          "Start-FleetChallan-Silent.vbs",
          "Start-FleetChallan-Console.bat",
          "Stop-FleetChallan.bat",
          "Uninstall-FleetChallan.bat",
          "Launch-FleetChallan-Online-Web.url",
          ".env.example",
          "INSTALLER-MANIFEST.json",
          "README-WINDOWS-7-11-OFFLINE.txt",
          "TERMS-AND-CONSENT-INDIA.txt"
        ];
        for (var i = 0; i < singleFiles.length; i++) {
          var sFile = sourceDir + "\\\\" + singleFiles[i];
          if (fso.FileExists(sFile)) {
            fso.CopyFile(sFile, targetDir + "\\\\" + singleFiles[i], true);
          }
        }

        if (!fso.FileExists(targetDir + "\\\\.env") && fso.FileExists(sourceDir + "\\\\.env.example")) {
          fso.CopyFile(sourceDir + "\\\\.env.example", targetDir + "\\\\.env", false);
        }

        copyFolderRecursive(sourceDir + "\\\\dist", targetDir + "\\\\dist");

        if (fso.FolderExists(sourceDir + "\\\\chrome-autofill-extension")) {
          copyFolderRecursive(sourceDir + "\\\\chrome-autofill-extension", targetDir + "\\\\chrome-autofill-extension");
        }

        if (fso.FolderExists(sourceDir + "\\\\runtime")) {
          copyFolderRecursive(sourceDir + "\\\\runtime", targetDir + "\\\\runtime");
        }

        // Preserve existing fleet-store.json on upgrade so user data is never overwritten
        if (fso.FolderExists(sourceDir + "\\\\data")) {
          ensureFolderTree(targetDir + "\\\\data");
          if (fso.FileExists(sourceDir + "\\\\data\\\\fleet-store.json") && !fso.FileExists(targetDir + "\\\\data\\\\fleet-store.json")) {
            fso.CopyFile(sourceDir + "\\\\data\\\\fleet-store.json", targetDir + "\\\\data\\\\fleet-store.json", false);
          }
        }

        var vbsInstalled = fso.FileExists(targetDir + "\\\\Start-FleetChallan-Silent.vbs");
        var wscriptPath = shell.ExpandEnvironmentStrings("%SystemRoot%") + "\\\\System32\\\\wscript.exe";
        var launchTarget = vbsInstalled ? wscriptPath : (targetDir + "\\\\Start-FleetChallan-Console.bat");
        var launchArgs = vbsInstalled ? ('"' + targetDir + '\\\\Start-FleetChallan-Silent.vbs"') : "";

        if (document.getElementById("chkDesktop").checked) {
          var desktop = shell.SpecialFolders("Desktop");
          createShortcut(
            desktop + "\\\\FleetChallan.lnk",
            launchTarget,
            launchArgs,
            targetDir,
            "FleetChallan — Offline Installed, Online Workable RTO & Challan Tracker"
          );
          if (fso.FileExists(targetDir + "\\\\Launch-FleetChallan-Online-Web.url")) {
            fso.CopyFile(targetDir + "\\\\Launch-FleetChallan-Online-Web.url", desktop + "\\\\FleetChallan (Online Web).url", true);
          }
        }

        if (document.getElementById("chkStartMenu").checked) {
          var programs = shell.SpecialFolders("Programs") + "\\\\FleetChallan";
          ensureFolderTree(programs);
          createShortcut(
            programs + "\\\\FleetChallan.lnk",
            launchTarget,
            launchArgs,
            targetDir,
            "Launch FleetChallan (Offline Installed / Online Workable)"
          );
          createShortcut(
            programs + "\\\\FleetChallan (Console Mode).lnk",
            targetDir + "\\\\Start-FleetChallan-Console.bat",
            "",
            targetDir,
            "Launch FleetChallan with Diagnostics Console"
          );
          if (fso.FileExists(targetDir + "\\\\Launch-FleetChallan-Online-Web.url")) {
            fso.CopyFile(targetDir + "\\\\Launch-FleetChallan-Online-Web.url", programs + "\\\\FleetChallan (Online Web).url", true);
          }
          createShortcut(
            programs + "\\\\Stop FleetChallan.lnk",
            targetDir + "\\\\Stop-FleetChallan.bat",
            "",
            targetDir,
            "Stop FleetChallan Background Server"
          );
          createShortcut(
            programs + "\\\\Uninstall FleetChallan.lnk",
            targetDir + "\\\\Uninstall-FleetChallan.bat",
            "",
            targetDir,
            "Uninstall FleetChallan"
          );
        }

        log.className = "status ok";
        log.innerHTML =
          "<b>Installation completed successfully!</b><br/>" +
          "Installed to: <span class='mono'>" + escapeText(targetDir) + "</span> (All 42 All-India Traffic &amp; RTO portals included)<br/>" +
          (nodePathFound
            ? "Starting FleetChallan at <b>http://127.0.0.1:3000</b> (works online &amp; offline)..."
            : "Install Node.js from the link above, then double-click the <b>FleetChallan</b> Desktop icon.");

        if (document.getElementById("chkLaunch").checked && nodePathFound) {
          if (vbsInstalled) {
            shell.Run('"' + wscriptPath + '" "' + targetDir + '\\\\Start-FleetChallan-Silent.vbs"', 1, false);
          } else {
            shell.Run('"' + targetDir + '\\\\Start-FleetChallan-Console.bat"', 1, false);
          }
        }
      } catch (err) {
        log.className = "status err";
        log.innerHTML = "<b>Installation error:</b> " + escapeText(err.message || String(err));
      }
    }
  </script>
</head>
<body onload="detectSystem()">
  <div class="hdr">
    <h1>FleetChallan — Offline Desktop Setup</h1>
    <p>${editionTitle} · Zero-npm Offline Edition · Build ${params.dateStamp}</p>
  </div>

  <div class="wrap">
    <div class="card">
      <h2>License &amp; System Compatibility</h2>
      <div class="row"><span class="lbl">Registered Operator:</span> <span class="val">${companyHtml}</span></div>
      <div class="row"><span class="lbl">Registered Contact:</span> <span class="val mono">${emailHtml} / ${phoneHtml}</span></div>
      <div class="row"><span class="lbl">Software Developer:</span> <span class="val">${devHtml} (${devEmailHtml})</span></div>
      <div class="row"><span class="lbl">Detected Windows:</span> <span class="val" id="sysInfo">Detecting...</span></div>
    </div>

    <div id="nodeStatus" class="status">Checking Windows 7-11 offline runtime...</div>

    <div class="card">
      <h2>Installation Folder &amp; Shortcuts</h2>
      <div class="row">
        <label for="installDir">Destination Folder (No Admin Rights Required):</label><br/>
        <input id="installDir" type="text" value="" />
      </div>
      <div class="chk"><label><input id="chkDesktop" type="checkbox" checked="checked" /> Create Desktop Shortcut (FleetChallan)</label></div>
      <div class="chk"><label><input id="chkStartMenu" type="checkbox" checked="checked" /> Create Start Menu Shortcuts (Launch / Stop / Uninstall)</label></div>
      <div class="chk"><label><input id="chkLaunch" type="checkbox" checked="checked" /> Launch FleetChallan immediately after installation</label></div>
    </div>

    <div class="card">
      <h2>Binding Legal Terms, Dependency Consent &amp; Developer Protection (India)</h2>
      <div style="max-height: 92px; overflow-y: auto; border: 1px solid #cbd5e1; background: #f8fafc; padding: 8px 10px; font-size: 11px; line-height: 1.45; color: #334155; margin-bottom: 8px;">
        <b>BINDING AGREEMENT (Indian Contract Act 1872, IT Act 2000, DPDP Act 2023, BNS 2023):</b>
        This Software is licensed strictly <b>AS-IS</b> by Creator/Developer <b>${devHtml} (${devEmailHtml})</b>.
        By installing, you grant explicit consent for FleetChallan to access local files, OS APIs, HTTPS network endpoints (Parivahan, Vahan, Virtual Courts, eChallan.app), and Node.js runtimes at your sole risk.
        The Creator/Developer assumes <b>ZERO liability</b> for any user act, omission, statutory/RTO penalty, data loss, or misuse (aggregate cap INR 1,000), and you agree to <b>fully indemnify and hold harmless ${devHtml}</b> under Sections 124-125 of the Indian Contract Act, 1872. Full agreement is included in <code>TERMS-AND-CONSENT-INDIA.txt</code>.
      </div>
      <div class="chk"><label style="font-weight: 600; color: #0f172a;"><input id="chkLegalConsent" type="checkbox" /> I accept the Terms &amp; Conditions, Dependency Consent, AS-IS Disclaimer &amp; Creator/Developer Indemnification (India).</label></div>
    </div>

    <div id="installLog" class="status">Ready to install FleetChallan completely offline (no internet or npm install required).</div>

    <div class="btns">
      <button type="button" class="btn-secondary" onclick="window.close()">Close</button>
      <button type="button" class="btn-primary" onclick="runInstall()">Accept &amp; Install FleetChallan</button>
    </div>
  </div>
</body>
</html>
`;
}

function buildUniversalWin7BatchInstaller(params: {
  arch: InstallerArch;
  companyName: string;
  email: string;
  phone: string;
  developerName: string;
  developerEmail: string;
}): string {
  const safeCompany = safeBatchText(params.companyName);
  const safeEmail = safeBatchText(params.email);
  const safePhone = safeBatchText(params.phone);
  const safeDev = safeBatchText(params.developerName);
  const safeDevEmail = safeBatchText(params.developerEmail);
  const defaultArch = params.arch === 'x86' ? 'x86' : params.arch === 'x64' ? 'x64' : 'auto';

  return [
    '@echo off',
    'setlocal EnableDelayedExpansion',
    'title FleetChallan Offline Installer (Windows 7 - Windows 11 32/64-bit)',
    'cd /d "%~dp0"',
    'echo ========================================================================',
    'echo   FLEETCHALLAN - OFFLINE DESKTOP INSTALLER (WINDOWS 7 SP1 TO WIN 11)',
    `echo   Edition       : ${safeBatchText(getArchLabel(params.arch))}`,
    `echo   Registered To : ${safeCompany}`,
    `echo   Contact       : ${safeEmail} / ${safePhone}`,
    `echo   Developer     : ${safeDev} (${safeDevEmail})`,
    'echo ========================================================================',
    'echo.',
    '',
    'REM --- 1. Detect Windows CPU Architecture (32-bit x86 vs 64-bit x64) ---',
    `set "TARGET_ARCH=${defaultArch}"`,
    'if /I "%~1"=="x86" set "TARGET_ARCH=x86"',
    'if /I "%~1"=="x64" set "TARGET_ARCH=x64"',
    'set "DETECTED_ARCH=x86"',
    'if /I "%PROCESSOR_ARCHITECTURE%"=="AMD64" set "DETECTED_ARCH=x64"',
    'if /I "%PROCESSOR_ARCHITEW6432%"=="AMD64" set "DETECTED_ARCH=x64"',
    'if /I "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "DETECTED_ARCH=x64"',
    'if /I "%TARGET_ARCH%"=="auto" set "TARGET_ARCH=%DETECTED_ARCH%"',
    '',
    'set "IS_WIN7=0"',
    'ver | findstr /C:"6.1." >nul && set "IS_WIN7=1"',
    'echo [INFO] Detected Windows OS Architecture : %DETECTED_ARCH% (Install Target: %TARGET_ARCH%)',
    'if "%IS_WIN7%"=="1" echo [INFO] Windows 7 SP1 detected - using zero-dependency Win7 offline mode.',
    '',
    'REM --- 2. Locate Portable or System Node.js Runtime (NO npm install needed!) ---',
    'set "NODE_BIN="',
    'if exist "%~dp0runtime\\%TARGET_ARCH%\\node.exe" set "NODE_BIN=%~dp0runtime\\%TARGET_ARCH%\\node.exe"',
    'if not defined NODE_BIN if exist "%~dp0runtime\\x86\\node.exe" set "NODE_BIN=%~dp0runtime\\x86\\node.exe"',
    'if not defined NODE_BIN if exist "%~dp0runtime\\x64\\node.exe" set "NODE_BIN=%~dp0runtime\\x64\\node.exe"',
    'if not defined NODE_BIN (',
    '  for /f "delims=" %%I in (\'where node 2^>nul\') do (',
    '    if not defined NODE_BIN set "NODE_BIN=%%I"',
    '  )',
    ')',
    'if not defined NODE_BIN if exist "%ProgramFiles%\\nodejs\\node.exe" set "NODE_BIN=%ProgramFiles%\\nodejs\\node.exe"',
    'if not defined NODE_BIN if exist "%ProgramFiles(x86)%\\nodejs\\node.exe" set "NODE_BIN=%ProgramFiles(x86)%\\nodejs\\node.exe"',
    '',
    'if not defined NODE_BIN (',
    '  echo.',
    '  echo [ACTION REQUIRED] Node.js runtime was not found on this PC.',
    '  echo FleetChallan requires ZERO npm install, only a one-time Node.js runtime:',
    '  echo.',
    '  if "%IS_WIN7%"=="1" (',
    '    if /I "%TARGET_ARCH%"=="x64" (',
    '      echo   Windows 7 64-bit ^(x64^): https://nodejs.org/dist/v13.14.0/node-v13.14.0-x64.msi',
    '    ) else (',
    '      echo   Windows 7 32-bit ^(x86^): https://nodejs.org/dist/v13.14.0/node-v13.14.0-x86.msi',
    '    )',
    '  ) else (',
    '    if /I "%TARGET_ARCH%"=="x64" (',
    '      echo   Windows 8.1/10/11 64-bit ^(x64^): https://nodejs.org/dist/v20.18.1/node-v20.18.1-x64.msi',
    '    ) else (',
    '      echo   Windows 8.1/10/11 32-bit ^(x86^): https://nodejs.org/dist/v20.18.1/node-v20.18.1-x86.msi',
    '    )',
    '  )',
    '  echo.',
    '  echo Or copy a portable node.exe into runtime\\%TARGET_ARCH%\\node.exe and re-run.',
    '  echo.',
    '  pause',
    '  exit /b 1',
    ')',
    'echo [OK] Runtime found: %NODE_BIN%',
    '',
    'REM --- 0. Verify Installer Was Extracted (Not Run Directly Inside a ZIP Preview) ---',
    'if not exist "%~dp0offline-server.cjs" (',
    '  echo.',
    '  echo [ERROR] Please EXTRACT the downloaded ZIP archive before running Setup!',
    '  echo Right-click the .zip file ^> click "Extract All..." ^> open the extracted folder',
    '  echo and run Install-FleetChallan-Win7-11.bat again.',
    '  echo.',
    '  pause',
    '  exit /b 1',
    ')',
    'if not exist "%~dp0Start-FleetChallan-Silent.vbs" (',
    '  echo [ERROR] Companion file Start-FleetChallan-Silent.vbs missing. Extract the full ZIP first.',
    '  pause',
    '  exit /b 1',
    ')',
    '',
    'REM --- 2B. Mandatory Legal Terms, Liability Disclaimer & Dependency Consent (India) ---',
    'set "CONSENT_OK=0"',
    'if /I "%~1"=="/ACCEPT" set "CONSENT_OK=1"',
    'if /I "%~2"=="/ACCEPT" set "CONSENT_OK=1"',
    'if "%CONSENT_OK%"=="0" (',
    '  echo.',
    '  echo ========================================================================',
    '  echo   TERMS, LIABILITY DISCLAIMER ^& DEPENDENCY CONSENT ^(REPUBLIC OF INDIA^)',
    '  echo ========================================================================',
    `  echo   Creator/Developer: ${safeDev} ^(${safeDevEmail}^)`,
    '  echo   1. Provided AS-IS with zero warranties ^(Indian Contract Act 1872 / IT Act 2000^).',
    '  echo   2. Explicit consent granted for local storage, OS APIs, HTTPS portals ^& Node.js.',
    '  echo   3. Creator/Developer has ZERO liability for user acts, misuse, data loss, or fines',
    '  echo      ^(aggregate cap INR 1,000^). User fully indemnifies Creator/Developer ^(Sec 124-125^).',
    '  echo   4. Full legal text is in TERMS-AND-CONSENT-INDIA.txt.',
    '  echo.',
    '  set /p "USER_AGREE=Type ACCEPT and press Enter to agree and install (anything else cancels): "',
    '  if /I not "!USER_AGREE!"=="ACCEPT" (',
    '    echo [CANCELLED] Installation aborted because Terms ^& Consent were not accepted.',
    '    pause',
    '    exit /b 1',
    '  )',
    ')',
    '',
    'REM --- 3. Install to Per-User AppData Folder (Works on Win7-11 without Admin UAC) ---',
    'set "INSTALL_DIR=%LOCALAPPDATA%\\FleetChallan"',
    'if "%LOCALAPPDATA%"=="" set "INSTALL_DIR=%USERPROFILE%\\FleetChallan"',
    'if exist "%~dp0Stop-FleetChallan.bat" call "%~dp0Stop-FleetChallan.bat" >nul 2>nul',
    'echo [1/4] Installing files to "%INSTALL_DIR%" ...',
    'if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"',
    'if not exist "%INSTALL_DIR%\\dist" mkdir "%INSTALL_DIR%\\dist"',
    'if not exist "%INSTALL_DIR%\\data" mkdir "%INSTALL_DIR%\\data"',
    '',
    'copy /Y "%~dp0offline-server.cjs" "%INSTALL_DIR%\\offline-server.cjs" >nul',
    'copy /Y "%~dp0Start-FleetChallan-Silent.vbs" "%INSTALL_DIR%\\Start-FleetChallan-Silent.vbs" >nul',
    'copy /Y "%~dp0Start-FleetChallan-Console.bat" "%INSTALL_DIR%\\Start-FleetChallan-Console.bat" >nul',
    'copy /Y "%~dp0Stop-FleetChallan.bat" "%INSTALL_DIR%\\Stop-FleetChallan.bat" >nul',
    'copy /Y "%~dp0Uninstall-FleetChallan.bat" "%INSTALL_DIR%\\Uninstall-FleetChallan.bat" >nul',
    'if exist "%~dp0Launch-FleetChallan-Online-Web.url" copy /Y "%~dp0Launch-FleetChallan-Online-Web.url" "%INSTALL_DIR%\\Launch-FleetChallan-Online-Web.url" >nul',
    'if exist "%~dp0.env.example" copy /Y "%~dp0.env.example" "%INSTALL_DIR%\\.env.example" >nul',
    'if exist "%~dp0INSTALLER-MANIFEST.json" copy /Y "%~dp0INSTALLER-MANIFEST.json" "%INSTALL_DIR%\\INSTALLER-MANIFEST.json" >nul',
    'if exist "%~dp0README-WINDOWS-7-11-OFFLINE.txt" copy /Y "%~dp0README-WINDOWS-7-11-OFFLINE.txt" "%INSTALL_DIR%\\README-WINDOWS-7-11-OFFLINE.txt" >nul',
    'if exist "%~dp0TERMS-AND-CONSENT-INDIA.txt" copy /Y "%~dp0TERMS-AND-CONSENT-INDIA.txt" "%INSTALL_DIR%\\TERMS-AND-CONSENT-INDIA.txt" >nul',
    'if not exist "%INSTALL_DIR%\\.env" if exist "%~dp0.env.example" copy /Y "%~dp0.env.example" "%INSTALL_DIR%\\.env" >nul',
    '',
    'echo [2/4] Copying prebuilt web interface with all 42 Traffic ^& RTO portals (zero npm install)...',
    'if exist "%~dp0dist" xcopy /E /I /Y /Q "%~dp0dist\\*" "%INSTALL_DIR%\\dist\\" >nul',
    'if exist "%~dp0chrome-autofill-extension" xcopy /E /I /Y /Q "%~dp0chrome-autofill-extension\\*" "%INSTALL_DIR%\\chrome-autofill-extension\\" >nul',
    'if exist "%~dp0runtime" xcopy /E /I /Y /Q "%~dp0runtime\\*" "%INSTALL_DIR%\\runtime\\" >nul',
    '',
    'REM Preserve existing fleet database if already installed',
    'if not exist "%INSTALL_DIR%\\data\\fleet-store.json" (',
    '  if exist "%~dp0data\\fleet-store.json" copy /Y "%~dp0data\\fleet-store.json" "%INSTALL_DIR%\\data\\fleet-store.json" >nul',
    ')',
    '',
    'echo [3/4] Creating Desktop and Start Menu shortcuts (Win7-11 native VBScript)...',
    'set "MKSC=%TEMP%\\fc_mkshortcut_%RANDOM%.vbs"',
    '> "%MKSC%" echo Set ws = CreateObject("WScript.Shell")',
    '>> "%MKSC%" echo Set fso = CreateObject("Scripting.FileSystemObject")',
    '>> "%MKSC%" echo installDir = "%INSTALL_DIR%"',
    '>> "%MKSC%" echo wscriptExe = ws.ExpandEnvironmentStrings("%%SystemRoot%%") ^& "\\System32\\wscript.exe"',
    '>> "%MKSC%" echo iconLoc = ws.ExpandEnvironmentStrings("%%SystemRoot%%") ^& "\\System32\\shell32.dll,13"',
    '>> "%MKSC%" echo vbsFile = installDir ^& "\\Start-FleetChallan-Silent.vbs"',
    '>> "%MKSC%" echo Set d = ws.CreateShortcut(ws.SpecialFolders("Desktop") ^& "\\FleetChallan.lnk")',
    '>> "%MKSC%" echo If fso.FileExists(vbsFile) Then',
    '>> "%MKSC%" echo   d.TargetPath = wscriptExe',
    '>> "%MKSC%" echo   d.Arguments = """" ^& vbsFile ^& """"',
    '>> "%MKSC%" echo Else',
    '>> "%MKSC%" echo   d.TargetPath = installDir ^& "\\Start-FleetChallan-Console.bat"',
    '>> "%MKSC%" echo End If',
    '>> "%MKSC%" echo d.WorkingDirectory = installDir',
    '>> "%MKSC%" echo d.Description = "FleetChallan Offline Installed / Online Workable"',
    '>> "%MKSC%" echo d.IconLocation = iconLoc',
    '>> "%MKSC%" echo d.Save',
    '>> "%MKSC%" echo If fso.FileExists(installDir ^& "\\Launch-FleetChallan-Online-Web.url") Then fso.CopyFile installDir ^& "\\Launch-FleetChallan-Online-Web.url", ws.SpecialFolders("Desktop") ^& "\\FleetChallan (Online Web).url", True',
    '>> "%MKSC%" echo sm = ws.SpecialFolders("Programs") ^& "\\FleetChallan"',
    '>> "%MKSC%" echo If Not fso.FolderExists(sm) Then fso.CreateFolder(sm)',
    '>> "%MKSC%" echo Set s1 = ws.CreateShortcut(sm ^& "\\FleetChallan.lnk")',
    '>> "%MKSC%" echo If fso.FileExists(vbsFile) Then',
    '>> "%MKSC%" echo   s1.TargetPath = wscriptExe',
    '>> "%MKSC%" echo   s1.Arguments = """" ^& vbsFile ^& """"',
    '>> "%MKSC%" echo Else',
    '>> "%MKSC%" echo   s1.TargetPath = installDir ^& "\\Start-FleetChallan-Console.bat"',
    '>> "%MKSC%" echo End If',
    '>> "%MKSC%" echo s1.WorkingDirectory = installDir',
    '>> "%MKSC%" echo s1.IconLocation = iconLoc',
    '>> "%MKSC%" echo s1.Save',
    '>> "%MKSC%" echo Set s2 = ws.CreateShortcut(sm ^& "\\Stop FleetChallan.lnk")',
    '>> "%MKSC%" echo s2.TargetPath = installDir ^& "\\Stop-FleetChallan.bat"',
    '>> "%MKSC%" echo s2.WorkingDirectory = installDir',
    '>> "%MKSC%" echo s2.Save',
    '>> "%MKSC%" echo Set s3 = ws.CreateShortcut(sm ^& "\\Uninstall FleetChallan.lnk")',
    '>> "%MKSC%" echo s3.TargetPath = installDir ^& "\\Uninstall-FleetChallan.bat"',
    '>> "%MKSC%" echo s3.WorkingDirectory = installDir',
    '>> "%MKSC%" echo s3.Save',
    'cscript //nologo "%MKSC%"',
    'del /q "%MKSC%" >nul 2>nul',
    '',
    'echo [4/4] Configuring Multi-System LAN Access (Port 3000) ^& Launching FleetChallan...',
    'netsh advfirewall firewall delete rule name="FleetChallan Multi-System LAN (Port 3000)" >nul 2>nul',
    'netsh advfirewall firewall add rule name="FleetChallan Multi-System LAN (Port 3000)" dir=in action=allow protocol=TCP localport=3000 profile=private,domain >nul 2>nul',
    'set "LAN_IP="',
    'for /f "tokens=2 delims=:" %%I in (\'ipconfig ^| findstr /i "IPv4"\') do (',
    '  if not defined LAN_IP set "LAN_IP=%%I"',
    ')',
    'if defined LAN_IP set "LAN_IP=%LAN_IP: =%"',
    'if exist "%INSTALL_DIR%\\Start-FleetChallan-Silent.vbs" (',
    '  "%SystemRoot%\\System32\\wscript.exe" "%INSTALL_DIR%\\Start-FleetChallan-Silent.vbs"',
    ') else (',
    '  start "" "%INSTALL_DIR%\\Start-FleetChallan-Console.bat"',
    ')',
    'echo.',
    'echo ========================================================================',
    'echo   Installation Complete! (Multi-System LAN Network Ready)',
    'echo   Installed Folder : %INSTALL_DIR%',
    'echo   Desktop Shortcut : FleetChallan (+ Online Web shortcut)',
    'echo   This PC URL      : http://127.0.0.1:3000',
    'if defined LAN_IP echo   Other PCs / LAN  : http://%LAN_IP%:3000',
    'echo ========================================================================',
    'echo.',
    'pause',
    '',
  ].join('\r\n');
}

function buildSilentLauncherVbs(arch: InstallerArch): string {
  const prefArch = arch === 'x86' ? 'x86' : arch === 'x64' ? 'x64' : 'auto';
  return [
    'Option Explicit',
    'Dim ws, fso, appDir, serverJs, procArch, wow64, arch, nodeExe, candidates, i, cmd, wmi, procs, p, alreadyRunning',
    'Set ws = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'appDir = fso.GetParentFolderName(WScript.ScriptFullName)',
    'serverJs = appDir & "\\offline-server.cjs"',
    '',
    'If Not fso.FileExists(serverJs) Then',
    '  MsgBox "FleetChallan server file is missing at: " & serverJs & vbCrLf & "Please extract the ZIP file completely and re-run Install-FleetChallan-Win7-11.bat.", 16, "FleetChallan"',
    '  WScript.Quit 1',
    'End If',
    '',
    'alreadyRunning = False',
    'On Error Resume Next',
    'Set wmi = GetObject("winmgmts:\\\\.\\root\\cimv2")',
    'If Err.Number = 0 Then',
    '  Set procs = wmi.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = \'node.exe\'")',
    '  For Each p In procs',
    '    If Not IsNull(p.CommandLine) Then',
    '      If InStr(LCase(p.CommandLine), "offline-server.cjs") > 0 Then alreadyRunning = True',
    '    End If',
    '  Next',
    'End If',
    'On Error GoTo 0',
    '',
    'If Not alreadyRunning Then',
    '  procArch = UCase(ws.ExpandEnvironmentStrings("%PROCESSOR_ARCHITECTURE%"))',
    '  wow64 = UCase(ws.ExpandEnvironmentStrings("%PROCESSOR_ARCHITEW6432%"))',
    `  arch = "${prefArch}"`,
    '  If arch = "auto" Then',
    '    If InStr(procArch, "64") > 0 Or InStr(wow64, "64") > 0 Then',
    '      arch = "x64"',
    '    Else',
    '      arch = "x86"',
    '    End If',
    '  End If',
    '',
    '  candidates = Array( _',
    '    appDir & "\\runtime\\" & arch & "\\node.exe", _',
    '    appDir & "\\runtime\\x86\\node.exe", _',
    '    appDir & "\\runtime\\x64\\node.exe", _',
    '    ws.ExpandEnvironmentStrings("%ProgramFiles%") & "\\nodejs\\node.exe", _',
    '    ws.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\\nodejs\\node.exe", _',
    '    "C:\\Program Files\\nodejs\\node.exe", _',
    '    "C:\\Program Files (x86)\\nodejs\\node.exe" _',
    '  )',
    '',
    '  nodeExe = ""',
    '  For i = 0 To UBound(candidates)',
    '    If InStr(candidates(i), "%") = 0 And fso.FileExists(candidates(i)) Then',
    '      nodeExe = candidates(i)',
    '      Exit For',
    '    End If',
    '  Next',
    '  If nodeExe = "" Then nodeExe = "node.exe"',
    '',
    '  ws.CurrentDirectory = appDir',
    '  cmd = """" & nodeExe & """ """ & serverJs & """"',
    '  ws.Run cmd, 0, False',
    '  WScript.Sleep 1500',
    'End If',
    '',
    'ws.Run "http://127.0.0.1:3000", 1, False',
    '',
  ].join('\r\n');
}

function buildConsoleLauncherBat(arch: InstallerArch): string {
  const prefArch = arch === 'x86' ? 'x86' : arch === 'x64' ? 'x64' : 'auto';
  return [
    '@echo off',
    'setlocal',
    'title FleetChallan Offline Server (Windows 7 - Windows 11)',
    'cd /d "%~dp0"',
    `set "PREF_ARCH=${prefArch}"`,
    'if /I "%PREF_ARCH%"=="auto" (',
    '  set "PREF_ARCH=x86"',
    '  if /I "%PROCESSOR_ARCHITECTURE%"=="AMD64" set "PREF_ARCH=x64"',
    '  if /I "%PROCESSOR_ARCHITEW6432%"=="AMD64" set "PREF_ARCH=x64"',
    ')',
    'set "NODE_BIN="',
    'if exist "%~dp0runtime\\%PREF_ARCH%\\node.exe" set "NODE_BIN=%~dp0runtime\\%PREF_ARCH%\\node.exe"',
    'if not defined NODE_BIN if exist "%~dp0runtime\\x86\\node.exe" set "NODE_BIN=%~dp0runtime\\x86\\node.exe"',
    'if not defined NODE_BIN if exist "%~dp0runtime\\x64\\node.exe" set "NODE_BIN=%~dp0runtime\\x64\\node.exe"',
    'if not defined NODE_BIN set "NODE_BIN=node"',
    'echo Starting FleetChallan Multi-System Network Server (Port 3000)...',
    'echo   This PC  : http://127.0.0.1:3000',
    'for /f "tokens=2 delims=:" %%I in (\'ipconfig ^| findstr /i "IPv4"\') do echo   LAN URL  : http://%%I:3000',
    'start "" "http://127.0.0.1:3000"',
    '"%NODE_BIN%" "%~dp0offline-server.cjs"',
    'pause',
    '',
  ].join('\r\n');
}

function buildStopServerBat(): string {
  return [
    '@echo off',
    'title Stop FleetChallan Offline Server',
    'echo Stopping FleetChallan offline background server...',
    'set "STOPSCRIPT=%TEMP%\\fc_stop_%RANDOM%.vbs"',
    '> "%STOPSCRIPT%" echo Set wmi = GetObject("winmgmts:\\\\.\\root\\cimv2")',
    '>> "%STOPSCRIPT%" echo Set procs = wmi.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = \'node.exe\'")',
    '>> "%STOPSCRIPT%" echo count = 0',
    '>> "%STOPSCRIPT%" echo For Each p In procs',
    '>> "%STOPSCRIPT%" echo   If Not IsNull(p.CommandLine) Then',
    '>> "%STOPSCRIPT%" echo     If InStr(LCase(p.CommandLine), "offline-server.cjs") ^> 0 Then',
    '>> "%STOPSCRIPT%" echo       p.Terminate()',
    '>> "%STOPSCRIPT%" echo       count = count + 1',
    '>> "%STOPSCRIPT%" echo     End If',
    '>> "%STOPSCRIPT%" echo   End If',
    '>> "%STOPSCRIPT%" echo Next',
    '>> "%STOPSCRIPT%" echo WScript.Echo "Stopped " ^& count ^& " FleetChallan server process(es)."',
    'cscript //nologo "%STOPSCRIPT%"',
    'del /q "%STOPSCRIPT%" >nul 2>nul',
    'timeout /t 2 /nobreak >nul 2>nul',
    '',
  ].join('\r\n');
}

function buildUninstallBat(): string {
  return [
    '@echo off',
    'setlocal',
    'title Uninstall FleetChallan Offline',
    'echo ========================================================================',
    'echo   FleetChallan - Clean Uninstaller (Windows 7 - Windows 11)',
    'echo ========================================================================',
    'if exist "%~dp0Stop-FleetChallan.bat" call "%~dp0Stop-FleetChallan.bat"',
    'set "INSTALL_DIR=%LOCALAPPDATA%\\FleetChallan"',
    'if "%LOCALAPPDATA%"=="" set "INSTALL_DIR=%USERPROFILE%\\FleetChallan"',
    'if exist "%INSTALL_DIR%\\data\\fleet-store.json" (',
    '  copy /Y "%INSTALL_DIR%\\data\\fleet-store.json" "%USERPROFILE%\\Desktop\\FleetChallan-Data-Backup.json" >nul 2>nul',
    '  echo [BACKUP] Saved your fleet database to Desktop\\FleetChallan-Data-Backup.json',
    ')',
    'set "CLEANSC=%TEMP%\\fc_rmshortcut_%RANDOM%.vbs"',
    '> "%CLEANSC%" echo Set ws = CreateObject("WScript.Shell")',
    '>> "%CLEANSC%" echo Set fso = CreateObject("Scripting.FileSystemObject")',
    '>> "%CLEANSC%" echo d = ws.SpecialFolders("Desktop") ^& "\\FleetChallan.lnk"',
    '>> "%CLEANSC%" echo If fso.FileExists(d) Then fso.DeleteFile d, True',
    '>> "%CLEANSC%" echo sm = ws.SpecialFolders("Programs") ^& "\\FleetChallan"',
    '>> "%CLEANSC%" echo If fso.FolderExists(sm) Then fso.DeleteFolder sm, True',
    'cscript //nologo "%CLEANSC%"',
    'del /q "%CLEANSC%" >nul 2>nul',
    'echo Removed Desktop and Start Menu shortcuts.',
    'echo You may now delete "%INSTALL_DIR%" if you no longer need it.',
    'pause',
    '',
  ].join('\r\n');
}

export function generateOfflineInstallerPackage(options: {
  includeFleetData: boolean;
  sanitizedStoreJson?: string;
  registeredProfile: RegisteredUserProfile;
  developer: DeveloperProfile;
  arch?: InstallerArch;
  cloudAppUrl?: string;
}): {
  filename: string;
  buffer: Buffer;
  fileCount: number;
  hasPrebuiltDist: boolean;
  arch: InstallerArch;
} {
  const arch: InstallerArch = options.arch || 'universal';
  const rootDir = path.resolve(process.cwd());
  const dateStamp = new Date().toISOString().slice(0, 10);
  const archSlug =
    arch === 'x86' ? '32bit-x86' : arch === 'x64' ? '64bit-x64' : '32-64bit';
  const rootFolder = `FleetChallan-Win7-11-Offline-${archSlug}-${dateStamp}`;
  const entries: ZipEntryInput[] = [];
  const skipDirs = new Set(['node_modules', '.git', 'dev-backups', '__tests__']);

  // 1. Prebuilt Production Web UI (zero Vite / zero npm install needed on target PC)
  const distAbs = path.resolve(rootDir, 'dist');
  const hasPrebuiltDist = fs.existsSync(path.join(distAbs, 'index.html'));
  if (hasPrebuiltDist) {
    collectDirectoryFiles(distAbs, `${rootFolder}/dist`, entries, skipDirs);
  }

  // 2. Zero-dependency ES2019 CommonJS Offline Server (runs on Windows 7 Node v12/v13 through Win11 Node v22+)
  const win7ServerCode = buildWin7OfflineServerCode();
  entries.push({
    name: `${rootFolder}/offline-server.cjs`,
    data: Buffer.from(win7ServerCode, 'utf8'),
  });

  // 3. Optional bundled fleet snapshot
  if (options.includeFleetData && options.sanitizedStoreJson) {
    entries.push({
      name: `${rootFolder}/data/fleet-store.json`,
      data: Buffer.from(options.sanitizedStoreJson, 'utf8'),
    });
  }

  // 4. Environment example template
  const envExampleAbs = path.resolve(rootDir, '.env.example');
  if (fs.existsSync(envExampleAbs) && fs.statSync(envExampleAbs).isFile()) {
    entries.push({
      name: `${rootFolder}/.env.example`,
      data: fs.readFileSync(envExampleAbs),
    });
  }

  // 5. Native Windows 7 SP1 through Windows 11 (32-bit & 64-bit) Setup Wizard & Scripts
  const setupHta = buildWin7SetupHta({
    arch,
    companyName: options.registeredProfile.companyName,
    email: options.registeredProfile.email,
    phone: options.registeredProfile.phone,
    developerName: options.developer.name,
    developerEmail: options.developer.email,
    dateStamp,
  });

  const universalWinBat = buildUniversalWin7BatchInstaller({
    arch,
    companyName: options.registeredProfile.companyName,
    email: options.registeredProfile.email,
    phone: options.registeredProfile.phone,
    developerName: options.developer.name,
    developerEmail: options.developer.email,
  });

  const silentVbs = buildSilentLauncherVbs(arch);
  const consoleBat = buildConsoleLauncherBat(arch);
  const stopBat = buildStopServerBat();
  const uninstallBat = buildUninstallBat();

  entries.push(
    { name: `${rootFolder}/FleetChallan-Setup.hta`, data: Buffer.from(setupHta, 'utf8') },
    { name: `${rootFolder}/Install-FleetChallan-Win7-11.bat`, data: Buffer.from(universalWinBat, 'utf8') },
    { name: `${rootFolder}/Start-FleetChallan-Silent.vbs`, data: Buffer.from(silentVbs, 'utf8') },
    { name: `${rootFolder}/Start-FleetChallan-Console.bat`, data: Buffer.from(consoleBat, 'utf8') },
    { name: `${rootFolder}/Stop-FleetChallan.bat`, data: Buffer.from(stopBat, 'utf8') },
    { name: `${rootFolder}/Uninstall-FleetChallan.bat`, data: Buffer.from(uninstallBat, 'utf8') },
  );

  // 5B. Bundle Auto-Fill to Captcha Chrome/Edge Extension for zero-setup desktop auto-launch
  const extFiles = buildAutoCaptchaExtensionFiles();
  for (const ef of extFiles) {
    entries.push({
      name: `${rootFolder}/chrome-autofill-extension/${ef.relPath}`,
      data: Buffer.from(ef.content, 'utf8'),
    });
  }

  if (arch === 'universal' || arch === 'x86') {
    const x86Bat = [
      '@echo off',
      'title FleetChallan 32-bit (x86) Offline Installer',
      'call "%~dp0Install-FleetChallan-Win7-11.bat" x86',
      '',
    ].join('\r\n');
    entries.push({
      name: `${rootFolder}/Install-Windows-32bit-x86.bat`,
      data: Buffer.from(x86Bat, 'utf8'),
    });
  }

  if (arch === 'universal' || arch === 'x64') {
    const x64Bat = [
      '@echo off',
      'title FleetChallan 64-bit (x64) Offline Installer',
      'call "%~dp0Install-FleetChallan-Win7-11.bat" x64',
      '',
    ].join('\r\n');
    entries.push({
      name: `${rootFolder}/Install-Windows-64bit-x64.bat`,
      data: Buffer.from(x64Bat, 'utf8'),
    });
  }

  // Optional 1-click Windows Internet Shortcut for Cloud Online Web App mode
  if (options.cloudAppUrl && /^https:\/\//i.test(options.cloudAppUrl)) {
    const urlShortcut = [
      '[InternetShortcut]',
      `URL=${options.cloudAppUrl.replace(/[\r\n]/g, '')}`,
      '',
    ].join('\r\n');
    entries.push({
      name: `${rootFolder}/Launch-FleetChallan-Online-Web.url`,
      data: Buffer.from(urlShortcut, 'utf8'),
    });
  }

  const portableRuntimeGuide = [
    'OPTIONAL 100% AIR-GAPPED USB MODE (NO SYSTEM NODE.JS REQUIRED)',
    '==============================================================',
    'To deploy FleetChallan on offline Windows 7 / 8 / 10 / 11 PCs without',
    'installing anything system-wide, place the official portable node.exe binary here:',
    '',
    '  - 32-bit (x86) Windows 7 SP1 : runtime\\x86\\node.exe',
    '    Download ZIP: https://nodejs.org/dist/v13.14.0/node-v13.14.0-win-x86.zip',
    '',
    '  - 64-bit (x64) Windows 7 SP1 : runtime\\x64\\node.exe',
    '    Download ZIP: https://nodejs.org/dist/v13.14.0/node-v13.14.0-win-x64.zip',
    '',
    '  - 32-bit (x86) Windows 8.1/10/11 : runtime\\x86\\node.exe',
    '    Download ZIP: https://nodejs.org/dist/v20.18.1/node-v20.18.1-win-x86.zip',
    '',
    '  - 64-bit (x64) Windows 8.1/10/11 : runtime\\x64\\node.exe',
    '    Download ZIP: https://nodejs.org/dist/v20.18.1/node-v20.18.1-win-x64.zip',
    '',
    'The Setup Wizard and Start-FleetChallan-Silent.vbs automatically detect',
    'runtime\\x86\\node.exe or runtime\\x64\\node.exe before checking system Node.js.',
    '',
  ].join('\r\n');

  entries.push({
    name: `${rootFolder}/runtime/PLACE-PORTABLE-NODE-HERE.txt`,
    data: Buffer.from(portableRuntimeGuide, 'utf8'),
  });

  // 6. For Universal Edition, also include full developer source + macOS/Linux scripts
  if (arch === 'universal') {
    const rootFiles = [
      'package.json',
      'tsconfig.json',
      'vite.config.ts',
      'index.html',
      'metadata.json',
      'server.ts',
    ];
    for (const file of rootFiles) {
      const abs = path.resolve(rootDir, file);
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        entries.push({
          name: `${rootFolder}/${file}`,
          data: fs.readFileSync(abs),
        });
      }
    }
    collectDirectoryFiles(path.resolve(rootDir, 'src'), `${rootFolder}/src`, entries, skipDirs);
    collectDirectoryFiles(path.resolve(rootDir, 'server'), `${rootFolder}/server`, entries, skipDirs);

    const safeShCompany = safeShellText(options.registeredProfile.companyName);
    const safeShEmail = safeShellText(options.registeredProfile.email);
    const safeShPhone = safeShellText(options.registeredProfile.phone);
    const safeShDev = safeShellText(options.developer.name);
    const safeShDevEmail = safeShellText(options.developer.email);

    const unixInstallerSh = [
      '#!/usr/bin/env bash',
      'set -e',
      'cd "$(dirname "$0")"',
      'echo "================================================================"',
      'echo "  FleetChallan - Offline Desktop Installer (macOS / Linux)"',
      `echo "  Registered To: ${safeShCompany}"`,
      `echo "  Contact: ${safeShEmail} / ${safeShPhone}"`,
      `echo "  Developer: ${safeShDev} (${safeShDevEmail})"`,
      'echo "================================================================"',
      'if ! command -v node >/dev/null 2>&1; then',
      '  echo "[ERROR] Node.js is required. Install from https://nodejs.org/ and re-run."',
      '  exit 1',
      'fi',
      'if [ ! -f ".env" ] && [ -f ".env.example" ]; then',
      '  cp .env.example .env',
      'fi',
      'echo "Launching FleetChallan Offline Server on http://127.0.0.1:3000 ..."',
      '(sleep 2 && (open "http://127.0.0.1:3000" 2>/dev/null || xdg-open "http://127.0.0.1:3000" 2>/dev/null || true)) &',
      'node offline-server.cjs',
      '',
    ].join('\n');

    const unixLauncherSh = [
      '#!/usr/bin/env bash',
      'set -e',
      'cd "$(dirname "$0")"',
      '(sleep 1 && (open "http://127.0.0.1:3000" 2>/dev/null || xdg-open "http://127.0.0.1:3000" 2>/dev/null || true)) &',
      'node offline-server.cjs',
      '',
    ].join('\n');

    entries.push(
      { name: `${rootFolder}/install-fleetchallan.sh`, data: Buffer.from(unixInstallerSh, 'utf8'), executable: true },
      { name: `${rootFolder}/start-fleetchallan.sh`, data: Buffer.from(unixLauncherSh, 'utf8'), executable: true },
    );
  }

  const manifestJson = JSON.stringify(
    {
      application: 'FleetChallan — RTO & Traffic Challan Tracker',
      edition: getArchLabel(arch),
      architecture: arch,
      installMode: '100% Offline Installer (Zero npm install)',
      runtimeMode: 'Online-Workable & Offline-Resilient Hybrid Engine',
      cloudAppUrl: options.cloudAppUrl || null,
      supportedWindows: ['Windows 7 SP1 (32/64-bit)', 'Windows 8 / 8.1 (32/64-bit)', 'Windows 10 (32/64-bit)', 'Windows 11 (64-bit)'],
      zeroNpmOfflineMode: true,
      offlineEntrypoint: 'offline-server.cjs',
      guiSetupWizard: 'FleetChallan-Setup.hta',
      cliInstaller: 'Install-FleetChallan-Win7-11.bat',
      generatedAt: new Date().toISOString(),
      registeredProfile: options.registeredProfile,
      developer: options.developer,
      includesFleetData: options.includeFleetData,
      hasPrebuiltDist,
      defaultPort: 3000,
    },
    null,
    2,
  );

  const readmeTxt = [
    '========================================================================',
    '  FLEETCHALLAN — OFFLINE INSTALLER · ONLINE-WORKABLE DESKTOP APP',
    '  Windows 7 SP1 through Windows 11 (32-bit x86 & 64-bit x64)',
    '========================================================================',
    '',
    `Edition           : ${getArchLabel(arch)}`,
    `Install Mode      : 100% Offline Setup (Zero npm install needed)`,
    `App Operation     : Works ONLINE (Live eChallan API, Direct Payments,`,
    `                    WhatsApp/Email Alerts) & OFFLINE (Local Fleet DB)`,
    `Generated Date    : ${new Date().toISOString()}`,
    `Registered Client : ${options.registeredProfile.companyName}`,
    `Registered Email  : ${options.registeredProfile.email}`,
    `Registered Phone  : ${options.registeredProfile.phone}`,
    `Built & Maintained: ${options.developer.name} (${options.developer.email})`,
    `Fleet Data Bundled: ${options.includeFleetData ? 'Yes (data/fleet-store.json)' : 'No (Fresh database)'}`,
    '',
    '1. OFFLINE INSTALLATION (NO INTERNET NEEDED)',
    '   a) Extract this ZIP archive.',
    '   b) Double-click "FleetChallan-Setup.hta" (Graphical Wizard) OR',
    '      "Install-FleetChallan-Win7-11.bat" (auto-detects 32/64-bit Windows).',
    '   c) Installs directly to %LOCALAPPDATA%\\FleetChallan without Admin UAC',
    '      and creates Desktop + Start Menu shortcuts.',
    '',
    '2. ONLINE FEATURES (AUTOMATICALLY ACTIVE WHEN INTERNET IS CONNECTED)',
    '   - Add ECHALLAN_API_KEY in "%LOCALAPPDATA%\\FleetChallan\\.env" to enable',
    '     live one-click challan refresh & vehicle sync via api.echallan.app.',
    '   - Direct Pay Now buttons auto-open official Parivahan, Virtual Court,',
    '     and State Traffic portals with auto-fill details right up to Payment.',
    '   - Multi-view PDF & Excel (.xls) Reports export locally anytime.',
    ...(options.cloudAppUrl
      ? [`   - Direct Cloud Web Shortcut: Launch-FleetChallan-Online-Web.url (${options.cloudAppUrl})`]
      : []),
    '',
    '3. ONE-TIME RUNTIME LINKS (IF NODE.JS IS NOT ALREADY INSTALLED)',
    '   - Windows 7 32-bit (x86)      : https://nodejs.org/dist/v13.14.0/node-v13.14.0-x86.msi',
    '   - Windows 7 64-bit (x64)      : https://nodejs.org/dist/v13.14.0/node-v13.14.0-x64.msi',
    '   - Windows 8.1/10/11 32-bit    : https://nodejs.org/dist/v20.18.1/node-v20.18.1-x86.msi',
    '   - Windows 8.1/10/11 64-bit    : https://nodejs.org/dist/v20.18.1/node-v20.18.1-x64.msi',
    '',
  ].join('\r\n');

  const legalTermsTxt = buildLegalAgreementPlainText({
    profile: options.registeredProfile,
    developer: options.developer,
    consent: null,
  });

  entries.push(
    { name: `${rootFolder}/INSTALLER-MANIFEST.json`, data: Buffer.from(manifestJson, 'utf8') },
    { name: `${rootFolder}/README-WINDOWS-7-11-OFFLINE.txt`, data: Buffer.from(readmeTxt, 'utf8') },
    { name: `${rootFolder}/TERMS-AND-CONSENT-INDIA.txt`, data: Buffer.from(legalTermsTxt, 'utf8') },
  );

  const buffer = buildZipArchive(entries);
  const filename = `FleetChallan-Win7-11-Offline-${archSlug}-${dateStamp}.zip`;

  return {
    filename,
    buffer,
    fileCount: entries.length,
    hasPrebuiltDist,
    arch,
  };
}
