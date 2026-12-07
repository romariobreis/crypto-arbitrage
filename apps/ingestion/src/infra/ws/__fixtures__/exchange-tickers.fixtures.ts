export const BINANCE_TICKER_FIXTURE = {
  u: 400900217,
  s: 'BTCUSDT',
  b: '95000.10',
  B: '1.25',
  a: '95000.20',
  A: '0.85',
};

export const OKX_TICKER_FIXTURE = {
  arg: { channel: 'tickers', instId: 'BTC-USDT' },
  data: [
    {
      instType: 'SPOT',
      instId: 'BTC-USDT',
      last: '95000.5',
      askPx: '95001.0',
      askSz: '0.5',
      bidPx: '95000.0',
      bidSz: '1.2',
      volCcy24h: '1250000000',
      ts: '1733577500000',
    },
  ],
};

export const BYBIT_TICKER_FIXTURE = {
  topic: 'tickers.BTCUSDT',
  type: 'snapshot',
  ts: 1733577500000,
  data: {
    symbol: 'BTCUSDT',
    bid1Price: '95000.00',
    bid1Size: '1.1',
    ask1Price: '95000.50',
    ask1Size: '0.9',
    turnover24h: '980000000',
  },
};

export const GATEIO_TICKER_FIXTURE = {
  time: 1733577500,
  channel: 'spot.tickers',
  event: 'update',
  result: {
    currency_pair: 'BTC_USDT',
    lowest_ask: '95001.0',
    highest_bid: '95000.0',
    quote_volume: '450000000',
  },
};

export const COINBASE_TICKER_FIXTURE = {
  type: 'ticker',
  product_id: 'BTC-USD',
  best_bid: '95000.00',
  best_bid_size: '0.75',
  best_ask: '95001.00',
  best_ask_size: '0.60',
  volume_24h: '12000',
  price: '95000.50',
  time: '2026-12-07T13:00:00.000000Z',
};

export const BITGET_TICKER_FIXTURE = {
  action: 'snapshot',
  arg: { instType: 'SPOT', channel: 'ticker', instId: 'BTCUSDT' },
  data: [
    {
      instId: 'BTCUSDT',
      bidPr: '95000.0',
      bidSz: '1.4',
      askPr: '95001.0',
      askSz: '1.1',
      quoteVolume: '320000000',
      ts: '1733577500000',
    },
  ],
};

export const KRAKEN_TICKER_FIXTURE = {
  channel: 'ticker',
  type: 'update',
  data: [
    {
      symbol: 'BTC/USDT',
      bid: 95000.0,
      bid_qty: 1.2,
      ask: 95002.0,
      ask_qty: 0.9,
      volume: 5000,
      vwap: 94800.0,
    },
  ],
};

export const KUCOIN_TICKER_FIXTURE = {
  type: 'message',
  topic: '/market/ticker:all',
  subject: 'BTC-USDT',
  data: {
    bestAsk: '95001.0',
    bestAskSize: '0.5',
    bestBid: '95000.0',
    bestBidSize: '1.0',
    time: 1733577500000,
  },
};

export const MEXC_TICKER_FIXTURE = {
  c: 'spot@public.bookTicker.v3.api@BTCUSDT',
  d: {
    A: '0.8',
    B: '1.3',
    a: '95001.0',
    b: '95000.0',
  },
  s: 'BTCUSDT',
  t: 1733577500000,
};

export const CRYPTOCOM_TICKER_FIXTURE = {
  method: 'subscribe',
  result: {
    instrument_name: 'BTC_USDT',
    subscription: 'ticker.BTC_USDT',
    channel: 'ticker',
    data: [
      {
        b: '95000.0',
        k: '95001.0',
        bs: '0.9',
        as: '0.7',
        vv: '180000000',
        t: 1733577500000,
      },
    ],
  },
};
