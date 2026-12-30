import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module.js';
import { MailModule } from '../common/mail/mail.module.js';
import { Users } from '../entities/table/users.entity.js';
import { UsersPassword } from '../entities/table/users-password.entity.js';
import { Vendors } from '../entities/table/vendors.entity.js';
import { UsersInternalController } from './users-internal.controller.js';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

@Module({
    imports: [
        TypeOrmModule.forFeature(
            [Users, UsersPassword, Vendors],
            'dbConnection',
        ),
        AuthModule,
        MailModule,
    ],
    controllers: [UsersInternalController],
    providers: [UsersRepository, UsersService],
    exports: [UsersService, UsersRepository],
})
export class UsersModule {}
