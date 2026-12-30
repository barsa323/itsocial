/** Error codes shared by every module. Domain modules add their own, e.g. APP_NOT_FOUND. */
export const COMMON_ERROR_CODES = [
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'CONFLICT',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;

export type CommonErrorCode = (typeof COMMON_ERROR_CODES)[number];

/** The single error response shape of the API. */
export interface ApiError {
  code: string;
  message: string;
  details: Record<string, unknown>;
}

/** What /api/v1/health returns to anyone. */
export interface PublicHealth {
  status: 'ok' | 'error';
}

export const DEPENDENCY_NAMES = ['postgres', 'redis', 'storage', 'clamav'] as const;
export type DependencyName = (typeof DEPENDENCY_NAMES)[number];

export interface DependencyHealth {
  name: DependencyName;
  ok: boolean;
  latencyMs: number;
  error?: string;
}

/** What /api/v1/health/details returns, only in the local environment (and to admins from step 2). */
export interface DetailedHealth extends PublicHealth {
  checks: DependencyHealth[];
}

/** BullMQ queue names shared by the API (producer) and the worker (consumer). */
export const QUEUE_NAMES = {
  maintenance: 'maintenance',
  email: 'email',
  files: 'files',
} as const;

export const EMAIL_JOBS = {
  send: 'send',
} as const;

export const MAINTENANCE_JOBS = {
  clamavPing: 'clamav-ping',
  scanTimeout: 'scan-timeout',
  /** Daily: read notifications past NOTIFICATION_RETENTION_DAYS are deleted (M2). */
  notificationRetention: 'notification-retention',
  /** Daily: public copies left behind by a failed delete are removed (M5). */
  publicCleanup: 'public-cleanup',
  /** Daily: images never put in a post are deleted after a day (DECISIONS.md, Z1). */
  imageCleanup: 'image-cleanup',
} as const;

/** Jobs of the "files" queue. */
export const FILE_JOBS = {
  /** Scan every file of a version that was submitted (or retried). Data: ScanJobData. */
  scanVersion: 'scan-version',
  /** Copy the scanned bytes of an approved version to the public bucket. Data: PublishJobData. */
  publishVersion: 'publish-version',
  /**
   * Scan the public copies of a published version again, after a report (step 5). Data:
   * RescanJobData. Writes only rescan_result; the moderator decides what to do with it.
   */
  rescanVersion: 'rescan-version',
  /**
   * Scan an image uploaded for a post and, when clean, store a re-encoded copy without its
   * metadata (EXIF: location, device) in the public bucket. Data: ImageJobData.
   */
  scanImage: 'scan-image',
} as const;

export interface ImageJobData {
  imageId: string;
}

export interface RescanJobData {
  versionId: string;
}

export interface ScanJobData {
  versionId: string;
  /**
   * submitted_at of the submit (or retry) that queued this job, as ISO text. A job whose value
   * no longer matches the version belongs to an older attempt and changes nothing.
   */
  submittedAt: string;
}

export interface PublishJobData {
  versionId: string;
}

/** Object key of an uploaded file in the private quarantine bucket. */
export function quarantineKey(versionId: string, fileId: string): string {
  return `versions/${versionId}/${fileId}`;
}

/** Object key of a scanned, approved copy in the public bucket. The name comes from the URL. */
export function publicFileKey(fileId: string): string {
  return `files/${fileId}`;
}

/** Object key of an image as uploaded, in the private quarantine bucket. */
export function quarantineImageKey(imageId: string): string {
  return `images/${imageId}`;
}

/** Object key of the scanned, re-encoded copy of an image in the public bucket. */
export function publicImageKey(imageId: string): string {
  return `images/${imageId}`;
}

// ---------------------------------------------------------------- Step 2: accounts

/** Error codes of the auth, users, follows and admin modules. Each has a message in mn.json. */
export const ACCOUNT_ERROR_CODES = [
  'INVALID_CREDENTIALS',
  'ACCOUNT_SUSPENDED',
  'EMAIL_NOT_VERIFIED',
  'USERNAME_TAKEN',
  'USERNAME_RESERVED',
  'TOKEN_INVALID',
  'TWO_FACTOR_REQUIRED',
  'TWO_FACTOR_SETUP_REQUIRED',
  'TWO_FACTOR_INVALID',
  'TWO_FACTOR_ALREADY_ENABLED',
  'TWO_FACTOR_NOT_ENABLED',
  'DEVELOPER_REQUIREMENTS_NOT_MET',
  'USER_NOT_FOUND',
  'ROLE_NOT_GRANTABLE',
  'ROLE_REQUIREMENTS_NOT_MET',
  'LAST_PLATFORM_ADMIN',
  'CANNOT_FOLLOW_SELF',
  'ORIGIN_NOT_ALLOWED',
  'GOOGLE_NOT_AVAILABLE',
  'GOOGLE_SIGN_IN_FAILED',
  'GOOGLE_EMAIL_NOT_SUPPORTED',
  'GOOGLE_ALREADY_LINKED',
  'GOOGLE_EXPIRED',
] as const;
export type AccountErrorCode = (typeof ACCOUNT_ERROR_CODES)[number];

/** Stored roles. "member" is not stored: it means the email is verified. */
export const ROLES = ['developer', 'verified_developer', 'moderator', 'platform_admin'] as const;
export type Role = (typeof ROLES)[number];

/** Roles a moderator or admin can grant through the admin API (developer is self-service). */
export const GRANTABLE_ROLES = ['verified_developer', 'moderator', 'platform_admin'] as const;
export type GrantableRole = (typeof GRANTABLE_ROLES)[number];

/** Roles that must pass a two-factor check before using admin endpoints. */
export const TWO_FACTOR_ROLES: readonly Role[] = ['moderator', 'platform_admin'];

export const USERNAME_PATTERN = /^[a-z0-9_]{3,30}$/;
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const SKILLS_MAX = 20;

export interface ProfileFields {
  displayName: string;
  bio: string;
  skills: string[];
  githubUrl: string | null;
}

/** GET /me */
export interface CurrentUser {
  id: string;
  email: string;
  username: string;
  emailVerified: boolean;
  /** True when the email is verified: the user may publish, ask and download. */
  isMember: boolean;
  roles: Role[];
  twoFactorEnabled: boolean;
  /** True when this session passed a two-factor check. */
  sessionMfa: boolean;
  profile: ProfileFields | null;
}

/** GET /users/{username} */
export interface PublicProfile extends ProfileFields {
  id: string;
  username: string;
  verifiedDeveloper: boolean;
  developer: boolean;
  followerCount: number;
  followingCount: number;
  joinedAt: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
}

/** POST /auth/login, POST /auth/2fa/login */
export type LoginResponse =
  | { status: 'authenticated'; user: CurrentUser; tokens?: AuthTokens }
  | { status: 'two_factor_required'; challengeToken: string };

/** GET /auth/google/pending: what is left to do after coming back from Google. */
export type GooglePending =
  | { status: 'choose_username'; email: string }
  | { status: 'two_factor_required'; challengeToken: string };

/**
 * A ?next= value as a path on this site, or the fallback, so a crafted link cannot send people to
 * another one. Parsed the way browsers do: "/\t/evil.mn" and "/\\evil.mn" also mean another host.
 */
export function safeNextPath(next: string | null | undefined, fallback = '/'): string {
  if (!next?.startsWith('/')) return fallback;
  const base = 'http://site.invalid';
  try {
    const url = new URL(next, base);
    if (url.origin !== base || url.pathname.startsWith('//')) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

/** POST /auth/2fa/setup */
export interface TwoFactorSetup {
  secret: string;
  otpauthUrl: string;
}

/** Cookie names used by the web client. */
export const AUTH_COOKIES = {
  access: 'itp_at',
  refresh: 'itp_rt',
  /**
   * Readable by scripts and holds only "1": tells the web app a session may exist, so it tries a
   * refresh only then. It grants nothing; the tokens stay httpOnly.
   */
  hint: 'itp_s',
} as const;

/** Theme choice, kept in a cookie so the server renders the right colours on the first paint. */
export const THEME_COOKIE = 'itp_theme';
export const THEMES = ['dark', 'light'] as const;
export type Theme = (typeof THEMES)[number];

/** Mobile clients send this header to receive tokens in the body instead of cookies. */
export const BEARER_MODE_HEADER = 'x-auth-mode';

export const EMAIL_TEMPLATES = [
  'verify_email',
  'reset_password',
  'already_registered',
  'version_published',
  'version_rejected',
  'version_scan_failed',
] as const;
export type EmailTemplate = (typeof EMAIL_TEMPLATES)[number];

export interface EmailJob {
  to: string;
  template: EmailTemplate;
  /** Version emails also fill app, version and reason. Values are plain text. */
  params: { username: string; link: string; app?: string; version?: string; reason?: string };
}

// ---------------------------------------------------------------- Step 3: content and Q&A

export const CONTENT_ERROR_CODES = [
  'POST_NOT_FOUND',
  'ANSWER_NOT_FOUND',
  'COMMENT_NOT_FOUND',
  'TAG_NOT_FOUND',
  'NOT_CONTENT_OWNER',
  'NOT_QUESTION_OWNER',
  'NOT_A_QUESTION',
  'TAG_INVALID',
  'CANNOT_REACT_TO_OWN',
  'IMAGE_NOT_FOUND',
  'IMAGE_TYPE_NOT_ALLOWED',
  'IMAGE_TOO_LARGE',
  'TOO_MANY_IMAGES',
  'TOO_MANY_PENDING_IMAGES',
  'IMAGE_NOT_USABLE',
  'IMAGE_NOT_EDITABLE',
] as const;
export type ContentErrorCode = (typeof CONTENT_ERROR_CODES)[number];

/** news: мэдээ, blog: техникийн блог, question: асуулт, snippet: кодын хэсэг. */
export const POST_TYPES = ['news', 'blog', 'question', 'snippet'] as const;
export type PostType = (typeof POST_TYPES)[number];

export const REACTION_KINDS = ['like'] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];

/** URL segments for comments and reactions: /{type}/{id}/comments, /{type}/{id}/reactions/{kind}. */
export const COMMENTABLE_SEGMENTS = ['posts', 'answers'] as const;
export const REACTABLE_SEGMENTS = ['posts', 'answers', 'comments'] as const;

export const POST_TITLE_MIN = 3;
export const POST_TITLE_MAX = 200;
export const POST_BODY_MAX = 40_000;
export const ANSWER_BODY_MAX = 20_000;
export const COMMENT_BODY_MAX = 2_000;
export const TAGS_PER_POST_MAX = 5;

// ---------------------------------------------------------------- Post images

/** Images a post may carry, and the formats and size an upload may have (DECISIONS.md, Z1). */
export const IMAGES_PER_POST_MAX = 4;
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const IMAGE_ALT_MAX = 200;
/** Uploaded but not yet in a post: at most this many per member (each is deleted after a day). */
export const PENDING_IMAGES_MAX = 12;
/** Content type the browser declares → the format the bytes must have. */
export const IMAGE_TYPES = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
} as const;
export type ImageContentType = keyof typeof IMAGE_TYPES;
export type ImageFormat = (typeof IMAGE_TYPES)[ImageContentType];

/**
 * uploading: the upload link was given out; scanning: the member said the upload is done and the
 * worker scans it; ready: clean and re-encoded, shown to everyone; rejected: a virus, or not an
 * image of the declared format; failed: the scan could not finish (shown only to the owner).
 */
export const IMAGE_STATUSES = ['uploading', 'scanning', 'ready', 'rejected', 'failed'] as const;
export type ImageStatus = (typeof IMAGE_STATUSES)[number];

/** An image as its owner sees it in the editor, or as anyone sees a ready one in a post. */
export interface ImageView {
  id: string;
  status: ImageStatus;
  /** Short-lived link to the re-encoded copy; only when ready. */
  url: string | null;
  width: number | null;
  height: number | null;
  alt: string;
}

/** POST /images/upload-url */
export interface ImageUploadTarget {
  image: ImageView;
  method: 'PUT';
  uploadUrl: string;
  /** Headers the upload request must send exactly as given. */
  headers: Record<string, string>;
  expiresAt: string;
}
/** Lower-case latin letters, digits and . + # - (c++, c#, node.js). */
export const TAG_PATTERN = /^[a-z0-9][a-z0-9.+#-]{0,31}$/;
export const PAGE_SIZE_DEFAULT = 20;
export const PAGE_SIZE_MAX = 50;

/** Every list is split by an opaque cursor, never by page number. */
export interface Page<T> {
  items: T[];
  /** Pass back as ?cursor= for the next page; null on the last page. */
  nextCursor: string | null;
}

export interface AuthorSummary {
  id: string;
  username: string;
  displayName: string;
  verifiedDeveloper: boolean;
}

export interface TagSummary {
  id: string;
  name: string;
}

export interface PostSummary {
  id: string;
  type: PostType;
  title: string;
  /** Plain-text start of the body for cards; the full Markdown is only in PostDetail. */
  excerpt: string;
  author: AuthorSummary;
  tags: TagSummary[];
  answerCount: number;
  commentCount: number;
  likeCount: number;
  hasAcceptedAnswer: boolean;
  createdAt: string;
  editedAt: string | null;
  /** Ready images in their order. The author also sees, on PostDetail, ones still being scanned. */
  images: ImageView[];
  /** Only for a signed-in viewer. */
  viewerLiked?: boolean;
}

export interface PostDetail extends PostSummary {
  /** Markdown. Clients render it without raw HTML and sanitise the result. */
  body: string;
  viewerIsAuthor: boolean;
}

export interface AnswerView {
  id: string;
  postId: string;
  body: string;
  author: AuthorSummary;
  isAccepted: boolean;
  commentCount: number;
  likeCount: number;
  createdAt: string;
  editedAt: string | null;
  viewerLiked?: boolean;
  viewerIsAuthor: boolean;
}

export interface CommentView {
  id: string;
  body: string;
  author: AuthorSummary;
  likeCount: number;
  createdAt: string;
  viewerLiked?: boolean;
  viewerIsAuthor: boolean;
}

export interface TagView extends TagSummary {
  postCount: number;
}

export interface ReactionState {
  liked: boolean;
  likeCount: number;
}

export const FEED_TABS = ['latest', 'following'] as const;
export type FeedTab = (typeof FEED_TABS)[number];

// ---------------------------------------------------------------- Step 4: apps, files, downloads

export const APP_ERROR_CODES = [
  'APP_NOT_FOUND',
  'VERSION_NOT_FOUND',
  'FILE_NOT_FOUND',
  'NOT_APP_OWNER',
  'SLUG_TAKEN',
  'SLUG_RESERVED',
  'VERSION_EXISTS',
  'VERSION_IN_PROGRESS',
  'VERSION_NOT_EDITABLE',
  'VERSION_NOT_SUBMITTABLE',
  'VERSION_NOT_RETRYABLE',
  'VERSION_NOT_IN_REVIEW',
  'FILE_TYPE_NOT_ALLOWED',
  'FILE_TOO_LARGE',
  'FILE_NOT_UPLOADED',
  'LINK_NOT_ALLOWED',
  'NO_FILES',
  'DOWNLOAD_UNAVAILABLE',
  'REJECT_REASON_REQUIRED',
  'CANNOT_REVIEW_OWN',
] as const;
export type AppErrorCode = (typeof APP_ERROR_CODES)[number];

export const APP_CATEGORIES = [
  'developer-tools',
  'productivity',
  'education',
  'business',
  'multimedia',
  'games',
  'security',
  'utilities',
  'other',
] as const;
export type AppCategory = (typeof APP_CATEGORIES)[number];

export const APP_STATUSES = ['draft', 'published', 'removed'] as const;
export type AppStatus = (typeof APP_STATUSES)[number];

/** The version state machine of task section A6. */
export const VERSION_STATUSES = [
  'draft',
  'scanning',
  'scan_failed',
  'rejected',
  'in_review',
  'published',
  'taken_down',
] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];

/** States in which an app may not start another version (one unfinished version at a time). */
export const UNFINISHED_VERSION_STATUSES: readonly VersionStatus[] = [
  'draft',
  'scanning',
  'scan_failed',
  'in_review',
];

export const FILE_SCAN_STATUSES = [
  'awaiting_upload',
  'scanning',
  'clean',
  'infected',
  'invalid',
  'scan_failed',
  /** A GitHub link: this site never saw the bytes, so it can never be "clean". */
  'not_scanned',
] as const;
export type FileScanStatus = (typeof FILE_SCAN_STATUSES)[number];

export const FILE_PLATFORMS = ['windows', 'macos', 'linux', 'android', 'any'] as const;
export type FilePlatform = (typeof FILE_PLATFORMS)[number];

export const REJECT_CODES = ['virus_found', 'invalid_file', 'file_changed', 'moderator'] as const;
export type RejectCode = (typeof REJECT_CODES)[number];

export const VERSION_DECISIONS = ['approve', 'reject'] as const;
export type VersionDecision = (typeof VERSION_DECISIONS)[number];

export const APP_SORTS = ['new', 'popular'] as const;
export type AppSort = (typeof APP_SORTS)[number];

/** Lower-case latin letters, digits and inner hyphens, 3 to 50 characters. */
export const APP_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;
/** 1.0.0, 2.1.0-beta.1, 2026.12 ... */
export const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/;
export const APP_NAME_MIN = 2;
export const APP_NAME_MAX = 80;
export const APP_SUMMARY_MIN = 10;
export const APP_SUMMARY_MAX = 200;
export const APP_DESCRIPTION_MAX = 20_000;
export const CHANGELOG_MAX = 5_000;
export const FILE_NAME_MAX = 200;
export const REJECT_REASON_MAX = 1_000;

export interface AppSummary {
  id: string;
  slug: string;
  name: string;
  summary: string;
  category: AppCategory;
  status: AppStatus;
  owner: AuthorSummary;
  /** Newest published version, or null while nothing is published. */
  latestVersion: string | null;
  /** Platforms of the newest published version. */
  platforms: FilePlatform[];
  /** Number of different signed-in users who downloaded any uploaded file of the app. */
  downloadUsers: number;
  publishedAt: string | null;
}

export const GITHUB_URL_MAX = 500;

/** /{owner}/{repo}, optionally its releases, one release, or one file of a release. */
const GITHUB_PATH =
  /^\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/releases(?:\/latest|\/tag\/([^/]+)|\/download\/([^/]+)\/([^/]+))?)?\/?$/;

export interface GithubLink {
  /** The page people open: the project, its releases or one release. Never a direct download. */
  url: string;
  /** owner/repo */
  repository: string;
  /** The file to look for on that page, when the link named one. */
  fileName: string | null;
}

/**
 * Reads a link to a GitHub project or release. A link to one release file becomes the page of
 * that release, so people see the project before they download anything. Anything else is null:
 * other sites, look-alike hosts and other GitHub pages.
 */
export function parseGithubLink(raw: string): GithubLink | null {
  let parsed: URL;
  let fileName: string | null = null;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.origin !== 'https://github.com' || parsed.username || parsed.password) return null;
  const match = GITHUB_PATH.exec(parsed.pathname);
  if (!match) return null;
  const [, owner, repo, pageTag, fileTag, file] = match;
  try {
    if (file) fileName = decodeURIComponent(file);
  } catch {
    return null;
  }
  const repository = `${owner}/${repo}`;
  const tag = pageTag ?? fileTag;
  const releases = /^\/[^/]+\/[^/]+\/releases/.test(parsed.pathname);
  const url = `https://github.com/${repository}${tag ? `/releases/tag/${tag}` : releases ? '/releases' : ''}`;
  return url.length > GITHUB_URL_MAX ? null : { url, repository, fileName };
}

export interface AppFileView {
  id: string;
  platform: FilePlatform;
  fileName: string;
  fileType: string;
  /** Null for a GitHub link: its size is not known. */
  size: number | null;
  /** owner/repo when this is a GitHub link; null for an uploaded file. */
  githubRepository: string | null;
  /** The linked address. Only for the owner and moderators; members ask for a download link. */
  externalUrl: string | null;
  /** SHA-256 of the bytes that were scanned; null until the scan read them. */
  sha256: string | null;
  scanStatus: FileScanStatus;
  /** Virus name or reason code. Only for the owner and moderators. */
  scanResult: string | null;
  downloadsSuspended: boolean;
  /** True when a member may ask for a download link right now. */
  downloadable: boolean;
  /**
   * Result of the latest rescan after publishing (see RESCAN_PENDING). Only for moderators;
   * null for everyone else and while no rescan was asked for.
   */
  rescanResult: string | null;
  rescannedAt: string | null;
}

export interface AppVersionView {
  id: string;
  version: string;
  changelog: string;
  status: VersionStatus;
  rejectCode: RejectCode | null;
  /** Moderator's words when rejectCode is "moderator". Only for the owner and moderators. */
  rejectReason: string | null;
  /** A moderator approved it and the worker is copying the files to the public bucket. */
  publishing: boolean;
  createdAt: string;
  submittedAt: string | null;
  publishedAt: string | null;
  files: AppFileView[];
}

export interface AppDetail extends AppSummary {
  /** Markdown, rendered without raw HTML and sanitised. */
  description: string;
  createdAt: string;
  updatedAt: string;
  /** Owner and moderators see every version; everyone else only published ones. */
  versions: AppVersionView[];
  viewerIsOwner: boolean;
}

/** POST /versions/{id}/upload-url */
export interface UploadTarget {
  fileId: string;
  method: 'PUT';
  uploadUrl: string;
  /** Headers the upload request must send exactly as given. */
  headers: Record<string, string>;
  expiresAt: string;
}

/**
 * POST /files/{id}/download-url. For a GitHub link the url is the GitHub page, which does not
 * expire, and there is no hash.
 */
export interface DownloadLink {
  url: string;
  expiresAt: string | null;
  fileName: string;
  sha256: string | null;
}

/** GET /admin/review-queue */
export interface ReviewQueueItem {
  app: Pick<AppSummary, 'id' | 'slug' | 'name' | 'summary' | 'category' | 'status' | 'owner'> & {
    githubUrl: string | null;
  };
  version: AppVersionView;
  /** The app has no published version yet: the first version always needs a careful look. */
  isFirstVersion: boolean;
}

// ---------------------------------------------------------------- Step 5: search, notifications, moderation

export const MODERATION_ERROR_CODES = [
  'REPORT_NOT_FOUND',
  'REPORT_TARGET_NOT_FOUND',
  'CANNOT_REPORT_OWN',
  'REPORT_ALREADY_OPEN',
  'REPORT_ALREADY_CLOSED',
  'DOWNLOADS_STILL_SUSPENDED',
  'ACTION_NOT_ALLOWED',
  'NOTHING_TO_CHANGE',
  'CANNOT_MODERATE_OWN',
  'CANNOT_MODERATE_STAFF',
] as const;
export type ModerationErrorCode = (typeof MODERATION_ERROR_CODES)[number];

export const SEARCH_TYPES = ['all', 'posts', 'questions', 'apps', 'users', 'tags'] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];
export const SEARCH_QUERY_MAX = 100;
/** Results of each kind when type is "all". */
export const SEARCH_ALL_PER_KIND = 5;

export interface UserSearchItem extends AuthorSummary {
  skills: string[];
}

/** GET /search. With type "all" every list holds the top few; otherwise only that list is filled. */
export interface SearchResults {
  posts: PostSummary[];
  questions: PostSummary[];
  apps: AppSummary[];
  users: UserSearchItem[];
  tags: TagView[];
  /** Next page of a single-type search; always null for "all" and "tags". */
  nextCursor: string | null;
}

export const NOTIFICATION_KINDS = [
  'answer_created',
  'comment_created',
  'answer_accepted',
  'user_followed',
  'version_published',
  'version_rejected',
  'version_scan_failed',
  'content_removed',
  'content_restored',
  'app_removed',
  'app_restored',
  'downloads_suspended',
  'downloads_resumed',
  'version_taken_down',
  'report_resolved',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/**
 * Short plain-text values a notification shows. They are saved with the notification, so they
 * keep the words of the moment it happened.
 */
export interface NotificationData {
  /** Title of the post concerned (answers and comments: the title of their post). */
  title?: string;
  /** Id of that post, for the link. */
  postId?: string;
  /** Question or not, for the link. */
  question?: boolean;
  /** What a moderator hid or restored. */
  contentType?: 'post' | 'answer' | 'comment';
  app?: string;
  slug?: string;
  version?: string;
  /** The moderator's reason or the scan result in words. */
  reason?: string;
  /** report_resolved: what the moderator decided. */
  outcome?: ReportCloseStatus;
  /** user_followed: the follower's username, for the link. */
  username?: string;
}

export interface NotificationView {
  id: string;
  kind: NotificationKind;
  /** The person who did it; null for system and moderation notifications. */
  actor: AuthorSummary | null;
  data: NotificationData;
  /** Page to open, relative to the web origin; null when there is nothing to open. */
  href: string | null;
  read: boolean;
  createdAt: string;
}

/** GET /notifications */
export interface NotificationPage extends Page<NotificationView> {
  unreadCount: number;
}

export const REPORT_TARGET_TYPES = ['post', 'answer', 'comment', 'app', 'user'] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export const REPORT_REASONS = [
  'spam',
  'abuse',
  'malware',
  'copyright',
  'illegal',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
/** resolved: the report was right (something was done). dismissed: nothing wrong was found. */
export const REPORT_CLOSE_STATUSES = ['resolved', 'dismissed'] as const;
export type ReportCloseStatus = (typeof REPORT_CLOSE_STATUSES)[number];
export const REPORT_LIST_STATUSES = ['open', 'closed'] as const;
export type ReportListStatus = (typeof REPORT_LIST_STATUSES)[number];

export const REPORT_DETAILS_MAX = 1_000;
export const MODERATION_REASON_MIN = 3;
export const MODERATION_REASON_MAX = 1_000;

/**
 * Moderator actions (POST /admin/moderation) and the target type each one takes. Every action
 * needs a reason and is written to audit_logs as "moderation.<action>".
 */
export const MODERATION_ACTION_TARGETS = {
  hide: ['post', 'answer', 'comment'],
  restore: ['post', 'answer', 'comment'],
  remove_app: ['app'],
  restore_app: ['app'],
  suspend_downloads: ['app_version'],
  resume_downloads: ['app_version'],
  rescan: ['app_version'],
  take_down: ['app_version'],
  suspend_user: ['user'],
  unsuspend_user: ['user'],
} as const satisfies Record<string, readonly ModerationTargetType[]>;
export type ModerationAction = keyof typeof MODERATION_ACTION_TARGETS;
export const MODERATION_ACTIONS = Object.keys(MODERATION_ACTION_TARGETS) as ModerationAction[];
export const MODERATION_TARGET_TYPES = [
  'post',
  'answer',
  'comment',
  'app',
  'app_version',
  'user',
] as const;
export type ModerationTargetType = (typeof MODERATION_TARGET_TYPES)[number];

/**
 * rescan_result values: "pending" (asked for, not finished), "clean", "file_changed" (the bytes
 * no longer hash to the stored SHA-256), "infected:<signature>", "invalid:<code>",
 * "failed:<code>".
 */
export const RESCAN_PENDING = 'pending';

export interface ReportView {
  id: string;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  reporter: AuthorSummary;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: AuthorSummary | null;
  /** The moderator's note. Moderators only; reporters are told only the outcome. */
  resolution: string | null;
}

/** What a report points at, as the moderator needs it to judge. */
export interface ReportTargetSummary {
  type: ReportTargetType;
  id: string;
  /** False when the row no longer exists at all. */
  exists: boolean;
  /** Post title, app name or username; answers and comments show the title of their post. */
  title: string;
  /** Plain start of the text: post, answer, comment, app summary or profile bio. */
  excerpt: string;
  /**
   * Content: published, deleted (by its author) or removed (by a moderator). Apps: draft,
   * published or removed. Users: active or suspended.
   */
  status: string;
  /** Author, app owner or the reported user. */
  owner: AuthorSummary | null;
  /** The owner is a moderator or admin: account actions on them are refused. */
  ownerIsStaff: boolean;
  /** The public page, if there is one. */
  href: string | null;
  /** Apps only: versions that are or were public, with per-file flags and rescan results. */
  versions?: AppVersionView[];
}

/** GET /admin/reports: reports grouped by what they point at. */
export interface ReportGroup {
  target: ReportTargetSummary;
  reports: ReportView[];
}

export interface AdminUserView extends AuthorSummary {
  status: 'active' | 'suspended';
  roles: Role[];
  emailVerified: boolean;
  createdAt: string;
  isStaff: boolean;
}

export interface AuditLogView {
  id: string;
  actor: { id: string; username: string } | null;
  action: string;
  targetType: string;
  targetId: string;
  reason: string | null;
  createdAt: string;
}
