import { type ExchangeId, parseNormalizedPair } from '@arb/domain';

export class ExchangeUrlBuilderService {
  buildSpotTradeUrl(exchange: ExchangeId, pair: string): string {
    const { base, quote } = parseNormalizedPair(pair);

    switch (exchange) {
      case 'binance':
        return `https://www.binance.com/en/trade/${base}_${quote}?type=spot`;
      case 'okx':
        return `https://www.okx.com/trade-spot/${base.toLowerCase()}-${quote.toLowerCase()}`;
      case 'bybit':
        return `https://www.bybit.com/en/trade/spot/${base}/${quote}`;
      case 'gateio':
        return `https://www.gate.io/trade/${base}_${quote}`;
      case 'coinbase':
        return `https://www.coinbase.com/advanced-trade/spot/${base}-${quote}`;
      case 'bitget':
        return `https://www.bitget.com/spot/${base}${quote}`;
      case 'kraken':
        return `https://pro.kraken.com/app/trade/${base.toLowerCase()}-${quote.toLowerCase()}`;
      case 'kucoin':
        return `https://www.kucoin.com/trade/${base}-${quote}`;
      case 'mexc':
        return `https://www.mexc.com/exchange/${base}_${quote}`;
      case 'cryptocom':
        return `https://crypto.com/exchange/trade/${base}_${quote}`;
    }
  }
}
