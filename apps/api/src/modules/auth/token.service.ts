import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { importPKCS8, importSPKI, SignJWT, jwtVerify } from 'jose';
import { randomBytes, createHash } from 'crypto';
export interface JwtPayload {
  sub: string;
  role: string;
  sid: string;
  is_email_verified: boolean;
  iat: number;
  exp: number;
}

@Injectable()
export class TokenService implements OnModuleInit {
  private privateKey: CryptoKey;
  private publicKey: CryptoKey;
  private accessTokenTtl: number;

  constructor(private config: ConfigService) {
    this.accessTokenTtl = this.config.get<number>('auth.accessTokenTtl')!;
  }

  async onModuleInit() {
    const privKeyBase64 = this.config.get<string>('auth.jwtPrivateKey')!;
    const pubKeyBase64 = this.config.get<string>('auth.jwtPublicKey')!;

    const privKeyPem = Buffer.from(privKeyBase64, 'base64').toString('utf-8');
    const pubKeyPem = Buffer.from(pubKeyBase64, 'base64').toString('utf-8');

    this.privateKey = await importPKCS8(privKeyPem, 'EdDSA');
    this.publicKey = await importSPKI(pubKeyPem, 'EdDSA');
  }

  async signAccessToken(
    userId: string,
    role: string,
    sessionId: string,
    isEmailVerified = false,
  ): Promise<string> {
    return new SignJWT({ role, sid: sessionId, is_email_verified: isEmailVerified })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime(`${this.accessTokenTtl}s`)
      .sign(this.privateKey);
  }

  async verifyAccessToken(token: string): Promise<JwtPayload> {
    const { payload } = await jwtVerify(token, this.publicKey, {
      algorithms: ['EdDSA'],
    });
    return payload as unknown as JwtPayload;
  }

  generateRefreshToken(): string {
    return randomBytes(32).toString('base64url');
  }

  hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
