import { type ExchangeId } from '@arb/domain';
import { type BaseWsConnector } from './base-ws.connector.js';
import { BinanceWsConnector } from './binance-ws.connector.js';
import { OkxWsConnector } from './okx-ws.connector.js';
import { BybitWsConnector } from './bybit-ws.connector.js';
import { GateioWsConnector } from './gateio-ws.connector.js';
import { CoinbaseWsConnector } from './coinbase-ws.connector.js';
import { BitgetWsConnector } from './bitget-ws.connector.js';
import { KrakenWsConnector } from './kraken-ws.connector.js';
import { KucoinWsConnector } from './kucoin-ws.connector.js';
import { MexcWsConnector } from './mexc-ws.connector.js';
import { CryptocomWsConnector } from './cryptocom-ws.connector.js';

export function createWsConnector(exchange: ExchangeId): BaseWsConnector {
  switch (exchange) {
    case 'binance':
      return new BinanceWsConnector();
    case 'okx':
      return new OkxWsConnector();
    case 'bybit':
      return new BybitWsConnector();
    case 'gateio':
      return new GateioWsConnector();
    case 'coinbase':
      return new CoinbaseWsConnector();
    case 'bitget':
      return new BitgetWsConnector();
    case 'kraken':
      return new KrakenWsConnector();
    case 'kucoin':
      return new KucoinWsConnector();
    case 'mexc':
      return new MexcWsConnector();
    case 'cryptocom':
      return new CryptocomWsConnector();
  }
}

export {
  BinanceWsConnector,
  OkxWsConnector,
  BybitWsConnector,
  GateioWsConnector,
  CoinbaseWsConnector,
  BitgetWsConnector,
  KrakenWsConnector,
  KucoinWsConnector,
  MexcWsConnector,
  CryptocomWsConnector,
};
