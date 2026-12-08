import type {
  ExchangeHealth,
  ExchangeMetadataSnapshot,
  InfeasibleReason,
  OpportunityEvent,
} from '@arb/contracts';
import type { ExchangeId } from '@arb/domain';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: 'USER' | 'ADMIN';
  avatarUrl?: string | null;
}

export interface AuthResponse {
  user: PublicUser;
  accessToken: string;
}

export interface UserPreferences {
  theme: 'dark' | 'light';
  locale: 'pt-BR' | 'en';
  disabledRoutes: string[];
  favoritePairs: string[];
}

export interface ArbitrageKpiSummary {
  totalOpportunities: number;
  netProfitableCount: number;
  bestSpread: number;
  totalLiquidityUsd: number;
  activeRoutes: number;
  totalRoutes: number;
}

export interface ListArbitrageResponse {
  items: OpportunityEvent[];
  kpis: ArbitrageKpiSummary;
}

export interface OpportunityDetailResponse extends OpportunityEvent {
  buyExchangeUrl: string;
  sellExchangeUrl: string;
  buyExchangeMeta: ExchangeMetadataSnapshot | null;
  sellExchangeMeta: ExchangeMetadataSnapshot | null;
}

export type OrderBookLevel = [price: number, qty: number];

export interface OrderBookResponse {
  exchange: ExchangeId;
  pair: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  availableBuy: number;
  availableSell: number;
  fetchedAtMs: number;
}

export interface SimulateProfitResponse {
  opportunityId: string;
  investmentUsd: number;
  buyQty: number;
  buyFeeUsd: number;
  sellTotalUsd: number;
  sellFeeUsd: number;
  withdrawFeeUsd: number;
  grossProfitUsd: number;
  netProfitUsd: number;
  netProfitPct: number;
  executable: boolean;
  infeasibleReason: InfeasibleReason | null;
  estimatedFees: boolean;
}

export interface ExchangeHealthResponse {
  generatedAtMs: number;
  exchanges: ExchangeHealth[];
}

export interface UsdtBrlRateResponse {
  rate: number | null;
  source: string;
  updatedAtMs: number;
}

export interface OpportunityUpdateMessage {
  pair: string;
  opportunities: OpportunityEvent[];
  removedIds: string[];
  updatedAtMs: number;
}
