import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type {
  AccessTokenPayload,
  TokenServicePort,
  VerifiedAccessToken,
} from '../../domain/ports/token-service.port.js';

@Injectable()
export class JwtTokenAdapter implements TokenServicePort {
  constructor(@Inject(JwtService) private readonly jwtService: JwtService) {}

  async signAccessToken(payload: AccessTokenPayload): Promise<string> {
    return this.jwtService.signAsync(payload);
  }

  async verifyAccessToken(token: string): Promise<VerifiedAccessToken> {
    return this.jwtService.verifyAsync<VerifiedAccessToken>(token);
  }

  generateOpaqueToken(): string {
    return randomBytes(48).toString('base64url');
  }

  hashOpaqueToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }
}
