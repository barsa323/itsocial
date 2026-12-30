import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import type { PrismaClient } from '@itp/db';
import { createDownloadUrl, type S3Client } from '@itp/storage';
import type { DownloadLink } from '@itp/types';
import type { AuthContext } from '../auth/access.decorators';
import { AppException } from '../common/api-exception.filter';
import { RateLimiter } from '../common/rate-limiter.service';
import { PRISMA, S3_PRESIGNER, SERVER_ENV } from '../infra/infra.module';
import { isDownloadable } from './app-views';

@Injectable()
export class DownloadsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(S3_PRESIGNER) private readonly presigner: S3Client,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
    private readonly limiter: RateLimiter,
  ) {}

  /**
   * POST /files/{id}/download-url (member). The API checks the state on every request and
   * only then signs a short link (DOWNLOAD_URL_TTL_SECONDS, 5 minutes) to the public bucket,
   * which holds nothing but scanned, approved copies. A GitHub link passes the same checks and
   * then answers with the GitHub page (DECISIONS GH1). Each signed link is recorded in
   * downloads; opening GitHub is not, because nobody knows whether a download followed (A8).
   */
  async downloadUrl(fileId: string, auth: AuthContext): Promise<DownloadLink> {
    await this.limiter.consume(`download:${auth.userId}`, 60, 3600);
    const file = await this.prisma.appFile.findUnique({
      where: { id: fileId },
      select: {
        id: true,
        fileName: true,
        sha256: true,
        scanStatus: true,
        publicKey: true,
        externalUrl: true,
        downloadsSuspended: true,
        version: {
          select: {
            scanStatus: true,
            app: { select: { status: true, owner: { select: { status: true } } } },
          },
        },
      },
    });
    // Files of versions that are not public are reported as missing: their existence is private.
    if (!file || file.version.scanStatus !== 'published') {
      throw new AppException(HttpStatus.NOT_FOUND, 'FILE_NOT_FOUND');
    }
    if (!isDownloadable(file, file.version, file.version.app)) {
      throw new AppException(HttpStatus.CONFLICT, 'DOWNLOAD_UNAVAILABLE');
    }
    if (file.externalUrl) {
      return { url: file.externalUrl, expiresAt: null, fileName: file.fileName, sha256: null };
    }

    const ttl = this.env.DOWNLOAD_URL_TTL_SECONDS;
    const url = await createDownloadUrl(this.presigner, {
      bucket: this.env.S3_BUCKET_PUBLIC,
      key: file.publicKey!,
      fileName: file.fileName,
      expiresInSeconds: ttl,
    });
    await this.prisma.download.create({ data: { fileId: file.id, userId: auth.userId } });
    return {
      url,
      expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
      fileName: file.fileName,
      sha256: file.sha256,
    };
  }
}
