import { type DynamicModule, Module } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import { AdminModule } from './admin/admin.module';
import { AppsModule } from './apps/apps.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { ContentModule } from './content/content.module';
import { FollowsModule } from './follows/follows.module';
import { HealthModule } from './health/health.module';
import { InfraModule } from './infra/infra.module';
import { MailModule } from './mail/mail.module';
import { ModerationModule } from './moderation/moderation.module';
import { NotificationsModule } from './notifications/notifications.module';
import { SearchModule } from './search/search.module';
import { UsersModule } from './users/users.module';

@Module({})
export class AppModule {
  static register(env: ServerEnv): DynamicModule {
    return {
      module: AppModule,
      imports: [
        InfraModule.register(env),
        MailModule,
        AuditModule,
        NotificationsModule,
        AuthModule,
        UsersModule,
        FollowsModule,
        AdminModule,
        ContentModule,
        AppsModule,
        SearchModule,
        ModerationModule,
        HealthModule,
      ],
    };
  }
}
