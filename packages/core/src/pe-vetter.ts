import { createHash } from "node:crypto";

export type FindingSeverity = "critical" | "high" | "medium" | "info";
export type VettingVerdict = "PASS" | "REVIEW" | "REJECT";

export interface VettingFinding {
  severity: FindingSeverity;
  code: string;
  message: string;
  detail?: string;
}

export interface PeSectionInfo {
  name: string;
  virtualAddress: number;
  virtualSize: number;
  rawDataPtr: number;
  rawDataSize: number;
  characteristics: number;
  executable: boolean;
  entropy: number;
}

export interface PeVettingResult {
  filename: string;
  sha256: string;
  sizeBytes: number;
  validPe64Dll: boolean;
  machine: number;
  isDll: boolean;
  timeDateStamp: number;
  isShviPlugin: boolean;
  isShviCore: boolean;
  isViceHookPlugin: boolean;
  isViceHookCore: boolean;
  isVisePlugin: boolean;
  isViseCore: boolean;
  usesWinRt: boolean;
  exports: string[];
  imports: Record<string, string[]>;
  sections: PeSectionInfo[];
  findings: VettingFinding[];
  riskScore: number;
  verdict: VettingVerdict;
}

const IMAGE_FILE_MACHINE_AMD64 = 0x8664;
const IMAGE_FILE_DLL = 0x2000;
const IMAGE_NT_OPTIONAL_HDR64_MAGIC = 0x020b;
const IMAGE_SCN_CNT_CODE = 0x00000020;
const IMAGE_SCN_MEM_EXECUTE = 0x20000000;

const SAFE_COMMON_DLLS = new Set([
  "kernel32.dll",
  "user32.dll",
  "gdi32.dll",
  "imm32.dll",
  "ole32.dll",
  "oleaut32.dll",
  "shlwapi.dll",
  "shell32.dll",
  "d3d12.dll",
  "dxgi.dll",
  "d2d1.dll",
  "d3dcompiler_47.dll",
  "windowscodecs.dll",
  "hid.dll",
  "cfgmgr32.dll",
  "setupapi.dll",
  "xinput1_4.dll",
  "xinput9_1_0.dll",
  "xinput1_3.dll",
  "winmm.dll",
  "gdiplus.dll",
  "dwmapi.dll",
  "vcruntime140.dll",
  "vcruntime140_1.dll",
  "msvcp140.dll",
  "ucrtbase.dll",
  "vicehook.dll",
  "scripthookvi.dll",
  "vise_core.dll",
  "api-ms-win-crt-runtime-l1-1-0.dll",
]);

const DANGEROUS_DLLS = new Set([
  "ws2_32.dll",
  "wininet.dll",
  "winhttp.dll",
  "urlmon.dll",
  "crypt32.dll",
  "bcrypt.dll",
  "rasapi32.dll",
  "dnsapi.dll",
  "iphlpapi.dll",
]);

const CRITICAL_IMPORTS = new Set([
  "ShellExecuteA",
  "ShellExecuteW",
  "ShellExecuteExA",
  "ShellExecuteExW",
  "CreateProcessA",
  "CreateProcessW",
  "CreateProcessAsUserA",
  "CreateProcessAsUserW",
  "WinExec",
  "URLDownloadToFileA",
  "URLDownloadToFileW",
  "InternetOpenA",
  "InternetOpenW",
  "InternetOpenUrlA",
  "InternetOpenUrlW",
  "WinHttpOpen",
  "WinHttpConnect",
  "WSAStartup",
  "connect",
  "CryptUnprotectData",
  "VirtualAllocEx",
  "WriteProcessMemory",
  "CreateRemoteThread",
  "NtCreateThreadEx",
  "RtlAdjustPrivilege",
]);

const HIGH_RISK_IMPORTS = new Set([
  "RegSetValueExA",
  "RegSetValueExW",
  "RegCreateKeyExA",
  "RegCreateKeyExW",
  "SetWindowsHookExA",
  "SetWindowsHookExW",
  "OpenProcessToken",
  "AdjustTokenPrivileges",
]);

const WINRT_FUNCTIONS = new Set([
  "RoInitialize",
  "RoGetActivationFactory",
  "WindowsCreateString",
  "WindowsCreateStringReference",
]);

const PACKER_SECTION_NAMES = new Set([
  "upx0",
  "upx1",
  "upx2",
  ".vmp0",
  ".vmp1",
  ".vmp2",
  ".themida",
  ".enigma1",
  ".enigma2",
  ".aspack",
  ".adata",
  "mpress1",
  "mpress2",
]);

const SUSPICIOUS_IOC_STRINGS: ReadonlyArray<{
  needle: string;
  severity: FindingSeverity;
  code: string;
  label: string;
}> = [
  {
    needle: "discord.com/api/webhooks/",
    severity: "critical",
    code: "IOC_DISCORD_WEBHOOK",
    label: "Discord webhook exfiltration URL",
  },
  {
    needle: "discordapp.com/api/webhooks/",
    severity: "critical",
    code: "IOC_DISCORD_WEBHOOK",
    label: "Legacy Discord webhook exfiltration URL",
  },
  {
    needle: "api.telegram.org/bot",
    severity: "critical",
    code: "IOC_TELEGRAM_BOT",
    label: "Telegram bot API exfiltration URL",
  },
  {
    needle: "-EncodedCommand",
    severity: "critical",
    code: "IOC_POWERSHELL_ENC",
    label: "Encoded PowerShell command execution pattern",
  },
  {
    needle: "Invoke-Expression",
    severity: "high",
    code: "IOC_POWERSHELL_IEX",
    label: "PowerShell Invoke-Expression payload pattern",
  },
  {
    needle: "\\\\.\\PhysicalDrive",
    severity: "critical",
    code: "IOC_RAW_DISK",
    label: "Raw physical disk device access string",
  },
  {
    needle: "Login Data",
    severity: "high",
    code: "IOC_BROWSER_CRED_PATH",
    label: "Chromium Login Data credential store string",
  },
  {
    needle: "cookies.sqlite",
    severity: "high",
    code: "IOC_BROWSER_COOKIES",
    label: "Browser cookie database path string",
  },
];

function calcEntropy(slice: Uint8Array): number {
  if (slice.length === 0) return 0;
  const counts = new Uint32Array(256);
  for (let i = 0; i < slice.length; i++) {
    counts[slice[i]]++;
  }
  let entropy = 0;
  const len = slice.length;
  for (let i = 0; i < 256; i++) {
    const c = counts[i];
    if (c === 0) continue;
    const p = c / len;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(2));
}

function readCString(bytes: Uint8Array, offset: number, maxLen = 256): string {
  if (offset < 0 || offset >= bytes.length) return "";
  const end = Math.min(bytes.length, offset + maxLen);
  let i = offset;
  while (i < end && bytes[i] !== 0) i++;
  return Buffer.from(bytes.subarray(offset, i)).toString("ascii");
}

function makeRvaResolver(
  sections: PeSectionInfo[],
  sizeOfHeaders: number,
  fileLength: number
): (rva: number) => number {
  return (rva: number): number => {
    if (rva === 0) return -1;
    if (rva < sizeOfHeaders && rva < fileLength) return rva;
    for (const sec of sections) {
      const span = Math.max(sec.virtualSize, sec.rawDataSize);
      if (rva >= sec.virtualAddress && rva < sec.virtualAddress + span) {
        const delta = rva - sec.virtualAddress;
        if (delta < sec.rawDataSize) {
          const off = sec.rawDataPtr + delta;
          return off >= 0 && off < fileLength ? off : -1;
        }
        return -1;
      }
    }
    return -1;
  };
}

function containsIoc(bytes: Uint8Array, needle: string): boolean {
  const asciiBuf = Buffer.from(needle, "ascii");
  const hay = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (hay.includes(asciiBuf)) return true;
  const utf16Buf = Buffer.from(needle, "utf16le");
  return hay.includes(utf16Buf);
}

export function vetPeBinary(
  rawBytes: Uint8Array,
  filename = "plugin.asi"
): PeVettingResult {
  const bytes =
    rawBytes instanceof Buffer ? rawBytes : Buffer.from(rawBytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const sizeBytes = bytes.length;
  const findings: VettingFinding[] = [];
  const imports: Record<string, string[]> = {};
  const exportsList: string[] = [];
  const sections: PeSectionInfo[] = [];
  const winRtHits: string[] = [];

  const finalize = (
    validPe64Dll: boolean,
    machine = 0,
    isDll = false,
    timeDateStamp = 0
  ): PeVettingResult => {
    let riskScore = 0;
    let hasCritical = false;
    let hasWarn = false;

    for (const f of findings) {
      if (f.severity === "critical") {
        hasCritical = true;
        riskScore += 70;
      } else if (f.severity === "high") {
        riskScore += 35;
        hasWarn = true;
      } else if (f.severity === "medium") {
        riskScore += 20;
        hasWarn = true;
      }
    }
    riskScore = Math.min(100, riskScore);

    let verdict: VettingVerdict = "PASS";
    if (!validPe64Dll || hasCritical || riskScore >= 60) {
      verdict = "REJECT";
    } else if (hasWarn || riskScore >= 25) {
      verdict = "REVIEW";
    }

    const lowerFn = filename.toLowerCase();
    const isShviPlugin = exportsList.includes("shvi_plugin_load");
    const isShviCore =
      lowerFn.endsWith("shvi_core.dll") ||
      lowerFn.endsWith("scripthookvi.dll") ||
      exportsList.includes("shvi_core_start") ||
      exportsList.includes("victory_on_title_mapped");
    const isViceHookPlugin =
      lowerFn.endsWith(".asi") &&
      Object.keys(imports).some((d) => d.toLowerCase() === "vicehook.dll");
    const isViceHookCore =
      lowerFn.endsWith("vicehook.dll") ||
      exportsList.some(
        (e) =>
          e === "scriptRegister" ||
          e === "nativeInit" ||
          e.startsWith("vicehook_")
      );
    const isVisePlugin =
      lowerFn.endsWith(".asi") &&
      (exportsList.includes("vise_plugin_init") ||
        exportsList.includes("vise_plugin_shutdown"));
    const isViseCore = lowerFn.endsWith("vise_core.dll");

    return {
      filename,
      sha256,
      sizeBytes,
      validPe64Dll,
      machine,
      isDll,
      timeDateStamp,
      isShviPlugin,
      isShviCore,
      isViceHookPlugin,
      isViceHookCore,
      isVisePlugin,
      isViseCore,
      usesWinRt: winRtHits.length > 0,
      exports: exportsList,
      imports,
      sections,
      findings,
      riskScore,
      verdict,
    };
  };

  if (sizeBytes < 0x100) {
    findings.push({
      severity: "critical",
      code: "PE_TOO_SMALL",
      message: "File is too small to be a valid Windows x64 PE binary.",
    });
    return finalize(false);
  }

  if (bytes.readUInt16LE(0) !== 0x5a4d) {
    findings.push({
      severity: "critical",
      code: "PE_NO_MZ",
      message: "Missing MZ DOS header signature.",
    });
    return finalize(false);
  }

  const eLfanew = bytes.readUInt32LE(0x3c);
  if (eLfanew < 0x40 || eLfanew + 264 > sizeBytes) {
    findings.push({
      severity: "critical",
      code: "PE_BAD_LFANEW",
      message: "Corrupted or out-of-bounds PE header offset.",
    });
    return finalize(false);
  }

  if (bytes.readUInt32LE(eLfanew) !== 0x00004550) {
    findings.push({
      severity: "critical",
      code: "PE_NO_SIG",
      message: "Missing PE\\0\\0 signature.",
    });
    return finalize(false);
  }

  const coffOffset = eLfanew + 4;
  const machine = bytes.readUInt16LE(coffOffset);
  const numberOfSections = bytes.readUInt16LE(coffOffset + 2);
  const timeDateStamp = bytes.readUInt32LE(coffOffset + 4);
  const sizeOfOptionalHeader = bytes.readUInt16LE(coffOffset + 16);
  const characteristics = bytes.readUInt16LE(coffOffset + 18);
  const isDll = (characteristics & IMAGE_FILE_DLL) !== 0;

  if (machine !== IMAGE_FILE_MACHINE_AMD64) {
    findings.push({
      severity: "critical",
      code: "PE_NOT_X64",
      message: `Unsupported CPU architecture (machine=0x${machine.toString(16)}, expected 0x8664 x64).`,
    });
    return finalize(false, machine, isDll, timeDateStamp);
  }

  if (!isDll) {
    findings.push({
      severity: "critical",
      code: "PE_NOT_DLL",
      message: "Binary is not compiled as a DLL (IMAGE_FILE_DLL flag missing).",
    });
    return finalize(false, machine, isDll, timeDateStamp);
  }

  const optOffset = coffOffset + 20;
  if (optOffset + sizeOfOptionalHeader > sizeBytes || sizeOfOptionalHeader < 112) {
    findings.push({
      severity: "critical",
      code: "PE_BAD_OPT",
      message: "Optional header is truncated or invalid.",
    });
    return finalize(false, machine, isDll, timeDateStamp);
  }

  const optMagic = bytes.readUInt16LE(optOffset);
  if (optMagic !== IMAGE_NT_OPTIONAL_HDR64_MAGIC) {
    findings.push({
      severity: "critical",
      code: "PE_NOT_PE32PLUS",
      message: `Binary is not PE32+ (magic=0x${optMagic.toString(16)}, expected 0x20B).`,
    });
    return finalize(false, machine, isDll, timeDateStamp);
  }

  const sizeOfHeaders = bytes.readUInt32LE(optOffset + 60);
  const numberOfRvaAndSizes = bytes.readUInt32LE(optOffset + 108);
  const dataDirOffset = optOffset + 112;

  const readDataDir = (index: number): { rva: number; size: number } => {
    if (index >= numberOfRvaAndSizes) return { rva: 0, size: 0 };
    const off = dataDirOffset + index * 8;
    if (off + 8 > optOffset + sizeOfOptionalHeader || off + 8 > sizeBytes) {
      return { rva: 0, size: 0 };
    }
    return {
      rva: bytes.readUInt32LE(off),
      size: bytes.readUInt32LE(off + 4),
    };
  };

  // Parse section table
  const secTableOffset = optOffset + sizeOfOptionalHeader;
  const maxSections = Math.min(numberOfSections, 96);
  for (let i = 0; i < maxSections; i++) {
    const off = secTableOffset + i * 40;
    if (off + 40 > sizeBytes) break;
    const rawName = bytes
      .subarray(off, off + 8)
      .toString("ascii")
      .replace(/\0+$/, "");
    const virtualSize = bytes.readUInt32LE(off + 8);
    const virtualAddress = bytes.readUInt32LE(off + 12);
    const rawDataSize = bytes.readUInt32LE(off + 16);
    const rawDataPtr = bytes.readUInt32LE(off + 20);
    const secChars = bytes.readUInt32LE(off + 36);
    const executable =
      (secChars & (IMAGE_SCN_CNT_CODE | IMAGE_SCN_MEM_EXECUTE)) !== 0;

    let entropy = 0;
    if (rawDataSize > 0 && rawDataPtr < sizeBytes) {
      const sliceEnd = Math.min(sizeBytes, rawDataPtr + rawDataSize);
      entropy = calcEntropy(bytes.subarray(rawDataPtr, sliceEnd));
    }

    sections.push({
      name: rawName,
      virtualAddress,
      virtualSize,
      rawDataPtr,
      rawDataSize,
      characteristics: secChars,
      executable,
      entropy,
    });

    if (PACKER_SECTION_NAMES.has(rawName.toLowerCase())) {
      findings.push({
        severity: "critical",
        code: "PE_PACKER_SECTION",
        message: `Packed or obfuscated section '${rawName}' detected.`,
      });
    } else if (executable && rawDataSize >= 4096 && entropy > 7.45) {
      findings.push({
        severity: "high",
        code: "PE_HIGH_ENTROPY_CODE",
        message: `Executable section '${rawName}' has high entropy (${entropy}/8.0), suggesting packing or encryption.`,
      });
    }
  }

  const rvaToOff = makeRvaResolver(sections, sizeOfHeaders, sizeBytes);

  // Parse Export Directory (index 0)
  const expDir = readDataDir(0);
  if (expDir.rva > 0 && expDir.size >= 40) {
    const expOff = rvaToOff(expDir.rva);
    if (expOff >= 0 && expOff + 40 <= sizeBytes) {
      const numberOfNames = Math.min(bytes.readUInt32LE(expOff + 24), 4096);
      const addrOfNamesRva = bytes.readUInt32LE(expOff + 32);
      const namesOff = rvaToOff(addrOfNamesRva);
      if (namesOff >= 0) {
        for (let i = 0; i < numberOfNames; i++) {
          if (namesOff + i * 4 + 4 > sizeBytes) break;
          const nameRva = bytes.readUInt32LE(namesOff + i * 4);
          const strOff = rvaToOff(nameRva);
          if (strOff >= 0) {
            const sym = readCString(bytes, strOff, 192);
            if (sym) exportsList.push(sym);
          }
        }
      }
    }
  }

  const lowerName = filename.toLowerCase();
  const isAsi = lowerName.endsWith(".asi");
  const isCoreFile = lowerName.endsWith("shvi_core.dll");
  const hasCoreExports =
    exportsList.includes("shvi_core_start") ||
    exportsList.includes("victory_on_title_mapped");

  // Parse Import Directory (index 1)
  const impDir = readDataDir(1);
  if (impDir.rva > 0 && impDir.size >= 20) {
    const impOff = rvaToOff(impDir.rva);
    if (impOff >= 0) {
      for (let i = 0; i < 256; i++) {
        const descOff = impOff + i * 20;
        if (descOff + 20 > sizeBytes) break;
        const origFirstThunk = bytes.readUInt32LE(descOff);
        const nameRva = bytes.readUInt32LE(descOff + 12);
        const firstThunk = bytes.readUInt32LE(descOff + 16);
        if (origFirstThunk === 0 && nameRva === 0 && firstThunk === 0) break;

        const dllNameOff = rvaToOff(nameRva);
        const dllName =
          dllNameOff >= 0 ? readCString(bytes, dllNameOff, 128) : "<unknown>";
        const dllLower = dllName.toLowerCase();
        if (dllLower.startsWith("api-ms-win-core-winrt-") && !winRtHits.includes(dllName)) {
          winRtHits.push(dllName);
        }
        const funcs: string[] = [];

        const thunkListRva = origFirstThunk !== 0 ? origFirstThunk : firstThunk;
        const thunkListOff = rvaToOff(thunkListRva);
        if (thunkListOff >= 0) {
          for (let j = 0; j < 2048; j++) {
            const tOff = thunkListOff + j * 8;
            if (tOff + 8 > sizeBytes) break;
            const thunk = bytes.readBigUInt64LE(tOff);
            if (thunk === 0n) break;
            if ((thunk & 0x8000000000000000n) !== 0n) {
              const ord = Number(thunk & 0xffffn);
              funcs.push(`#${ord}`);
            } else {
              const hintNameRva = Number(thunk & 0x7fffffffn);
              const hnOff = rvaToOff(hintNameRva);
              if (hnOff >= 0 && hnOff + 2 < sizeBytes) {
                const fn = readCString(bytes, hnOff + 2, 160);
                if (fn) funcs.push(fn);
              }
            }
          }
        }
        imports[dllName] = funcs;

        if (DANGEROUS_DLLS.has(dllLower)) {
          findings.push({
            severity: "critical",
            code: "PE_DANGEROUS_DLL",
            message: `Imports networking/crypto system DLL '${dllName}'.`,
            detail: funcs.slice(0, 8).join(", "),
          });
        } else if (
          !SAFE_COMMON_DLLS.has(dllLower) &&
          !dllLower.startsWith("api-ms-win-") &&
          dllLower !== "advapi32.dll"
        ) {
          findings.push({
            severity: "medium",
            code: "PE_UNUSUAL_DLL",
            message: `Imports non-standard DLL '${dllName}' (manual verification recommended).`,
            detail: funcs.slice(0, 6).join(", "),
          });
        }

        for (const fn of funcs) {
          if (CRITICAL_IMPORTS.has(fn)) {
            if (isCoreFile && hasCoreExports && fn === "CreateProcessW") {
              findings.push({
                severity: "medium",
                code: "PE_CORE_CRASH_SPAWN",
                message:
                  "Core runtime imports 'CreateProcessW' (used to launch external crash reporter shvi_crash.exe).",
              });
            } else {
              findings.push({
                severity: "critical",
                code: "PE_CRITICAL_IMPORT",
                message: `Imports high-risk Windows API '${fn}' from '${dllName}'.`,
              });
            }
          } else if (HIGH_RISK_IMPORTS.has(fn)) {
            findings.push({
              severity: "high",
              code: "PE_HIGH_RISK_IMPORT",
              message: `Imports sensitive Windows API '${fn}' from '${dllName}'.`,
            });
          }
          if (WINRT_FUNCTIONS.has(fn)) {
            const hit = `${dllName}!${fn}`;
            if (!winRtHits.includes(hit)) {
              winRtHits.push(hit);
            }
          }
        }
      }
    }
  }

  if (winRtHits.length > 0) {
    findings.push({
      severity: "info",
      code: "PE_LINUX_WINRT_CAVEAT",
      message:
        "Windows Only: imports Windows WinRT APIs that are not supported under Wine/Proton on Linux.",
      detail: winRtHits.slice(0, 6).join(", "),
    });
  }

  // SHVI / ViceHook / VISE entry export check
  const hasViceHookImport = Object.keys(imports).some(
    (d) => d.toLowerCase() === "vicehook.dll"
  );
  const hasViseExport =
    exportsList.includes("vise_plugin_init") ||
    exportsList.includes("vise_plugin_shutdown");
  if (
    isAsi &&
    !exportsList.includes("shvi_plugin_load") &&
    !hasViceHookImport &&
    !hasViseExport
  ) {
    findings.push({
      severity: "medium",
      code: "PE_MISSING_SHVI_EXPORT",
      message:
        "Missing 'shvi_plugin_load', 'vise_plugin_init', or 'ViceHook.dll' entry expected on GTA VI .asi plugins.",
    });
  } else if (
    (isCoreFile || lowerName.endsWith("scripthookvi.dll")) &&
    !exportsList.includes("shvi_core_start")
  ) {
    findings.push({
      severity: "medium",
      code: "PE_MISSING_CORE_EXPORT",
      message: "Missing 'shvi_core_start' export expected on ScriptHook VI core.",
    });
  }

  // String IOC scan
  for (const ioc of SUSPICIOUS_IOC_STRINGS) {
    if (containsIoc(bytes, ioc.needle)) {
      findings.push({
        severity: ioc.severity,
        code: ioc.code,
        message: ioc.label,
        detail: ioc.needle,
      });
    }
  }

  return finalize(true, machine, isDll, timeDateStamp);
}
