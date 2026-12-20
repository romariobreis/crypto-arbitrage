import { describe, expect, it } from 'vitest';
import { ApiError } from '../shared/api/client.js';
import { shouldRetryQuery } from './providers.js';

describe('shouldRetryQuery', () => {
  it('does not retry 404 ApiError even at failureCount 0', () => {
    expect(shouldRetryQuery(0, new ApiError(404, 'Not found'))).toBe(false);
    expect(shouldRetryQuery(1, new ApiError(404, 'Not found'))).toBe(false);
  });

  it('retries 500 ApiError once (true at 0, false at 1)', () => {
    expect(shouldRetryQuery(0, new ApiError(500, 'Server error'))).toBe(true);
    expect(shouldRetryQuery(1, new ApiError(500, 'Server error'))).toBe(false);
  });

  it('retries plain Error once', () => {
    expect(shouldRetryQuery(0, new Error('Network failure'))).toBe(true);
    expect(shouldRetryQuery(1, new Error('Network failure'))).toBe(false);
  });
});
