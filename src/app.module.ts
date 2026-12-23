import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController, AuthGuard } from './auth';
import { DatabaseModule } from './database';
import { ErrorFilter } from './error.filter';
import { ProvidersController } from './providers';
import { RequestsController } from './requests.controller';
import { RequestsService } from './requests.service';

@Module({
  imports: [
    DatabaseModule,
    JwtModule.registerAsync({
      useFactory: () => {
        if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is required');
        return { secret: process.env.JWT_SECRET, signOptions: { expiresIn: '1h' } };
      },
    }),
  ],
  controllers: [AuthController, ProvidersController, RequestsController],
  providers: [RequestsService, AuthGuard],
})
export class AppModule {}

export function configureApp(app: INestApplication) {
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
}
