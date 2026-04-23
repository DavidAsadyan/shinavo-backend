import { registerAs } from '@nestjs/config';

export const mediaConfig = registerAs('media', () => ({
  secretKey: process.env.MEDIA_SECRET_KEY!,
  urlTtl: parseInt(process.env.MEDIA_URL_TTL || '14400', 10),
  dedicatedServerUrl: process.env.DEDICATED_SERVER_URL || '',
}));
