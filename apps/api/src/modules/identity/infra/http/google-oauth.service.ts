import {
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';

export interface GoogleUserProfile {
  googleId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  avatarUrl: string | null;
}

const GoogleTokenResponseSchema = z.object({
  access_token: z.string().min(1),
});

const GoogleUserInfoResponseSchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
  email_verified: z.boolean().optional(),
  name: z.string().optional(),
  picture: z.string().optional(),
});

@Injectable()
export class GoogleOAuthService {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly callbackUrl: string;

  constructor(
    @Optional() options?: { clientId?: string; clientSecret?: string; callbackUrl?: string },
  ) {
    this.clientId = options?.clientId ?? process.env['GOOGLE_CLIENT_ID'] ?? '';
    this.clientSecret = options?.clientSecret ?? process.env['GOOGLE_CLIENT_SECRET'] ?? '';
    this.callbackUrl =
      options?.callbackUrl ??
      process.env['GOOGLE_CALLBACK_URL'] ??
      'http://localhost:3000/v1/auth/google/callback';
  }

  buildAuthorizationUrl(state: string): string {
    if (!this.clientId || !this.clientSecret) {
      throw new ServiceUnavailableException('Google OAuth2 is not configured');
    }

    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.callbackUrl,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      access_type: 'online',
      prompt: 'select_account',
    });

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  async exchangeCodeForProfile(code: string): Promise<GoogleUserProfile> {
    if (!this.clientId || !this.clientSecret) {
      throw new ServiceUnavailableException('Google OAuth2 is not configured');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: this.callbackUrl,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!tokenRes.ok) {
      throw new UnauthorizedException('Failed to exchange Google OAuth code');
    }

    const tokenData = GoogleTokenResponseSchema.safeParse(await tokenRes.json());
    if (!tokenData.success) {
      throw new UnauthorizedException('Google OAuth access token missing');
    }

    const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: {
        Authorization: `Bearer ${tokenData.data.access_token}`,
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!profileRes.ok) {
      throw new UnauthorizedException('Failed to fetch Google user profile');
    }

    const profile = GoogleUserInfoResponseSchema.safeParse(await profileRes.json());
    if (!profile.success) {
      throw new UnauthorizedException('Incomplete Google user profile');
    }

    return {
      googleId: profile.data.sub,
      email: profile.data.email,
      emailVerified: Boolean(profile.data.email_verified),
      name: profile.data.name ?? profile.data.email,
      avatarUrl: profile.data.picture ?? null,
    };
  }
}
