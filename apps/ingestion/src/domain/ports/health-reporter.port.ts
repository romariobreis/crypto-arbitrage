import { type ExchangeHealth } from '@arb/contracts';

export interface HealthReporterPort {
  reportHealth(health: ExchangeHealth): Promise<void>;
}
