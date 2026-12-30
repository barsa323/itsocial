import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadServerEnv } from '@itp/config';
import { AppModule } from './app.module';
import { API_PREFIX, configureApp, DOCS_PATH } from './app.setup';

async function bootstrap(): Promise<void> {
  const env = loadServerEnv();
  const app = await NestFactory.create(AppModule.register(env));
  configureApp(app, env);
  app.enableShutdownHooks();
  await app.listen(env.API_PORT);

  const logger = new Logger('Bootstrap');
  logger.log(`API: http://localhost:${env.API_PORT}/${API_PREFIX}`);
  logger.log(`OpenAPI: http://localhost:${env.API_PORT}/${DOCS_PATH}`);
}

bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
