import WebSocket from 'ws';
import { type NormalizedTickEvent } from '@arb/contracts';
import { BaseWsConnector, DEFAULT_SUBSCRIBED_PAIRS } from './base-ws.connector.js';

interface MexcBookTickerData {
  b?: unknown;
  B?: unknown;
  a?: unknown;
  A?: unknown;
}

interface MexcWsMessage {
  c?: unknown;
  s?: unknown;
  t?: unknown;
  d?: unknown;
}

interface DecodedBookTicker {
  bidPrice?: string;
  bidQuantity?: string;
  askPrice?: string;
  askQuantity?: string;
}

interface DecodedMexcWrapper {
  channel?: string;
  symbol?: string;
  createTime?: number;
  sendTime?: number;
  bookTicker?: DecodedBookTicker;
}

function toBuffer(data: WebSocket.RawData): Buffer {
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  return Buffer.from(data);
}

function readVarint(buf: Buffer, offset: number): { value: bigint; nextOffset: number } | null {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < buf.length && shift < 70n) {
    const byte = buf[pos]!;
    pos += 1;
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: pos };
    }
    shift += 7n;
  }
  return null;
}

function skipField(buf: Buffer, offset: number, wireType: number): number | null {
  if (wireType === 0) {
    const v = readVarint(buf, offset);
    return v ? v.nextOffset : null;
  }
  if (wireType === 1) {
    return offset + 8 <= buf.length ? offset + 8 : null;
  }
  if (wireType === 2) {
    const len = readVarint(buf, offset);
    if (!len) return null;
    const next = len.nextOffset + Number(len.value);
    return next <= buf.length ? next : null;
  }
  if (wireType === 5) {
    return offset + 4 <= buf.length ? offset + 4 : null;
  }
  return null;
}

function readLengthDelimited(
  buf: Buffer,
  offset: number,
): { slice: Buffer; nextOffset: number } | null {
  const len = readVarint(buf, offset);
  if (!len) return null;
  const end = len.nextOffset + Number(len.value);
  if (end > buf.length || end < len.nextOffset) return null;
  return { slice: buf.subarray(len.nextOffset, end), nextOffset: end };
}

function decodeBookTicker(buf: Buffer): DecodedBookTicker {
  const out: DecodedBookTicker = {};
  let offset = 0;
  while (offset < buf.length) {
    const tag = readVarint(buf, offset);
    if (!tag) break;
    offset = tag.nextOffset;
    const fieldNumber = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 0x7n);

    if (wireType === 2 && fieldNumber >= 1 && fieldNumber <= 4) {
      const field = readLengthDelimited(buf, offset);
      if (!field) break;
      offset = field.nextOffset;
      const str = field.slice.toString('utf8');
      if (fieldNumber === 1) out.bidPrice = str;
      else if (fieldNumber === 2) out.bidQuantity = str;
      else if (fieldNumber === 3) out.askPrice = str;
      else if (fieldNumber === 4) out.askQuantity = str;
    } else {
      const next = skipField(buf, offset, wireType);
      if (next === null) break;
      offset = next;
    }
  }
  return out;
}

export function decodeMexcPushWrapper(buf: Buffer): DecodedMexcWrapper | null {
  if (buf.length === 0) {
    return null;
  }
  const out: DecodedMexcWrapper = {};
  let offset = 0;
  while (offset < buf.length) {
    const tag = readVarint(buf, offset);
    if (!tag) return null;
    offset = tag.nextOffset;
    const fieldNumber = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 0x7n);

    if (wireType === 2 && (fieldNumber === 1 || fieldNumber === 3)) {
      const field = readLengthDelimited(buf, offset);
      if (!field) return null;
      offset = field.nextOffset;
      const str = field.slice.toString('utf8');
      if (fieldNumber === 1) out.channel = str;
      else out.symbol = str;
    } else if (wireType === 0 && (fieldNumber === 5 || fieldNumber === 6)) {
      const v = readVarint(buf, offset);
      if (!v) return null;
      offset = v.nextOffset;
      const num = Number(v.value);
      if (fieldNumber === 5) out.createTime = num;
      else out.sendTime = num;
    } else if (wireType === 2 && (fieldNumber === 305 || fieldNumber === 315)) {
      const field = readLengthDelimited(buf, offset);
      if (!field) return null;
      offset = field.nextOffset;
      out.bookTicker = decodeBookTicker(field.slice);
    } else {
      const next = skipField(buf, offset, wireType);
      if (next === null) return null;
      offset = next;
    }
  }
  return out;
}

export class MexcWsConnector extends BaseWsConnector {
  readonly exchange = 'mexc' as const;
  private readonly pairs: readonly string[];

  constructor(pairs: readonly string[] = DEFAULT_SUBSCRIBED_PAIRS) {
    super();
    this.pairs = pairs.filter((pair) => pair.endsWith('-USDT') || pair.endsWith('-USDC'));
  }

  protected getWsUrl(): string {
    return 'wss://wbs-api.mexc.com/ws';
  }

  protected override shouldIgnoreRawFrame(data: WebSocket.RawData, isBinary: boolean): boolean {
    if (isBinary) {
      return false;
    }
    const text = typeof data === 'string' ? data : data.toString('utf8');
    const trimmed = text.trim();
    return !trimmed.startsWith('{') && !trimmed.startsWith('[');
  }

  protected override parseRawFrame(
    data: WebSocket.RawData,
    isBinary: boolean,
  ): NormalizedTickEvent[] | null {
    if (!isBinary) {
      return null;
    }
    const decoded = decodeMexcPushWrapper(toBuffer(data));
    if (decoded === null) {
      this.recordDecodeError('Undecodable MEXC binary protobuf frame');
      return [];
    }
    if (!decoded.symbol || !decoded.bookTicker) {
      return [];
    }
    const tick = this.buildTick({
      rawSymbol: decoded.symbol,
      bid: decoded.bookTicker.bidPrice,
      bidQty: decoded.bookTicker.bidQuantity,
      ask: decoded.bookTicker.askPrice,
      askQty: decoded.bookTicker.askQuantity,
      timestampMs: decoded.sendTime || decoded.createTime,
    });
    return tick ? [tick] : [];
  }

  protected getSubscribeMessages(): unknown[] {
    return [
      {
        method: 'SUBSCRIPTION',
        params: this.pairs.map(
          (pair) => `spot@public.aggre.bookTicker.v3.api.pb@100ms@${pair.replace('-', '')}`,
        ),
      },
    ];
  }

  protected override getHeartbeatPayload(): string {
    return JSON.stringify({ method: 'PING' });
  }

  parseMessage(raw: unknown): NormalizedTickEvent[] {
    if (!raw || typeof raw !== 'object') {
      return [];
    }
    const msg = raw as MexcWsMessage;
    if (typeof msg.s !== 'string' || !msg.d || typeof msg.d !== 'object') {
      return [];
    }

    const data = msg.d as MexcBookTickerData;
    const tick = this.buildTick({
      rawSymbol: msg.s,
      bid: data.b,
      ask: data.a,
      bidQty: data.B,
      askQty: data.A,
      timestampMs: msg.t,
    });

    return tick ? [tick] : [];
  }
}
