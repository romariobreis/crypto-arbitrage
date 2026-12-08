import type { ExchangeId } from '@arb/domain';

export const EXCHANGE_LABELS: Record<ExchangeId, string> = {
  binance: 'Binance',
  okx: 'OKX',
  bybit: 'Bybit',
  gateio: 'Gate.io',
  coinbase: 'Coinbase',
  bitget: 'Bitget',
  kraken: 'Kraken',
  kucoin: 'KuCoin',
  mexc: 'MEXC',
  cryptocom: 'Crypto.com',
};

export const EXCHANGE_SHORT: Record<ExchangeId, string> = {
  binance: 'BNB',
  okx: 'OKX',
  bybit: 'BYB',
  gateio: 'GAT',
  coinbase: 'CBP',
  bitget: 'BGT',
  kraken: 'KRK',
  kucoin: 'KCS',
  mexc: 'MXC',
  cryptocom: 'CDC',
};

export const EXCHANGE_COLORS: Record<ExchangeId, string> = {
  binance: '#f3ba2f',
  okx: '#94a3b8',
  bybit: '#f7a600',
  gateio: '#2354e6',
  coinbase: '#0052ff',
  bitget: '#00f0ff',
  kraken: '#5741d9',
  kucoin: '#24ae8f',
  mexc: '#16b979',
  cryptocom: '#1199fa',
};

export const EXCHANGE_TEXT_ON_COLOR: Record<ExchangeId, string> = {
  binance: '#020617',
  okx: '#020617',
  bybit: '#020617',
  gateio: '#ffffff',
  coinbase: '#ffffff',
  bitget: '#020617',
  kraken: '#ffffff',
  kucoin: '#020617',
  mexc: '#020617',
  cryptocom: '#ffffff',
};

export function formatPrice(value: number): string {
  if (!Number.isFinite(value)) return '$0.00';
  if (value >= 1000)
    return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (value >= 1) return `$${value.toFixed(4)}`;
  return `$${value.toPrecision(4)}`;
}

export function formatUsd(value: number, signed = false): string {
  if (!Number.isFinite(value)) return '$0.00';
  const abs = Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (signed) {
    return value >= 0 ? `+$${abs}` : `-$${abs}`;
  }
  return value < 0 ? `-$${abs}` : `$${abs}`;
}

export function formatCompactUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

export function formatPct(value: number, signed = true): string {
  if (!Number.isFinite(value)) return '0.00%';
  const prefix = signed && value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(2)}%`;
}

export function formatTimeHms(timestampMs: number): string {
  const d = new Date(timestampMs);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
