import { type OpportunityEvent } from '@arb/contracts';

export interface SnapshotRepositoryPort {
  saveSnapshots(opportunities: OpportunityEvent[]): Promise<void>;
}
