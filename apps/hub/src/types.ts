export type FindingSeverity = "critical" | "high" | "medium" | "info";
export type VettingVerdict = "PASS" | "REVIEW" | "REJECT";
export type TrustTier = "data-only" | "verified-source" | "vetted-binary";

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
  exports: string[];
  imports: Record<string, string[]>;
  sections: PeSectionInfo[];
  findings: VettingFinding[];
  riskScore: number;
  verdict: VettingVerdict;
}

export interface ModFileMapping {
  src: string;
  target: string;
  sha256?: string;
}

export interface ModManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  summary: string;
  description: string;
  category: "gameplay" | "hud" | "tools" | "core" | "data-pack" | "visual";
  gameBuild: string;
  shviAbi: string;
  platforms: ("windows" | "linux-proton")[];
  touchesSave: boolean;
  sourceUrl?: string;
  license: string;
  tags: string[];
  files: ModFileMapping[];
}

export interface PackageVettingReport {
  packageSha256: string;
  packageSizeBytes: number;
  manifest: ModManifest | null;
  verdict: VettingVerdict;
  trustTier: TrustTier;
  riskScore: number;
  binaryCount: number;
  files: Array<{
    path: string;
    sizeBytes: number;
    sha256: string;
    mappedTarget?: string;
  }>;
  peReports: PeVettingResult[];
  findings: VettingFinding[];
}

export interface HubModRecord {
  id: string;
  manifest: ModManifest;
  verdict: VettingVerdict;
  trustTier: TrustTier;
  riskScore: number;
  packageSha256: string;
  packageSizeBytes: number;
  downloads: number;
  publishedAt: string;
  vettingReport: PackageVettingReport;
}
