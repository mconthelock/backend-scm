import {
    Body,
    Controller,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    ParseIntPipe,
    Patch,
    Post,
    UseGuards,
    VERSION_NEUTRAL,
} from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator.js';
import { InternalApiKeyGuard } from '../common/guards/internal-api-key.guard.js';
import { successResponse } from '../common/helpers/response.helper.js';
import {
    UseForceTransaction,
    UseTransaction,
} from '../common/helpers/transaction.decorator.js';
import {
    CreateInternalUserDto,
    SearchInternalUsersDto,
    UpdateInternalUserDto,
} from './dto/internal-users.dto.js';
import { UsersService } from './users.service.js';

@Public()
@UseGuards(InternalApiKeyGuard)
@Controller({
    path: 'internal/users',
    version: ['1', VERSION_NEUTRAL],
})
export class UsersInternalController {
    constructor(private readonly usersService: UsersService) {}

    @Post('search')
    @HttpCode(HttpStatus.OK)
    async search(@Body() dto: SearchInternalUsersDto) {
        const data = await this.usersService.search(dto);
        return successResponse(data);
    }

    @Get(':id')
    async findOne(@Param('id', ParseIntPipe) id: number) {
        const data = await this.usersService.findOne(id);
        return successResponse(data);
    }

    @Post()
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async create(@Body() dto: CreateInternalUserDto) {
        const data = await this.usersService.create(dto);
        return successResponse(data);
    }

    @Patch(':id')
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async update(
        @Param('id', ParseIntPipe) id: number,
        @Body() dto: UpdateInternalUserDto,
    ) {
        const data = await this.usersService.update(id, dto);
        return successResponse(data);
    }

    @Post(':id/deactivate')
    @HttpCode(HttpStatus.OK)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async deactivate(@Param('id', ParseIntPipe) id: number) {
        const data = await this.usersService.deactivate(id);
        return successResponse(data);
    }

    @Post(':id/reset-password')
    @HttpCode(HttpStatus.OK)
    async resetPassword(@Param('id', ParseIntPipe) id: number) {
        const data = await this.usersService.resetPassword(id);
        return successResponse(data);
    }
}
