export type NormalizedPairValue = `${string}-${string}`;

export interface NormalizedPair {
  base: string;
  quote: string;
  value: NormalizedPairValue;
}

const PAIR_REGEX = /^([A-Z0-9]+)-([A-Z0-9]+)$/;

export function parseNormalizedPair(raw: string): NormalizedPair {
  const match = PAIR_REGEX.exec(raw);
  if (!match || !match[1] || !match[2]) {
    throw new Error(`Invalid normalized pair: "${raw}". Expected BASE-QUOTE in uppercase.`);
  }
  return {
    base: match[1],
    quote: match[2],
    value: `${match[1]}-${match[2]}`,
  };
}

export function formatNormalizedPair(base: string, quote: string): NormalizedPairValue {
  const normalized = `${base.trim().toUpperCase()}-${quote.trim().toUpperCase()}`;
  return parseNormalizedPair(normalized).value;
}
