import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Patch,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import { UpdatePreferencesUseCase } from '../../application/use-cases/update-preferences.use-case.js';
import type { UserPreferenceEntity } from '../../domain/entities/user-preference.entity.js';
import { UserNotFoundError } from '../../domain/errors/identity.errors.js';
import { ZodValidationPipe } from '../../../../common/pipes/zod-validation.pipe.js';
import { UpdatePreferencesDto, UpdatePreferencesSchema } from './dto/preferences.dto.js';
import { type AuthenticatedUser, CurrentUser, JwtAuthGuard } from './jwt-auth.guard.js';

@Controller('v1/users/me/preferences')
@UseGuards(JwtAuthGuard)
export class PreferencesController {
  constructor(
    @Inject(UpdatePreferencesUseCase)
    private readonly updatePreferences: UpdatePreferencesUseCase,
  ) {}

  @Get()
  async getPreferences(@CurrentUser() user: AuthenticatedUser): Promise<UserPreferenceEntity> {
    try {
      return await this.updatePreferences.getForUser(user.id);
    } catch (error) {
      if (error instanceof UserNotFoundError) {
        throw new NotFoundException(error.message);
      }
      throw error;
    }
  }

  @Patch()
  @UsePipes(new ZodValidationPipe(UpdatePreferencesSchema))
  async patchPreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdatePreferencesDto,
  ): Promise<UserPreferenceEntity> {
    try {
      return await this.updatePreferences.execute(user.id, dto);
    } catch (error) {
      if (error instanceof UserNotFoundError) {
        throw new NotFoundException(error.message);
      }
      throw error;
    }
  }
}
