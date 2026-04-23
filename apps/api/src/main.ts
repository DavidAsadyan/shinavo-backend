import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { WsBootstrapService } from './common/ws/ws-bootstrap.service';

const BODY_LIMIT = 10 * 1024 * 1024; // 10 MB (for banner uploads)

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      bodyLimit: BODY_LIMIT,
      logger: {
        transport:
          process.env.NODE_ENV !== 'production'
            ? { target: 'pino-pretty' }
            : undefined,
      },
    }),
  );

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  await app.register(require('@fastify/helmet'), {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
      },
    },
  });

  const corsOrigins = (process.env.CORS_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map((o: string) => o.trim());

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  await app.register(require('@fastify/cors'), {
    origin: corsOrigins,
    credentials: true,
  });

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  await app.register(require('@fastify/cookie'));

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  await app.register(require('@fastify/multipart'), {
    limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB global cap
  });

  app.setGlobalPrefix('api', { exclude: ['health'] });

  // Swagger / OpenAPI
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Shinavo Backend API')
    .setDescription(
      'REST API для аниме-платформы Shinavo. ' +
      'Документация включает все эндпоинты: аутентификация, каталог, стриминг, ' +
      'пользовательские списки, комментарии, вечеринки просмотра, ' +
      'рекомендации, модерация и административные операции.',
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', in: 'header' },
      'access-token',
    )
    .addTag('Auth', 'Регистрация, вход, управление сессиями и устройствами')
    .addTag('Catalog', 'Поиск и просмотр аниме-каталога')
    .addTag('Episodes', 'Эпизоды и получение signed stream URL')
    .addTag('Stream', 'Стриминг медиаконтента')
    .addTag('Watch Progress', 'Прогресс просмотра пользователя')
    .addTag('User Lists', 'Списки аниме пользователя (watching/planned/completed/etc.)')
    .addTag('Comments', 'Комментарии к эпизодам')
    .addTag('Watch Party', 'Совместный просмотр в реальном времени')
    .addTag('Direct Messages', 'Личные сообщения между пользователями')
    .addTag('Notifications', 'Уведомления пользователя')
    .addTag('Recommendations', 'Персонализированные рекомендации аниме')
    .addTag('Moderation', 'Инструменты модерации контента')
    .addTag('Admin', 'Административные операции и мониторинг парсеров')
    .addTag('Profile', 'Публичные профили, аватар, баннер, статистика')
    .addTag('Account', 'Редактирование аккаунта: никнейм, email, телефон, Telegram, пароль')
    .addTag('Friends', 'Система друзей: добавить, принять, удалить, блокировка')
    .addTag('WebSocket Events', 'Документация событий WebSocket (только для справки)')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);

  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'none',
      filter: true,
      showRequestDuration: true,
      tagsSorter: 'alpha',
    },
  });

  if (process.env.NODE_ENV !== 'production') {
    const { writeFileSync } = await import('fs');
    const { join } = await import('path');
    const docsDir = join(process.cwd(), 'docs');
    const { mkdirSync } = await import('fs');
    try { mkdirSync(docsDir, { recursive: true }); } catch { /* already exists */ }
    writeFileSync(join(docsDir, 'openapi.json'), JSON.stringify(document, null, 2));
  }

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = process.env.PORT || 3000;
  await app.listen(port, '0.0.0.0');

  // Attach WebSocket servers to the HTTP server after listening
  const wsBootstrap = app.get(WsBootstrapService);
  const httpServer = app.getHttpServer();
  wsBootstrap.attach(httpServer);
}
bootstrap();
