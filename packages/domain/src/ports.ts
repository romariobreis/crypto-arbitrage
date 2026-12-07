export interface Clock {
  nowMs(): number;
  nowIso(): string;
}

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export interface EventBus {
  publish<T>(channel: string, payload: T): Promise<void>;
  subscribe<T>(
    channel: string,
    handler: (payload: T) => void | Promise<void>,
  ): Promise<() => Promise<void>>;
}
