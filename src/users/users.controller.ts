import {
  Controller,
  Get,
  Body,
  Patch,
  Delete,
  UseGuards,
  Request,
  ClassSerializerInterceptor,
  UseInterceptors,
  Headers,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { DeleteAccountDto } from '../auth/dto/delete-account.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { getClientIp } from '../common/http/client-ip';

@ApiTags('users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@UseInterceptors(ClassSerializerInterceptor)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get current user profile' })
  async getProfile(@Request() req: any) {
    const user = await this.usersService.findById(req.user.id);
    return this.usersService.toPublic(user);
  }

  @Patch('me')
  @ApiOperation({
    summary: 'Update current user profile',
    description:
      'Alterações de e-mail são enviadas para confirmação em pendingEmail; o e-mail atual só muda após o clique no link.',
  })
  async updateProfile(
    @Request() req: any,
    @Body() updateUserDto: UpdateUserDto,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    const user = await this.usersService.update(req.user.id, updateUserDto, {
      requesterIp: getClientIp(req),
      acceptLanguage,
    });
    return this.usersService.toPublic(user);
  }

  @Patch('me/password')
  @ApiOperation({ summary: 'Change password' })
  async changePassword(
    @Request() req: any,
    @Body() changePasswordDto: ChangePasswordDto,
  ) {
    await this.usersService.changePassword(req.user.id, changePasswordDto);
    return { message: 'Senha alterada com sucesso' };
  }

  @Delete('me')
  @ApiOperation({ summary: 'Delete current user account' })
  async deleteAccount(
    @Request() req: any,
    @Body() deleteAccountDto: DeleteAccountDto,
  ) {
    await this.usersService.removeWithPasswordCheck(
      req.user.id,
      deleteAccountDto,
    );
    return { message: 'Conta excluída com sucesso' };
  }
}
