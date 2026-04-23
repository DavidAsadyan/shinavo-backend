export interface JwtPayload {
  sub: string;
  role: string;
  sid: string;
  iat: number;
  exp: number;
}

export interface AuthTokens {
  accessToken: string;
}

export interface SessionInfo {
  id: string;
  deviceName: string;
  deviceType: string;
  ipAddress: string;
  lastActiveAt: string;
  createdAt: string;
  isCurrent: boolean;
}
