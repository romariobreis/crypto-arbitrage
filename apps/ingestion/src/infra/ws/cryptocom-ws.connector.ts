import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector, DEFAULT_SUBSCRIBED_PAIRS } from './base-ws.connector.js';

interface CryptocomTickerItem {
  b?: unknown;
  k?: unknown;
  bs?: unknown;
  as?: unknown;
  vv?: unknown;
  t?: unknown;
}

interface CryptocomWsMessage {
  id?: unknown;
  method?: unknown;
  result?: {
    instrument_name?: unknown;
    channel?: unknown;
    data?: unknown;
  };
}

export class CryptocomWsConnector extends BaseWsConnector {
  readonly exchange = 'cryptocom' as const;
  private readonly pairs: readonly string[];

  constructor(pairs: readonly string[] = DEFAULT_SUBSCRIBED_PAIRS) {
    super();
    this.pairs = pairs;
  }

  protected getWsUrl(): string {
    return 'wss://stream.crypto.com/exchange/v1/market';
  }

  protected getSubscribeMessages(): unknown[] {
    return [
      {
        id: 1,
        method: 'subscribe',
        params: {
          channels: this.pairs.map((pair) => `ticker.${pair.replace('-', '_')}`),
        },
      },
    ];
  }

  protected override getHeartbeatPayload(): string {
    return JSON.stringify({ id: Date.now(), method: 'public/respond-heartbeat' });
  }

  parseMessage(raw: unknown): NormalizedTickEvent[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }
    const msg = raw as CryptocomWsMessage;
    if (msg.method === 'public/heartbeat') {
      this.sendRaw({ id: msg.id, method: 'public/respond-heartbeat' });
      return [];
    }
    const result = msg.result;
    if (
      !result ||
      typeof result !== 'object' ||
      result.channel !== 'ticker' ||
      typeof result.instrument_name !== 'string' ||
      !Array.isArray(result.data)
    ) {
      return [];
    }

    const ticks: NormalizedTickEvent[] = [];
    for (const item of result.data) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const ticker = item as CryptocomTickerItem;
      const tick = this.buildTick({
        rawSymbol: result.instrument_name,
        bid: ticker.b,
        ask: ticker.k,
        bidQty: ticker.bs ?? 0,
        askQty: ticker.as ?? 0,
        volume24hUsd: ticker.vv,
        timestampMs: ticker.t,
      });
      if (tick) {
        ticks.push(tick);
      }
    }
    return ticks;
  }
}
