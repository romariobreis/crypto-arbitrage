export type IdentityErrorCode =
  | 'EMAIL_ALREADY_EXISTS'
  | 'INVALID_CREDENTIALS'
  | 'INVALID_REFRESH_TOKEN'
  | 'OAUTH_ACCOUNT_CONFLICT'
  | 'REFRESH_TOKEN_REUSE_DETECTED'
  | 'USER_NOT_FOUND';

export class IdentityError extends Error {
  constructor(
    public readonly code: IdentityErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'IdentityError';
  }
}

export class EmailAlreadyExistsError extends IdentityError {
  constructor(email: string) {
    super('EMAIL_ALREADY_EXISTS', `Email already registered: ${email}`);
    this.name = 'EmailAlreadyExistsError';
  }
}

export class InvalidCredentialsError extends IdentityError {
  constructor() {
    super('INVALID_CREDENTIALS', 'Invalid email or password');
    this.name = 'InvalidCredentialsError';
  }
}

export class InvalidRefreshTokenError extends IdentityError {
  constructor(message = 'Invalid or expired refresh token') {
    super('INVALID_REFRESH_TOKEN', message);
    this.name = 'InvalidRefreshTokenError';
  }
}

export class RefreshTokenReuseDetectedError extends IdentityError {
  constructor() {
    super('REFRESH_TOKEN_REUSE_DETECTED', 'Refresh token reuse detected; session family revoked');
    this.name = 'RefreshTokenReuseDetectedError';
  }
}

export class UserNotFoundError extends IdentityError {
  constructor(userId: string) {
    super('USER_NOT_FOUND', `User not found: ${userId}`);
    this.name = 'UserNotFoundError';
  }
}

export class OAuthAccountConflictError extends IdentityError {
  constructor() {
    super('OAUTH_ACCOUNT_CONFLICT', 'Email is already linked to a different Google account');
    this.name = 'OAuthAccountConflictError';
  }
}
