import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../../common/redis.service';

const MAX_FAILURES = 3;
const OPEN_TTL = 300; // 5 minutes in seconds

interface CircuitState {
  state: 'closed' | 'open' | 'half-open';
  failures: number;
  opened_at: number;
}

@Injectable()
export class CircuitBreakerService {
  private readonly logger = new Logger(CircuitBreakerService.name);

  constructor(private redis: RedisService) {}

  private key(providerId: string) {
    return `parser:circuit:${providerId}`;
  }

  private async getState(providerId: string): Promise<CircuitState> {
    const raw = await this.redis.get(this.key(providerId));
    if (!raw) return { state: 'closed', failures: 0, opened_at: 0 };
    try {
      return JSON.parse(raw) as CircuitState;
    } catch {
      return { state: 'closed', failures: 0, opened_at: 0 };
    }
  }

  private async setState(providerId: string, state: CircuitState, ttl?: number) {
    const json = JSON.stringify(state);
    if (ttl) {
      await this.redis.set(this.key(providerId), json, 'EX', ttl);
    } else {
      await this.redis.set(this.key(providerId), json);
    }
  }

  async isOpen(providerId: string): Promise<boolean> {
    const state = await this.getState(providerId);
    return state.state === 'open';
  }

  async getCircuitState(providerId: string): Promise<CircuitState> {
    return this.getState(providerId);
  }

  async recordSuccess(providerId: string): Promise<void> {
    const state = await this.getState(providerId);
    if (state.state === 'half-open') {
      this.logger.log(`Circuit ${providerId}: half-open → closed`);
      await this.setState(providerId, { state: 'closed', failures: 0, opened_at: 0 });
    } else if (state.state === 'closed' && state.failures > 0) {
      await this.setState(providerId, { state: 'closed', failures: 0, opened_at: 0 });
    }
  }

  async recordFailure(providerId: string): Promise<boolean> {
    const state = await this.getState(providerId);
    const newFailures = state.failures + 1;

    if (state.state === 'half-open' || newFailures >= MAX_FAILURES) {
      this.logger.warn(`Circuit ${providerId}: opening after ${newFailures} failures`);
      await this.setState(
        providerId,
        { state: 'open', failures: newFailures, opened_at: Date.now() },
        OPEN_TTL,
      );
      // After TTL Redis deletes the key → getState returns 'closed'
      // First request after TTL will set state to 'half-open' via isOpen check
      return true; // circuit opened
    }

    await this.setState(providerId, { ...state, state: 'closed', failures: newFailures });
    return false;
  }

  /** Called when a job begins and circuit key has expired (was open, now TTL passed) */
  async tryHalfOpen(providerId: string): Promise<void> {
    const existing = await this.redis.get(this.key(providerId));
    if (!existing) {
      // Key expired → transition to half-open for one probe
      await this.setState(
        providerId,
        { state: 'half-open', failures: 0, opened_at: Date.now() },
        30, // 30s window for the probe
      );
    }
  }
}
