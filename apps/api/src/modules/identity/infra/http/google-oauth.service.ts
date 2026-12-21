import {
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { sanitizeErrorMessage } from '@arb/config';
import { z } from 'zod';

export interface GoogleUserProfile {
  googleId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  avatarUrl: string | null;
}

const PRE_CONNECT_ERROR_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);

const REQUEST_TIMEOUT_MS = 7_000;
const DEFAULT_RETRY_DELAY_MS = 300;
const MAX_RETRY_ATTEMPTS = 2;

function isPreConnectNetworkError(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 5) {
    return false;
  }
  const errObj = error as { code?: unknown; cause?: unknown; errors?: unknown };
  if (typeof errObj.code === 'string' && PRE_CONNECT_ERROR_CODES.has(errObj.code)) {
    return true;
  }
  if (Array.isArray(errObj.errors) && errObj.errors.length > 0) {
    return errObj.errors.every((inner) => isPreConnectNetworkError(inner, depth + 1));
  }
  if (errObj.cause !== undefined) {
    return isPreConnectNetworkError(errObj.cause, depth + 1);
  }
  return false;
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
  private readonly logger = new Logger(GoogleOAuthService.name);
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly callbackUrl: string;
  private readonly retryDelayMs: number;

  constructor(
    @Optional()
    options?: {
      clientId?: string;
      clientSecret?: string;
      callbackUrl?: string;
      retryDelayMs?: number;
    },
  ) {
    this.clientId = options?.clientId ?? process.env['GOOGLE_CLIENT_ID'] ?? '';
    this.clientSecret = options?.clientSecret ?? process.env['GOOGLE_CLIENT_SECRET'] ?? '';
    this.callbackUrl =
      options?.callbackUrl ??
      process.env['GOOGLE_CALLBACK_URL'] ??
      'http://localhost:3000/v1/auth/google/callback';
    this.retryDelayMs =
      typeof options?.retryDelayMs === 'number' &&
      Number.isFinite(options.retryDelayMs) &&
      options.retryDelayMs >= 0
        ? options.retryDelayMs
        : DEFAULT_RETRY_DELAY_MS;
  }

  buildAuthorizationUrl(state: string): string {
    if (!this.clientId || !this.clientSecret) {
      this.logger.error('Google OAuth2 credentials are not configured');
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
      this.logger.error('Google OAuth2 credentials are not configured');
      throw new ServiceUnavailableException('Google OAuth2 is not configured');
    }

    const tokenRes = await this.fetchWithRetry(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: this.clientId,
          client_secret: this.clientSecret,
          redirect_uri: this.callbackUrl,
          grant_type: 'authorization_code',
        }),
      },
      'token',
      { retryPolicy: 'pre-connect', secrets: [code] },
    );

    if (!tokenRes.ok) {
      this.logger.warn(`Google OAuth token returned HTTP ${tokenRes.status}`);
      if (tokenRes.status >= 500 || tokenRes.status === 429) {
        throw new ServiceUnavailableException('Google OAuth service is temporarily unavailable');
      }
      throw new UnauthorizedException('Failed to exchange Google OAuth code');
    }

    const tokenJson = await this.readJsonSafely(tokenRes, 'token');
    const tokenData = GoogleTokenResponseSchema.safeParse(tokenJson);
    if (!tokenData.success) {
      this.logger.warn('Google OAuth token response missing access_token');
      throw new UnauthorizedException('Google OAuth access token missing');
    }

    const profileRes = await this.fetchWithRetry(
      'https://openidconnect.googleapis.com/v1/userinfo',
      {
        headers: {
          Authorization: `Bearer ${tokenData.data.access_token}`,
        },
      },
      'userinfo',
      { retryPolicy: 'any-network', secrets: [code, tokenData.data.access_token] },
    );

    if (!profileRes.ok) {
      this.logger.warn(`Google OAuth userinfo returned HTTP ${profileRes.status}`);
      if (profileRes.status >= 500 || profileRes.status === 429) {
        throw new ServiceUnavailableException('Google OAuth service is temporarily unavailable');
      }
      throw new UnauthorizedException('Failed to fetch Google user profile');
    }

    const profileJson = await this.readJsonSafely(profileRes, 'userinfo');
    const profile = GoogleUserInfoResponseSchema.safeParse(profileJson);
    if (!profile.success) {
      this.logger.warn('Google OAuth userinfo response failed schema validation');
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

  private async readJsonSafely(response: Response, label: string): Promise<unknown> {
    try {
      return await response.json();
    } catch (error) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'unknown';
      this.logger.warn(
        `Google OAuth ${label} body read failed (${errorName}, HTTP ${response.status}, content-type=${contentType})`,
      );
      throw new ServiceUnavailableException('Google OAuth service returned an invalid response');
    }
  }

  private async fetchWithRetry(
    url: string,
    init: RequestInit,
    label: string,
    options: { retryPolicy: 'pre-connect' | 'any-network'; secrets?: string[] },
  ): Promise<Response> {
    const secrets = [this.clientSecret, ...(options.secrets ?? [])];
    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
      try {
        return await fetch(url, {
          ...init,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        const canRetry =
          attempt < MAX_RETRY_ATTEMPTS &&
          (options.retryPolicy === 'any-network' || isPreConnectNetworkError(error));
        this.logger.warn(
          `Google OAuth ${label} fetch failed (attempt ${attempt}/${MAX_RETRY_ATTEMPTS}): ${sanitizeErrorMessage(error, { secrets })}`,
        );
        if (!canRetry) {
          break;
        }
        if (this.retryDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
        }
      }
    }
    throw new ServiceUnavailableException('Google OAuth service is temporarily unavailable');
  }
}
