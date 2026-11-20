export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  raw: string;
}

const SEMVER = /^v?(\d+)\.(\d+)(?:\.(\d+))?/i;

export function parseSemver(value: string | null | undefined): SemVer | null {
  if (!value) return null;
  const match = value.trim().match(SEMVER);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: match[3] === undefined ? 0 : Number(match[3]),
    raw: value.trim(),
  };
}

/** A document version covers a release when it is the same major.minor.patch or newer. */
export function versionCovers(documentVersion: string | null, releaseVersion: string | null): boolean {
  const doc = parseSemver(documentVersion);
  const release = parseSemver(releaseVersion);
  if (!doc || !release) return false;
  if (doc.major !== release.major) return doc.major > release.major;
  if (doc.minor !== release.minor) return doc.minor > release.minor;
  return doc.patch >= release.patch;
}

export function versionTargetsRelease(deployVersion: string | null, releaseVersion: string | null): boolean {
  const deploy = parseSemver(deployVersion);
  const release = parseSemver(releaseVersion);
  if (!deploy || !release) return false;
  return deploy.major === release.major && deploy.minor === release.minor && deploy.patch === release.patch;
}

export function compareSemver(a: string | null, b: string | null): number {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch;
}

export function daysBetween(laterIso: string, earlierIso: string): number | null {
  const later = Date.parse(laterIso);
  const earlier = Date.parse(earlierIso);
  if (Number.isNaN(later) || Number.isNaN(earlier)) return null;
  return Math.floor((later - earlier) / 86_400_000);
}

export function formatUtc(iso: string | null): string {
  if (!iso) return 'unknown date';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'unknown date';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${date.getUTCDate()} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
