import { registerAs } from '@nestjs/config';

export const authConfig = registerAs('auth', () => ({
  jwtPrivateKey: process.env.JWT_PRIVATE_KEY!,
  jwtPublicKey: process.env.JWT_PUBLIC_KEY!,
  accessTokenTtl: parseInt(process.env.ACCESS_TOKEN_TTL || '900', 10),
  refreshTokenTtl: parseInt(process.env.REFRESH_TOKEN_TTL || '2592000', 10),
  maxSessionsPerUser: parseInt(process.env.MAX_SESSIONS_PER_USER || '5', 10),
}));
