import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';

export interface GoogleUserProfile {
  googleId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  avatarUrl: string | null;
}

interface GoogleTokenResponse {
  access_token?: string;
}

interface GoogleUserInfoResponse {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

@Injectable()
export class GoogleOAuthService {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly callbackUrl: string;

  constructor(options?: { clientId?: string; clientSecret?: string; callbackUrl?: string }) {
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
    });

    if (!tokenRes.ok) {
      throw new UnauthorizedException('Failed to exchange Google OAuth code');
    }

    const tokenData = (await tokenRes.json()) as GoogleTokenResponse;
    if (!tokenData.access_token) {
      throw new UnauthorizedException('Google OAuth access token missing');
    }

    const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
      },
    });

    if (!profileRes.ok) {
      throw new UnauthorizedException('Failed to fetch Google user profile');
    }

    const profile = (await profileRes.json()) as GoogleUserInfoResponse;
    if (!profile.sub || !profile.email) {
      throw new UnauthorizedException('Incomplete Google user profile');
    }

    return {
      googleId: profile.sub,
      email: profile.email,
      emailVerified: Boolean(profile.email_verified),
      name: profile.name ?? profile.email,
      avatarUrl: profile.picture ?? null,
    };
  }
}
