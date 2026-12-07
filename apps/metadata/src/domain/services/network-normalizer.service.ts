/**
 * Declarative alias table mapping heterogeneous exchange network names to canonical codes.
 */
export const NETWORK_ALIAS_MAP: Readonly<Record<string, string>> = {
  // Ethereum (ERC20)
  ETH: 'ERC20',
  ERC20: 'ERC20',
  'ERC-20': 'ERC20',
  ETHEREUM: 'ERC20',
  ETHERC20: 'ERC20',
  ETHEREUMMAINNET: 'ERC20',

  // Tron (TRC20)
  TRX: 'TRC20',
  TRC20: 'TRC20',
  'TRC-20': 'TRC20',
  TRON: 'TRC20',
  TRXTRC20: 'TRC20',

  // BNB Smart Chain (BEP20)
  BSC: 'BEP20',
  BEP20: 'BEP20',
  'BEP-20': 'BEP20',
  BNB: 'BEP20',
  BNBSMARTCHAIN: 'BEP20',
  BSCBEP20: 'BEP20',
  'BEP20(BSC)': 'BEP20',

  // Solana
  SOL: 'SOL',
  SOLANA: 'SOL',
  SOLSOL: 'SOL',

  // Arbitrum One
  ARB: 'ARBITRUM',
  ARB1: 'ARBITRUM',
  ARBITRUM: 'ARBITRUM',
  ARBITRUMONE: 'ARBITRUM',
  'ARBITRUM-ONE': 'ARBITRUM',
  ARBITRUM1: 'ARBITRUM',

  // Optimism
  OP: 'OPTIMISM',
  OPT: 'OPTIMISM',
  OPTIMISM: 'OPTIMISM',
  OPMAINNET: 'OPTIMISM',
  OPTIMISMMAINNET: 'OPTIMISM',

  // Polygon
  MATIC: 'POLYGON',
  POL: 'POLYGON',
  POLYGON: 'POLYGON',
  POLYGONPOS: 'POLYGON',
  MATICPOLYGON: 'POLYGON',

  // Base
  BASE: 'BASE',
  BASEMAINNET: 'BASE',

  // Avalanche C-Chain
  AVAX: 'AVAXC',
  AVAXC: 'AVAXC',
  'AVAX-C': 'AVAXC',
  AVAXCCHAIN: 'AVAXC',
  AVALANCHE: 'AVAXC',
  AVALANCHECCHAIN: 'AVAXC',
  CCHAIN: 'AVAXC',

  // TON
  TON: 'TON',
  TONCOIN: 'TON',
  THEOPENNETWORK: 'TON',

  // Bitcoin
  BTC: 'BTC',
  BITCOIN: 'BTC',
  BTCBITCOIN: 'BTC',

  // Litecoin
  LTC: 'LTC',
  LITECOIN: 'LTC',

  // Other major L1/L2 networks
  XRP: 'XRP',
  RIPPLE: 'XRP',
  DOGE: 'DOGE',
  DOGECOIN: 'DOGE',
  ADA: 'ADA',
  CARDANO: 'ADA',
  DOT: 'DOT',
  POLKADOT: 'DOT',
  NEAR: 'NEAR',
  NEARPROTOCOL: 'NEAR',
  APT: 'APT',
  APTOS: 'APT',
  SUI: 'SUI',
  ATOM: 'COSMOS',
  COSMOS: 'COSMOS',
  ALGO: 'ALGORAND',
  ALGORAND: 'ALGORAND',
  XLM: 'STELLAR',
  STELLAR: 'STELLAR',
  FTM: 'FANTOM',
  FANTOM: 'FANTOM',
  ZK: 'ZKSYNC',
  ZKSYNC: 'ZKSYNC',
  ZKSYNCERA: 'ZKSYNC',
  LINEA: 'LINEA',
  SCROLL: 'SCROLL',
  MNT: 'MANTLE',
  MANTLE: 'MANTLE',
  STRK: 'STARKNET',
  STARKNET: 'STARKNET',
};

/**
 * Pure domain service that normalizes exchange-specific network labels into canonical codes.
 */
export class NetworkNormalizerService {
  normalize(rawNetwork: string): string {
    const trimmed = rawNetwork.trim().toUpperCase();
    if (!trimmed) {
      return 'UNKNOWN';
    }

    const direct = NETWORK_ALIAS_MAP[trimmed];
    if (direct !== undefined) {
      return direct;
    }

    const compact = trimmed.replace(/[\s_-]+/g, '');
    const compactMatch = NETWORK_ALIAS_MAP[compact];
    if (compactMatch !== undefined) {
      return compactMatch;
    }

    return trimmed;
  }
}
