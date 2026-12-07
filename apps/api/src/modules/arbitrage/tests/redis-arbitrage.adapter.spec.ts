import { EventEmitter } from 'node:events';
import { REDIS_CHANNELS } from '@arb/contracts';
import { describe, expect, it, vi } from 'vitest';
import { type RedisService } from '../../../common/redis/redis.service.js';
import { RedisArbitrageAdapter } from '../infra/redis/redis-arbitrage.adapter.js';

class MockSubClient extends EventEmitter {
  status = 'ready';
  connect = vi.fn().mockResolvedValue(undefined);
  subscribe = vi.fn().mockResolvedValue(1);
  unsubscribe = vi.fn().mockResolvedValue(1);
  quit = vi.fn().mockResolvedValue('OK');
  disconnect = vi.fn();
}

describe('RedisArbitrageAdapter (Pub/Sub hub)', () => {
  it('disconnects leaked subscriber on connect failure and allows clean retry', async () => {
    const firstSub = new MockSubClient();
    firstSub.connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const secondSub = new MockSubClient();

    const duplicate = vi.fn().mockReturnValueOnce(firstSub).mockReturnValueOnce(secondSub);
    const redisService = { client: { duplicate, status: 'ready' } } as unknown as RedisService;

    const adapter = new RedisArbitrageAdapter(redisService);
    const spyErr = vi.spyOn(console, 'error').mockImplementation(() => {});

    const unsub1 = adapter.subscribe(vi.fn());
    await new Promise((r) => setTimeout(r, 10));

    expect(firstSub.disconnect).toHaveBeenCalledTimes(1);

    const listener2 = vi.fn();
    const unsub2 = adapter.subscribe(listener2);
    await new Promise((r) => setTimeout(r, 10));

    expect(duplicate).toHaveBeenCalledTimes(2);
    expect(secondSub.subscribe).toHaveBeenCalledWith(REDIS_CHANNELS.OPPORTUNITY_UPDATES);

    unsub1();
    unsub2();
    await adapter.onModuleDestroy();
    expect(secondSub.quit).toHaveBeenCalled();
    spyErr.mockRestore();
  });

  it('isolates throwing listeners, ignores malformed payloads, and notifies onReconnect', async () => {
    const sub = new MockSubClient();
    const redisService = {
      client: { duplicate: vi.fn(() => sub), status: 'ready' },
    } as unknown as RedisService;

    const adapter = new RedisArbitrageAdapter(redisService);
    const throwingListener = vi.fn(() => {
      throw new Error('dead socket');
    });
    const healthyListener = vi.fn();
    const onReconnect = vi.fn();

    adapter.subscribe(throwingListener, onReconnect);
    adapter.subscribe(healthyListener);
    await new Promise((r) => setTimeout(r, 10));

    // Malformed JSON and invalid schema are ignored safely
    sub.emit('message', REDIS_CHANNELS.OPPORTUNITY_UPDATES, '{not-json');
    sub.emit('message', REDIS_CHANNELS.OPPORTUNITY_UPDATES, JSON.stringify({ invalid: true }));
    expect(healthyListener).not.toHaveBeenCalled();

    const validPayload = JSON.stringify({
      pair: 'ENS-USDT',
      opportunities: [],
      removedIds: ['ENS-USDT:okx:gateio'],
      updatedAtMs: Date.now(),
    });
    sub.emit('message', REDIS_CHANNELS.OPPORTUNITY_UPDATES, validPayload);

    expect(throwingListener).toHaveBeenCalledTimes(1);
    expect(healthyListener).toHaveBeenCalledTimes(1);

    // First ready initializes hasConnectedOnce; second ready triggers onReconnect
    sub.emit('ready');
    expect(onReconnect).not.toHaveBeenCalled();
    sub.emit('ready');
    expect(onReconnect).toHaveBeenCalledTimes(1);

    await adapter.onModuleDestroy();
  });
});
