import { type NormalizedTickEvent } from '@arb/contracts';

export interface TickPublisherPort {
  publishTick(tick: NormalizedTickEvent): Promise<void>;
  publishBatch(ticks: NormalizedTickEvent[]): Promise<void>;
  close(): Promise<void>;
}
