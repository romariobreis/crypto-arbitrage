import { type ExchangeId } from '@arb/domain';
import { type NormalizedTickEvent } from '@arb/contracts';

export type WsConnectionState = 'connected' | 'connecting' | 'disconnected';

export interface MarketDataSourcePort {
  readonly exchange: ExchangeId;
  start(onTick: (tick: NormalizedTickEvent) => void): Promise<void>;
  stop(): Promise<void>;
  getLastTickAtMs(): number | null;
  getWsState?(): WsConnectionState;
  getReconnectCount?(): number;
  getErrorCount?(): number;
  updateVolumeCache?(volumes: ReadonlyMap<string, number>): void;
}

export interface RestFallbackResult {
  ticks: NormalizedTickEvent[];
  latencyMs: number;
}

export interface RestFallbackPort {
  readonly exchange: ExchangeId;
  fetchAllTickers(): Promise<RestFallbackResult>;
}
