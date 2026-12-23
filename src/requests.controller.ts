import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthGuard, AuthUser, CurrentUser, Roles } from './auth';
import { CreateRequestDto } from './requests.dto';
import { RequestsService } from './requests.service';

@Controller('requests')
@UseGuards(AuthGuard)
export class RequestsController {
  constructor(private readonly requests: RequestsService) {}

  @Post()
  @Roles('CUSTOMER')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateRequestDto) {
    return this.requests.create(user.id, dto);
  }

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.requests.list(user);
  }

  @Post(':id/accept')
  @HttpCode(200)
  @Roles('PROVIDER')
  accept(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.requests.accept(id, user.id);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @Roles('PROVIDER')
  complete(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.requests.complete(id, user.id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('CUSTOMER')
  cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.requests.cancel(id, user.id);
  }
}
