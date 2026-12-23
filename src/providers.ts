import { Body, Controller, Patch, UseGuards } from '@nestjs/common';
import { IsBoolean } from 'class-validator';
import { AuthGuard, AuthUser, CurrentUser, Roles } from './auth';
import { Database } from './database';

export class AvailabilityDto {
  @IsBoolean() available!: boolean;
}

@Controller('providers')
@UseGuards(AuthGuard)
@Roles('PROVIDER')
export class ProvidersController {
  constructor(private readonly db: Database) {}

  @Patch('me/availability')
  async setAvailability(@CurrentUser() user: AuthUser, @Body() dto: AvailabilityDto) {
    await this.db.query('UPDATE users SET is_available = $1 WHERE id = $2', [dto.available, user.id]);
    return { available: dto.available };
  }
}
