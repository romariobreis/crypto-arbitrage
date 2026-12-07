import type { UserRole } from '../entities/user.entity.js';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
}

export interface VerifiedAccessToken extends AccessTokenPayload {
  iat?: number;
  exp?: number;
}

export const TOKEN_SERVICE_PORT = Symbol('TOKEN_SERVICE_PORT');

export interface TokenServicePort {
  signAccessToken(payload: AccessTokenPayload): Promise<string>;
  verifyAccessToken(token: string): Promise<VerifiedAccessToken>;
  generateOpaqueToken(): string;
  hashOpaqueToken(rawToken: string): string;
}
