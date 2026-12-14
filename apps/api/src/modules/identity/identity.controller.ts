import { Controller, Post, Body, HttpStatus, Res, Req, UseGuards } from '@nestjs/common';
import { Response, Request } from 'express';
import { IdentityService } from './identity.service';
import { RegisterDto, LoginDto, LoginPhoneDto, PasswordResetRequestDto, PasswordResetConfirmDto } from './identity.dto';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import { CurrentUser, type UserRequest } from '../../common/permissions.decorator';

@Controller('auth')
export class IdentityController {
  constructor(private readonly identityService: IdentityService) {}

  @Post('register')
  async register(@Body() dto: RegisterDto, @Res() res: Response, @Req() req: Request) {
    const _deviceId = req.headers['x-device-id'] as string;
    const user = await this.identityService.register(dto);
    return res.status(HttpStatus.CREATED).json(user);
  }

  @Post('login')
  async login(@Body() dto: LoginDto, @Res() res: Response, @Req() req: Request) {
    const deviceId = req.headers['x-device-id'] as string;
    const tokens = await this.identityService.login(dto, deviceId);
    return res.status(HttpStatus.OK).json(tokens);
  }

  @Post('login/phone')
  async loginWithPhone(@Body() dto: LoginPhoneDto, @Res() res: Response, @Req() req: Request) {
    const deviceId = req.headers['x-device-id'] as string;
    const tokens = await this.identityService.loginWithPhone(dto, deviceId);
    return res.status(HttpStatus.OK).json(tokens);
  }

  @Post('admin/login')
  async adminLogin(@Body() dto: LoginDto, @Res() res: Response) {
    const result = await this.identityService.adminLogin(dto);
    return res.status(HttpStatus.OK).json(result);
  }

  @Post('refresh')
  async refresh(@Body('refresh_token') refreshToken: string, @Res() res: Response, @Req() req: Request) {
    const deviceId = req.headers['x-device-id'] as string;
    const tokens = await this.identityService.refresh(refreshToken, deviceId);
    return res.status(HttpStatus.OK).json(tokens);
  }

  @Post('logout')
  async logout(@Body('refresh_token') refreshToken: string, @Res() res: Response) {
    await this.identityService.logout(refreshToken);
    return res.status(HttpStatus.OK).json({ message: 'Logged out' });
  }

  @Post('revoke-all')
  @UseGuards(JwtAuthGuard)
  async revokeAll(
    @CurrentUser() user: UserRequest,
    @Body('user_id') userId: string,
    @Res() res: Response,
  ) {
    // Only the user themselves can revoke their own tokens.
    // Cross-user revocation requires the admin API with an admin JWT.
    if (!userId || userId !== user.id) {
      return res.status(HttpStatus.FORBIDDEN).json({
        message: 'You can only revoke your own tokens',
      });
    }
    const result = await this.identityService.revokeAllUserTokens(userId);
    return res.status(HttpStatus.OK).json(result);
  }

  @Post('password/reset-request')
  async requestPasswordReset(@Body() dto: PasswordResetRequestDto, @Res() res: Response) {
    const result = await this.identityService.requestPasswordReset(dto);
    return res.status(HttpStatus.OK).json(result);
  }

  @Post('password/reset-confirm')
  async confirmPasswordReset(@Body() dto: PasswordResetConfirmDto, @Res() res: Response) {
    const result = await this.identityService.confirmPasswordReset(dto);
    return res.status(HttpStatus.OK).json(result);
  }
}
