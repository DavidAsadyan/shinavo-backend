import { registerAs } from '@nestjs/config';

export const typesenseConfig = registerAs('typesense', () => ({
  host: process.env.TYPESENSE_HOST || 'localhost',
  port: parseInt(process.env.TYPESENSE_PORT || '8108', 10),
  apiKey: process.env.TYPESENSE_API_KEY!,
  protocol: process.env.TYPESENSE_PROTOCOL || 'http',
}));
