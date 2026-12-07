import { type ExchangeId, type NormalizedPairValue, formatNormalizedPair } from '@arb/domain';

const ALLOWED_QUOTES = ['USDT', 'USDC', 'USD'] as const;
const ALLOWED_QUOTE_SET: ReadonlySet<string> = new Set(ALLOWED_QUOTES);

const KRAKEN_ASSET_ALIASES: Readonly<Record<string, string>> = {
  XBT: 'BTC',
  XXBT: 'BTC',
  ZUSD: 'USD',
  XETH: 'ETH',
  XLTC: 'LTC',
  XXRP: 'XRP',
  XXLM: 'XLM',
  XDG: 'DOGE',
  XXDG: 'DOGE',
};

const ALPHANUMERIC_RE = /^[A-Z0-9]+$/;

export class PairNormalizerService {
  normalize(exchange: ExchangeId, rawSymbol: string): NormalizedPairValue | null {
    const trimmed = rawSymbol.trim().toUpperCase();
    if (!trimmed) {
      return null;
    }

    // Reject futures/perpetual/margin suffixes like BTC-USDT-SWAP or BTC/USDT:USDT
    if (trimmed.includes(':') || trimmed.endsWith('-SWAP') || trimmed.endsWith('-PERP')) {
      return null;
    }

    const parsed = this.splitSymbol(trimmed);
    if (!parsed) {
      return null;
    }

    const base = this.normalizeAsset(exchange, parsed.base);
    const quote = this.normalizeAsset(exchange, parsed.quote);

    if (!base || !quote || base === quote) {
      return null;
    }

    if (!ALLOWED_QUOTE_SET.has(quote)) {
      return null;
    }

    if (!ALPHANUMERIC_RE.test(base) || !ALPHANUMERIC_RE.test(quote)) {
      return null;
    }

    return formatNormalizedPair(base, quote);
  }

  private splitSymbol(symbol: string): { base: string; quote: string } | null {
    for (const sep of ['/', '-', '_']) {
      const idx = symbol.indexOf(sep);
      if (idx !== -1) {
        // Reject symbols with multiple separators (e.g. BTC-USDT-240329)
        if (symbol.indexOf(sep, idx + 1) !== -1) {
          return null;
        }
        const base = symbol.slice(0, idx);
        const quote = symbol.slice(idx + 1);
        return base && quote ? { base, quote } : null;
      }
    }

    // Concatenated format (e.g. BTCUSDT, ETHUSDC, SOLUSD, XXBTZUSD)
    // Check ZUSD first for Kraken legacy pairs, then USDT, USDC, USD in descending length order
    for (const suffix of ['USDT', 'USDC', 'ZUSD', 'USD'] as const) {
      if (symbol.endsWith(suffix) && symbol.length > suffix.length) {
        return {
          base: symbol.slice(0, symbol.length - suffix.length),
          quote: suffix,
        };
      }
    }

    return null;
  }

  private normalizeAsset(exchange: ExchangeId, asset: string): string {
    if (exchange === 'kraken') {
      return KRAKEN_ASSET_ALIASES[asset] ?? asset;
    }
    return asset;
  }
}
