import {
  type OpportunityEvent,
  OpportunityEventSchema,
  REDIS_CHANNELS,
  REDIS_KEYS,
} from '@arb/contracts';
import { type Redis } from 'ioredis';
import { type OpportunityPublisherPort } from '../../domain/ports/opportunity-publisher.port.js';

export class RedisOpportunityPublisherAdapter implements OpportunityPublisherPort {
  private readonly publishedIdsByPair = new Map<string, string[]>();

  constructor(
    private readonly redis: Redis,
    private readonly nowMs: () => number = () => Date.now(),
  ) {}

  async reconcileOnStart(): Promise<void> {
    this.publishedIdsByPair.clear();
    await this.redis.del(REDIS_KEYS.OPPORTUNITIES_HASH);
  }

  async publishPairOpportunities(pair: string, opportunities: OpportunityEvent[]): Promise<void> {
    const validated = opportunities.map((opp) => OpportunityEventSchema.parse(opp));
    const prevIds = this.publishedIdsByPair.get(pair) ?? [];
    const nextIds = validated.map((opp) => opp.id);
    const nextSet = new Set(nextIds);
    const removedIds = prevIds.filter((id) => !nextSet.has(id));

    const multi = this.redis.multi();
    if (removedIds.length > 0) {
      multi.hdel(REDIS_KEYS.OPPORTUNITIES_HASH, ...removedIds);
    }
    if (validated.length > 0) {
      const entries: Record<string, string> = {};
      for (const opp of validated) {
        entries[opp.id] = JSON.stringify(opp);
      }
      multi.hset(REDIS_KEYS.OPPORTUNITIES_HASH, entries);
    }

    const eventPayload = JSON.stringify({
      pair,
      opportunities: validated,
      removedIds,
      updatedAtMs: this.nowMs(),
    });
    multi.publish(REDIS_CHANNELS.OPPORTUNITY_UPDATES, eventPayload);

    const results = await multi.exec();
    if (!results) {
      throw new Error('Redis multi exec returned null while publishing opportunities');
    }
    for (const [err] of results) {
      if (err) {
        throw err;
      }
    }

    if (nextIds.length > 0) {
      this.publishedIdsByPair.set(pair, nextIds);
    } else {
      this.publishedIdsByPair.delete(pair);
    }
  }
}
