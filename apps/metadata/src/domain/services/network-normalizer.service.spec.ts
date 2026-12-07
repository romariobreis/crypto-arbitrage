import { describe, expect, it } from 'vitest';
import { NetworkNormalizerService } from './network-normalizer.service.js';

describe('NetworkNormalizerService', () => {
  const normalizer = new NetworkNormalizerService();

  it.each([
    ['ETH', 'ERC20'],
    ['ERC20', 'ERC20'],
    ['ERC-20', 'ERC20'],
    ['Ethereum', 'ERC20'],
    ['TRX', 'TRC20'],
    ['TRC20', 'TRC20'],
    ['TRC-20', 'TRC20'],
    ['TRON', 'TRC20'],
    ['BSC', 'BEP20'],
    ['BEP20', 'BEP20'],
    ['BEP-20', 'BEP20'],
    ['BNB', 'BEP20'],
    ['BEP20(BSC)', 'BEP20'],
    ['SOL', 'SOL'],
    ['SOLANA', 'SOL'],
    ['ARB1', 'ARBITRUM'],
    ['ARBITRUM', 'ARBITRUM'],
    ['Arbitrum One', 'ARBITRUM'],
    ['ARBITRUM_ONE', 'ARBITRUM'],
    ['OP', 'OPTIMISM'],
    ['OPTIMISM', 'OPTIMISM'],
    ['MATIC', 'POLYGON'],
    ['POL', 'POLYGON'],
    ['POLYGON', 'POLYGON'],
    ['BASE', 'BASE'],
    ['AVAXC', 'AVAXC'],
    ['AVAX-C', 'AVAXC'],
    ['C-CHAIN', 'AVAXC'],
    ['TON', 'TON'],
    ['TONCOIN', 'TON'],
    ['BTC', 'BTC'],
    ['BITCOIN', 'BTC'],
    ['LTC', 'LTC'],
    ['LITECOIN', 'LTC'],
  ])('normalizes %s -> %s', (raw, expected) => {
    expect(normalizer.normalize(raw)).toBe(expected);
  });

  it('trims whitespace and handles unknown networks cleanly', () => {
    expect(normalizer.normalize('  sui  ')).toBe('SUI');
    expect(normalizer.normalize('CUSTOM_NET')).toBe('CUSTOM_NET');
    expect(normalizer.normalize('   ')).toBe('UNKNOWN');
  });
});
