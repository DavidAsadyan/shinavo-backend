import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import * as Joi from 'joi';
import { databaseConfig } from './database.config';
import { redisConfig } from './redis.config';
import { authConfig } from './auth.config';
import { mediaConfig } from './media.config';
import { typesenseConfig } from './typesense.config';
import { s3Config } from './s3.config';

@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '../../.env',
      load: [
        databaseConfig,
        redisConfig,
        authConfig,
        mediaConfig,
        typesenseConfig,
        s3Config,
      ],
      validationSchema: Joi.object({
        NODE_ENV: Joi.string()
          .valid('development', 'production', 'test')
          .default('development'),
        PORT: Joi.number().default(3000),

        DATABASE_URL: Joi.string().required(),
        DIRECT_DATABASE_URL: Joi.string().optional().default(''),
        DATABASE_POOL_SIZE: Joi.number().default(20),

        REDIS_URL: Joi.string().required(),
        REDIS_QUEUE_URL: Joi.string().default('redis://localhost:6379/1'),

        JWT_PRIVATE_KEY: Joi.string().required(),
        JWT_PUBLIC_KEY: Joi.string().required(),
        ACCESS_TOKEN_TTL: Joi.number().default(900),
        REFRESH_TOKEN_TTL: Joi.number().default(2592000),
        MAX_SESSIONS_PER_USER: Joi.number().default(5),

        MEDIA_SECRET_KEY: Joi.string().required(),
        MEDIA_URL_TTL: Joi.number().default(14400),
        DEDICATED_SERVER_URL: Joi.string().default(''),

        S3_ENDPOINT: Joi.string().required(),
        S3_BUCKET: Joi.string().required(),
        S3_ACCESS_KEY: Joi.string().required(),
        S3_SECRET_KEY: Joi.string().required(),
        S3_REGION: Joi.string().default('us-east-1'),

        TYPESENSE_HOST: Joi.string().default('localhost'),
        TYPESENSE_PORT: Joi.number().default(8108),
        TYPESENSE_API_KEY: Joi.string().required(),
        TYPESENSE_PROTOCOL: Joi.string()
          .valid('http', 'https')
          .default('http'),

        CORS_ORIGINS: Joi.string().default('http://localhost:3000'),
        LOG_LEVEL: Joi.string().default('info'),

        SMTP_HOST: Joi.string().default('localhost'),
        SMTP_PORT: Joi.number().default(465),
        SMTP_SECURE: Joi.string().valid('true', 'false').default('true'),
        SMTP_USER: Joi.string().allow('').optional().default(''),
        SMTP_PASS: Joi.string().allow('').optional().default(''),
        SMTP_FROM: Joi.string().allow('').optional().default('noreply@shinavo.app'),
        FRONTEND_URL: Joi.string().default('http://localhost:5173'),

        CONTENT_FILTER_WORDS: Joi.string().allow('').optional().default(''),
        PARSER_PROVIDERS: Joi.string().default('anilibria,kodik'),
        WEBHOOK_ALERT_URL: Joi.string().allow('').optional().default(''),

        KODIK_API_KEY: Joi.string().allow('').optional().default(''),
        ANILIBRIA_API_URL: Joi.string().default('https://api.anilibria.tv/v3'),
        KODIK_API_URL: Joi.string().default('https://kodikapi.com'),
        PARSER_FALLBACK_ORDER: Joi.string().default('dedicated,anilibria,kodik'),
        PROVIDER_CACHE_UPDATES_TTL: Joi.number().default(21600),
        PROVIDER_CACHE_DETAILS_TTL: Joi.number().default(86400),
        PROVIDER_CACHE_EPISODES_TTL: Joi.number().default(43200),
        PROVIDER_CACHE_MEDIA_TTL: Joi.number().default(14400),
      }),
      validationOptions: {
        abortEarly: false,
      },
    }),
  ],
  providers: [],
  exports: [ConfigModule],
})
export class AppConfigModule {}
