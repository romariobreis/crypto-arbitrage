import { type OpportunityEvent } from '@arb/contracts';

export interface OpportunityPublisherPort {
  publishPairOpportunities(pair: string, opportunities: OpportunityEvent[]): Promise<void>;
}
