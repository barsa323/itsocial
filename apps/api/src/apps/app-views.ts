import {
  type AppCategory,
  type AppFileView,
  type AppStatus,
  type AppSummary,
  type AppVersionView,
  type FilePlatform,
  type FileScanStatus,
  parseGithubLink,
  type RejectCode,
  type Role,
  type VersionStatus,
} from '@itp/types';
import { type AuthorRow, authorSelect, toAuthor } from '../content/author';

/** Moderators and platform admins see every version and every scan result. */
export function isModerator(roles: readonly Role[] | undefined): boolean {
  return !!roles && (roles.includes('moderator') || roles.includes('platform_admin'));
}

export const appOwnerSelect = { ...authorSelect, status: true } as const;

export interface FileRow {
  id: string;
  platform: FilePlatform;
  fileName: string;
  fileType: string;
  size: bigint | null;
  externalUrl: string | null;
  sha256: string | null;
  scanStatus: FileScanStatus;
  scanResult: string | null;
  publicKey: string | null;
  downloadsSuspended: boolean;
  rescanResult: string | null;
  rescannedAt: Date | null;
  createdAt: Date;
}

export interface VersionRow {
  id: string;
  version: string;
  changelog: string;
  scanStatus: VersionStatus;
  rejectCode: string | null;
  rejectReason: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  submittedAt: Date | null;
  publishedAt: Date | null;
  files: FileRow[];
}

export interface AppRow {
  id: string;
  slug: string;
  name: string;
  summary: string;
  category: string;
  status: AppStatus;
  publishedAt: Date | null;
  owner: AuthorRow & { status: string };
}

/**
 * A member may ask for a link only for a file of a live version that is not suspended: an upload
 * must be clean and copied; a GitHub link has nothing to scan or copy.
 */
export function isDownloadable(
  file: Pick<FileRow, 'scanStatus' | 'publicKey' | 'externalUrl' | 'downloadsSuspended'>,
  version: Pick<VersionRow, 'scanStatus'>,
  app: Pick<AppRow, 'status'> & { owner: { status: string } },
): boolean {
  const ready =
    file.externalUrl !== null || (file.scanStatus === 'clean' && file.publicKey !== null);
  return (
    ready &&
    !file.downloadsSuspended &&
    version.scanStatus === 'published' &&
    app.status === 'published' &&
    app.owner.status === 'active'
  );
}

/**
 * privileged: the owner or a moderator (scan results, reject reasons).
 * moderator: rescan results after a report are only for moderators.
 */
export function toFileView(
  file: FileRow,
  privileged: boolean,
  downloadable: boolean,
  moderator = false,
): AppFileView {
  return {
    id: file.id,
    platform: file.platform,
    fileName: file.fileName,
    fileType: file.fileType,
    size: file.size === null ? null : Number(file.size),
    githubRepository: file.externalUrl
      ? (parseGithubLink(file.externalUrl)?.repository ?? null)
      : null,
    externalUrl: privileged ? file.externalUrl : null,
    sha256: file.sha256,
    scanStatus: file.scanStatus,
    scanResult: privileged ? file.scanResult : null,
    downloadsSuspended: file.downloadsSuspended,
    downloadable,
    rescanResult: moderator ? file.rescanResult : null,
    rescannedAt: moderator ? (file.rescannedAt?.toISOString() ?? null) : null,
  };
}

export function toVersionView(
  version: VersionRow,
  app: AppRow,
  privileged: boolean,
  moderator = false,
): AppVersionView {
  return {
    id: version.id,
    version: version.version,
    changelog: version.changelog,
    status: version.scanStatus,
    rejectCode: version.rejectCode as RejectCode | null,
    rejectReason: privileged ? version.rejectReason : null,
    publishing: version.scanStatus === 'in_review' && version.reviewedAt !== null,
    createdAt: version.createdAt.toISOString(),
    submittedAt: version.submittedAt?.toISOString() ?? null,
    publishedAt: version.publishedAt?.toISOString() ?? null,
    files: version.files.map((file) =>
      toFileView(file, privileged, isDownloadable(file, version, app), moderator),
    ),
  };
}

export function toAppSummary(
  app: AppRow,
  latest: { version: string; files: { platform: FilePlatform }[] } | null,
  downloadUsers: number,
): AppSummary {
  return {
    id: app.id,
    slug: app.slug,
    name: app.name,
    summary: app.summary,
    category: app.category as AppCategory,
    status: app.status,
    owner: toAuthor(app.owner),
    latestVersion: latest?.version ?? null,
    platforms: latest ? [...new Set(latest.files.map((f) => f.platform))] : [],
    downloadUsers,
    publishedAt: app.publishedAt?.toISOString() ?? null,
  };
}
