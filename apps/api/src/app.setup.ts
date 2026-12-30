import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { ServerEnv } from '@itp/config';
import cookieParser from 'cookie-parser';
import type { Express } from 'express';
import { ApiExceptionFilter } from './common/api-exception.filter';
import { API_PREFIX } from './common/paths';

export { API_PREFIX };
export const DOCS_PATH = 'api/docs';

/** Settings shared by the real server and the tests. */
export function configureApp(app: INestApplication, env: ServerEnv): void {
  const express = app.getHttpAdapter().getInstance() as Express;
  express.disable('x-powered-by');
  if (env.TRUST_PROXY_HOPS > 0) express.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.setGlobalPrefix(API_PREFIX);
  app.use(cookieParser());
  app.useGlobalFilters(new ApiExceptionFilter());
  // Unknown fields are rejected, not ignored: a body cannot smuggle in an id or a role.
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.enableCors({ origin: env.WEB_ORIGIN, credentials: true });

  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle(`${env.APP_NAME} API`)
      .setVersion('1')
      .addBearerAuth()
      .addCookieAuth('itp_at')
      .build(),
  );
  // OpenAPI JSON is served at /api/docs-json; the Flutter app generates its client from it (stage 4).
  SwaggerModule.setup(DOCS_PATH, app, document);
}
