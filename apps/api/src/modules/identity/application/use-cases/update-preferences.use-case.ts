import type { UserPreferenceEntity } from '../../domain/entities/user-preference.entity.js';
import { UserNotFoundError } from '../../domain/errors/identity.errors.js';
import type {
  UpdatePreferencesInput,
  UserRepositoryPort,
} from '../../domain/ports/user-repository.port.js';

export class UpdatePreferencesUseCase {
  constructor(private readonly userRepo: UserRepositoryPort) {}

  async getForUser(userId: string): Promise<UserPreferenceEntity> {
    const existing = await this.userRepo.findPreferencesByUserId(userId);
    if (existing) {
      return existing;
    }

    const user = await this.userRepo.findById(userId);
    if (!user) {
      throw new UserNotFoundError(userId);
    }

    return this.userRepo.upsertPreferences(userId, {});
  }

  async execute(userId: string, input: UpdatePreferencesInput): Promise<UserPreferenceEntity> {
    const user = await this.userRepo.findById(userId);
    if (!user) {
      throw new UserNotFoundError(userId);
    }

    return this.userRepo.upsertPreferences(userId, input);
  }
}
