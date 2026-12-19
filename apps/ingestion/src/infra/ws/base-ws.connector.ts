import WebSocket from 'ws';
import { type ExchangeId } from '@arb/domain';
import { type NormalizedTickEvent } from '@arb/contracts';
import {
  type MarketDataSourcePort,
  type WsConnectionState,
} from '../../domain/ports/market-data-source.port.js';
import { PairNormalizerService } from '../../domain/services/pair-normalizer.service.js';

export const MAX_BACKOFF_MS = 16_000;
export const BASE_BACKOFF_MS = 1_000;

export function computeReconnectDelayMs(
  attempt: number,
  randomFn: () => number = Math.random,
): number {
  const clampedAttempt = Math.max(0, Math.min(attempt, 10));
  const base = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** clampedAttempt);
  const jitter = Math.floor(randomFn() * Math.min(500, base * 0.25));
  return base + jitter;
}

export const DEFAULT_SUBSCRIBED_PAIRS = [
  'BTC-USDT',
  'ETH-USDT',
  'SOL-USDT',
  'XRP-USDT',
  'DOGE-USDT',
  'ADA-USDT',
  'AVAX-USDT',
  'LINK-USDT',
  'ENS-USDT',
  'BTC-USDC',
  'ETH-USDC',
  'BTC-USD',
  'ETH-USD',
] as const;

export abstract class BaseWsConnector implements MarketDataSourcePort {
  abstract readonly exchange: ExchangeId;
  protected readonly normalizer: PairNormalizerService;
  protected readonly volumeCache = new Map<string, number>();

  private ws: WebSocket | null = null;
  private wsState: WsConnectionState = 'disconnected';
  private reconnectCount = 0;
  private errorCount = 0;
  private lastTickAtMs: number | null = null;
  private backoffAttempt = 0;
  private stopped = true;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private onTickCallback: ((tick: NormalizedTickEvent) => void) | null = null;

  constructor(normalizer: PairNormalizerService = new PairNormalizerService()) {
    this.normalizer = normalizer;
  }

  async start(onTick: (tick: NormalizedTickEvent) => void): Promise<void> {
    this.stopped = false;
    this.onTickCallback = onTick;
    await this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.close();
      } catch {
        // Ignore close errors during shutdown
      }
      this.ws = null;
    }
    this.wsState = 'disconnected';
  }

  getLastTickAtMs(): number | null {
    return this.lastTickAtMs;
  }

  getWsState(): WsConnectionState {
    return this.wsState;
  }

  getReconnectCount(): number {
    return this.reconnectCount;
  }

  getErrorCount(): number {
    return this.errorCount;
  }

  updateVolumeCache(volumes: ReadonlyMap<string, number>): void {
    for (const [pair, vol] of volumes.entries()) {
      if (Number.isFinite(vol) && vol >= 0) {
        this.volumeCache.set(pair, vol);
      }
    }
  }

  abstract parseMessage(raw: unknown): NormalizedTickEvent[];

  protected abstract getWsUrl(): string | Promise<string>;
  protected abstract getSubscribeMessages(): unknown[];

  protected getHeartbeatPayload(): string | null {
    return null;
  }

  protected getHeartbeatIntervalMs(): number {
    return 20_000;
  }

  protected shouldIgnoreRawFrame(data: WebSocket.RawData, isBinary: boolean): boolean {
    void data;
    void isBinary;
    return false;
  }

  protected recordDecodeError(reason: string): void {
    this.errorCount += 1;
    if (this.errorCount <= 3 || this.errorCount % 50 === 0) {
      console.warn(
        JSON.stringify({
          level: 'warn',
          msg: reason,
          exchange: this.exchange,
        }),
      );
    }
  }

  protected parseRawFrame(
    data: WebSocket.RawData,
    isBinary: boolean,
  ): NormalizedTickEvent[] | null {
    void data;
    void isBinary;
    return null;
  }

  protected sendRaw(payload: string | object): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
    }
  }

  protected buildTick(params: {
    rawSymbol: string;
    bid: unknown;
    ask: unknown;
    bidQty?: unknown;
    askQty?: unknown;
    volume24hUsd?: unknown;
    timestampMs?: unknown;
  }): NormalizedTickEvent | null {
    const pair = this.normalizer.normalize(this.exchange, params.rawSymbol);
    if (!pair) {
      return null;
    }

    const bid = this.toPositiveNumber(params.bid);
    const ask = this.toPositiveNumber(params.ask);
    if (bid === null || ask === null) {
      return null;
    }

    const bidQty = this.toNonNegativeNumber(params.bidQty);
    const askQty = this.toNonNegativeNumber(params.askQty);

    const parsedVolume = this.toOptionalNonNegativeNumber(params.volume24hUsd);
    const volume24hUsd = parsedVolume ?? this.volumeCache.get(pair) ?? null;

    const ts = this.toTimestampMs(params.timestampMs);

    return {
      exchange: this.exchange,
      pair,
      bid,
      ask,
      bidQty,
      askQty,
      volume24hUsd,
      source: 'ws_direct',
      timestampMs: ts,
    };
  }

  protected toPositiveNumber(value: unknown): number | null {
    const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  protected toNonNegativeNumber(value: unknown): number {
    const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    return Number.isFinite(num) && num >= 0 ? num : 0;
  }

  protected toOptionalNonNegativeNumber(value: unknown): number | null {
    if (value === undefined || value === null || value === '') {
      return null;
    }
    const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  protected toTimestampMs(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      // Handle seconds vs milliseconds
      return value < 1_000_000_000_000 ? Math.trunc(value * 1000) : Math.trunc(value);
    }
    if (typeof value === 'string' && value.length > 0) {
      const asNum = Number(value);
      if (Number.isFinite(asNum) && asNum > 0) {
        return asNum < 1_000_000_000_000 ? Math.trunc(asNum * 1000) : Math.trunc(asNum);
      }
      const parsedDate = Date.parse(value);
      if (Number.isFinite(parsedDate) && parsedDate > 0) {
        return Math.trunc(parsedDate);
      }
    }
    return Date.now();
  }

  private async connect(): Promise<void> {
    if (this.stopped) {
      return;
    }
    this.wsState = 'connecting';

    let url: string;
    try {
      url = await this.getWsUrl();
    } catch (err) {
      this.errorCount += 1;
      console.warn(
        JSON.stringify({
          level: 'warn',
          msg: 'ws getWsUrl failed',
          exchange: this.exchange,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      this.scheduleReconnect();
      return;
    }

    if (this.stopped) {
      return;
    }

    const socket = new WebSocket(url, {
      maxPayload: 1 << 20,
      perMessageDeflate: false,
      handshakeTimeout: 10_000,
    });
    this.ws = socket;

    socket.on('open', () => {
      if (this.stopped) {
        socket.close();
        return;
      }
      this.wsState = 'connected';
      this.backoffAttempt = 0;

      for (const msg of this.getSubscribeMessages()) {
        socket.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
      }

      this.startHeartbeat(socket);
    });

    socket.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
      try {
        if (this.shouldIgnoreRawFrame(data, isBinary)) {
          return;
        }
        const rawTicks = this.parseRawFrame(data, isBinary);
        if (rawTicks !== null) {
          for (const tick of rawTicks) {
            this.lastTickAtMs = tick.timestampMs;
            this.onTickCallback?.(tick);
          }
          return;
        }
        const text = typeof data === 'string' ? data : data.toString('utf8');
        if (text === 'pong' || text === 'ping') {
          if (text === 'ping' && socket.readyState === WebSocket.OPEN) {
            socket.send('pong');
          }
          return;
        }

        const parsed: unknown = JSON.parse(text);
        const ticks = this.parseMessage(parsed);
        for (const tick of ticks) {
          this.lastTickAtMs = tick.timestampMs;
          this.onTickCallback?.(tick);
        }
      } catch (err) {
        this.recordDecodeError(
          `ws message error: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    });

    socket.on('error', (err: Error) => {
      this.errorCount += 1;
      console.warn(
        JSON.stringify({
          level: 'warn',
          msg: 'ws socket error',
          exchange: this.exchange,
          error: err.message,
        }),
      );
    });

    socket.on('close', (code: number, reason: Buffer) => {
      this.clearHeartbeat();
      this.wsState = 'disconnected';
      if (code !== 1000) {
        console.warn(
          JSON.stringify({
            level: 'warn',
            msg: 'ws unexpected close',
            exchange: this.exchange,
            code,
            reason: reason.toString('utf8'),
          }),
        );
      }
      if (!this.stopped) {
        this.reconnectCount += 1;
        this.scheduleReconnect();
      }
    });
  }

  private startHeartbeat(socket: WebSocket): void {
    this.clearHeartbeat();
    const intervalMs = this.getHeartbeatIntervalMs();
    this.heartbeatTimer = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) {
        return;
      }
      const payload = this.getHeartbeatPayload();
      if (payload !== null) {
        socket.send(payload);
      } else {
        socket.ping();
      }
    }, intervalMs);
    this.heartbeatTimer.unref?.();
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) {
      return;
    }
    const delayMs = computeReconnectDelayMs(this.backoffAttempt);
    this.backoffAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
