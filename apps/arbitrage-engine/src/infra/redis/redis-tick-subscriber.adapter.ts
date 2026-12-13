import { NormalizedTickEventSchema, REDIS_CHANNELS } from '@arb/contracts';
import { type Redis } from 'ioredis';

export class RedisTickSubscriberAdapter {
  private readonly messageHandler: (channel: string, message: string) => void;

  constructor(
    private readonly subscriber: Redis,
    onPairUpdated: (pair: string) => void,
  ) {
    this.messageHandler = (channel: string, message: string) => {
      if (channel !== REDIS_CHANNELS.TICK_UPDATES) return;
      try {
        const parsed = NormalizedTickEventSchema.safeParse(JSON.parse(message));
        if (parsed.success) {
          onPairUpdated(parsed.data.pair);
        }
      } catch {
        // Ignore malformed messages
      }
    };
  }

  async start(): Promise<void> {
    this.subscriber.on('message', this.messageHandler);
    await this.subscriber.subscribe(REDIS_CHANNELS.TICK_UPDATES);
  }

  async stop(): Promise<void> {
    this.subscriber.off('message', this.messageHandler);
    if (this.subscriber.status === 'ready') {
      try {
        await this.subscriber.unsubscribe(REDIS_CHANNELS.TICK_UPDATES);
      } catch {
        // Ignore unsubscribe failures during shutdown when Redis is already closing
      }
    }
  }
}
