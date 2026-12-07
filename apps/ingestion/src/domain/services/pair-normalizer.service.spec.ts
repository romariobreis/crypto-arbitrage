import { describe, expect, it } from 'vitest';
import { PairNormalizerService } from './pair-normalizer.service.js';

describe('PairNormalizerService', () => {
  const normalizer = new PairNormalizerService();

  it('normalizes concatenated USDT/USDC/USD pairs (Binance, Bybit, Bitget, MEXC)', () => {
    expect(normalizer.normalize('binance', 'BTCUSDT')).toBe('BTC-USDT');
    expect(normalizer.normalize('bybit', 'ETHUSDC')).toBe('ETH-USDC');
    expect(normalizer.normalize('bitget', 'SOLUSD')).toBe('SOL-USD');
    expect(normalizer.normalize('mexc', 'ENSUSDT')).toBe('ENS-USDT');
  });

  it('normalizes hyphen and underscore pairs (OKX, Coinbase, KuCoin, Gate.io, Crypto.com)', () => {
    expect(normalizer.normalize('okx', 'BTC-USDT')).toBe('BTC-USDT');
    expect(normalizer.normalize('coinbase', 'BTC-USD')).toBe('BTC-USD');
    expect(normalizer.normalize('kucoin', 'ETH-USDC')).toBe('ETH-USDC');
    expect(normalizer.normalize('gateio', 'BTC_USDT')).toBe('BTC-USDT');
    expect(normalizer.normalize('cryptocom', 'SOL_USDT')).toBe('SOL-USDT');
  });

  it('normalizes Kraken XBT -> BTC and legacy XXBTZUSD formats', () => {
    expect(normalizer.normalize('kraken', 'XBT/USDT')).toBe('BTC-USDT');
    expect(normalizer.normalize('kraken', 'XBT/USD')).toBe('BTC-USD');
    expect(normalizer.normalize('kraken', 'XXBTZUSD')).toBe('BTC-USD');
    expect(normalizer.normalize('kraken', 'XETH/ZUSD')).toBe('ETH-USD');
    expect(normalizer.normalize('kraken', 'SOL/USDC')).toBe('SOL-USDC');
  });

  it('trims whitespace and uppercases lowercase symbols', () => {
    expect(normalizer.normalize('binance', '  btcUsdt ')).toBe('BTC-USDT');
  });

  it('rejects non-USD/USDT/USDC quotes and derivatives', () => {
    expect(normalizer.normalize('binance', 'ETHBTC')).toBeNull();
    expect(normalizer.normalize('kraken', 'XBT/EUR')).toBeNull();
    expect(normalizer.normalize('okx', 'BTC-USDT-SWAP')).toBeNull();
    expect(normalizer.normalize('bybit', 'BTC/USDT:USDT')).toBeNull();
    expect(normalizer.normalize('gateio', 'BTC-USDT-PERP')).toBeNull();
  });

  it('rejects empty, malformed, or same-asset symbols', () => {
    expect(normalizer.normalize('binance', '')).toBeNull();
    expect(normalizer.normalize('binance', 'USDT')).toBeNull();
    expect(normalizer.normalize('okx', 'USDT-USDT')).toBeNull();
    expect(normalizer.normalize('okx', 'BTC-USDT-240329')).toBeNull();
    expect(normalizer.normalize('okx', '-USDT')).toBeNull();
    expect(normalizer.normalize('okx', 'BTC.A-USDT')).toBeNull();
  });
});
