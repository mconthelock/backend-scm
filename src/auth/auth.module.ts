import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import type { StringValue } from 'ms';
import { AuthService } from './auth.service.js';
import { AuthController } from './auth.controller.js';
import { LocalStrategy } from './strategies/local.strategy.js';
import { JwtStrategy } from './strategies/jwt.strategy.js';
import { LocalAuthGuard } from './guards/local-auth.guard.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { ApiKeyGuard } from './guards/api-key.guard.js';
import { Users } from '../entities/table/users.entity.js';
import { UsersPassword } from '../entities/table/users-password.entity.js';
import { UsersResetToken } from '../entities/table/users-reset-token.entity.js';
import { MailModule } from '../common/mail/mail.module.js';
import { AccessLogModule } from '../common/access-log/access-log.module.js';

@Module({
    imports: [
        TypeOrmModule.forFeature(
            [Users, UsersPassword, UsersResetToken],
            'dbConnection',
        ),
        PassportModule.register({ defaultStrategy: 'jwt' }),
        MailModule,
        AccessLogModule,
        JwtModule.registerAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: (configService: ConfigService) => {
                const secret = configService.get<string>('JWT_SECRET')?.trim();
                if (!secret) {
                    throw new Error(
                        'JWT_SECRET environment variable is required and must not be empty',
                    );
                }
                const expiresIn = (configService.get<string>('JWT_EXPIRES_IN') ||
                    '1d') as StringValue;
                return {
                    secret,
                    signOptions: {
                        expiresIn,
                    },
                };
            },
        }),
    ],
    controllers: [AuthController],
    providers: [
        AuthService,
        LocalStrategy,
        JwtStrategy,
        LocalAuthGuard,
        JwtAuthGuard,
        ApiKeyGuard,
    ],
    exports: [AuthService, JwtModule, PassportModule, JwtAuthGuard, ApiKeyGuard],
})
export class AuthModule {}
