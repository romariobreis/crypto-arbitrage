import { request } from 'undici';
import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector } from './base-ws.connector.js';

export interface KucoinBulletResponse {
  code?: string;
  data?: {
    token?: string;
    instanceServers?: Array<{
      endpoint?: string;
      pingInterval?: number;
    }>;
  };
}

export type KucoinTokenFetcher = () => Promise<{ wsUrl: string; pingIntervalMs: number }>;

async function defaultFetchKucoinToken(): Promise<{ wsUrl: string; pingIntervalMs: number }> {
  const { statusCode, body } = await request('https://api.kucoin.com/api/v1/bullet-public', {
    method: 'POST',
  });
  if (statusCode < 200 || statusCode >= 300) {
    throw new Error(`KuCoin bullet-public failed with status ${statusCode}`);
  }
  const json = (await body.json()) as KucoinBulletResponse;
  const token = json.data?.token;
  const server = json.data?.instanceServers?.[0];
  if (!token || !server?.endpoint) {
    throw new Error('KuCoin bullet-public returned invalid token payload');
  }
  const separator = server.endpoint.includes('?') ? '&' : '?';
  return {
    wsUrl: `${server.endpoint}${separator}token=${token}`,
    pingIntervalMs: server.pingInterval ?? 18_000,
  };
}

interface KucoinTickerData {
  bestAsk?: unknown;
  bestAskSize?: unknown;
  bestBid?: unknown;
  bestBidSize?: unknown;
  time?: unknown;
}

interface KucoinWsMessage {
  type?: unknown;
  topic?: unknown;
  subject?: unknown;
  data?: unknown;
}

export class KucoinWsConnector extends BaseWsConnector {
  readonly exchange = 'kucoin' as const;
  private readonly fetchToken: KucoinTokenFetcher;
  private pingIntervalMs = 18_000;

  constructor(fetchToken: KucoinTokenFetcher = defaultFetchKucoinToken) {
    super();
    this.fetchToken = fetchToken;
  }

  protected async getWsUrl(): Promise<string> {
    const info = await this.fetchToken();
    this.pingIntervalMs = info.pingIntervalMs;
    return info.wsUrl;
  }

  protected getSubscribeMessages(): unknown[] {
    return [
      {
        id: String(Date.now()),
        type: 'subscribe',
        topic: '/market/ticker:all',
        privateChannel: false,
        response: true,
      },
    ];
  }

  protected override getHeartbeatPayload(): string {
    return JSON.stringify({ id: String(Date.now()), type: 'ping' });
  }

  protected override getHeartbeatIntervalMs(): number {
    return this.pingIntervalMs;
  }

  parseMessage(raw: unknown): NormalizedTickEvent[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }
    const msg = raw as KucoinWsMessage;
    if (
      msg.type !== 'message' ||
      typeof msg.subject !== 'string' ||
      !msg.data ||
      typeof msg.data !== 'object'
    ) {
      return [];
    }

    const data = msg.data as KucoinTickerData;
    const tick = this.buildTick({
      rawSymbol: msg.subject,
      bid: data.bestBid,
      ask: data.bestAsk,
      bidQty: data.bestBidSize,
      askQty: data.bestAskSize,
      timestampMs: data.time,
    });

    return tick ? [tick] : [];
  }
}
