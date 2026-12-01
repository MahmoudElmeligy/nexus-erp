import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

@Module({
  imports: [JwtModule.registerAsync({ global: true, useFactory: () => ({
    secret: process.env.JWT_ACCESS_SECRET,
    signOptions: { expiresIn: Number(process.env.ACCESS_TTL_SECONDS ?? 900), algorithm: 'HS256' },
    verifyOptions: { algorithms: ['HS256'] } }) })],
  controllers: [AuthController],
  providers: [AuthService],
})
export class AuthModule {}
