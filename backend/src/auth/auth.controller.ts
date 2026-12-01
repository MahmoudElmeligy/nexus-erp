import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { CurrentUser, AuthUser, Public } from '../common/decorators';
import { SwitchDto, EmailDto, LoginDto, RefreshDto, RegisterDto, ResetPasswordDto, TokenDto } from './dto/auth.dto';

const COOKIE = 'refresh_token';
const T = (limit: number) => ({ default: { limit: process.env.NODE_ENV === 'test' ? 100000 : limit, ttl: 60_000 } });
const meta = (req: Request) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });
// COOKIE_SAMESITE/COOKIE_SECURE exist because a split deployment (frontend on one
// domain, API on another) is cross-site: SameSite=Strict then blocks the refresh
// cookie. Defaults stay Strict/secure-in-production for same-site setups.
// SameSite=None requires Secure, so 'none' forces secure on.
const cookieOpts = () => {
  const sameSite = (process.env.COOKIE_SAMESITE ?? 'strict') as 'strict' | 'lax' | 'none';
  return { httpOnly: true, sameSite, secure: sameSite === 'none' ? true : process.env.NODE_ENV === 'production',
    path: '/auth', maxAge: Number(process.env.REFRESH_TTL_DAYS ?? 30) * 86400_000 };
};

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  // The refresh token goes in an httpOnly cookie (JS cannot read it, so XSS cannot steal it)
  // and also in the body for non-browser clients.
  private withCookie(res: Response, r: { refreshToken: string }) { res.cookie(COOKIE, r.refreshToken, cookieOpts()); return r; }

  @Public() @Throttle(T(10)) @Post('register')
  async register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.withCookie(res, await this.auth.register(dto, meta(req)));
  }

  @Public() @Throttle(T(10)) @HttpCode(200) @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.withCookie(res, await this.auth.login(dto.email, dto.password, meta(req)));
  }

  @Public() @HttpCode(200) @Post('refresh')
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = dto.refreshToken ?? req.cookies?.[COOKIE];
    return this.withCookie(res, await this.auth.refresh(token, meta(req)));
  }

  @Public() @HttpCode(204) @Post('logout')
  async logout(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(dto.refreshToken ?? req.cookies?.[COOKIE]);
    res.clearCookie(COOKIE, { path: '/auth' });
  }

  @Public() @HttpCode(204) @Post('verify-email')
  verifyEmail(@Body() dto: TokenDto) { return this.auth.verifyEmail(dto.token); }

  @Public() @Throttle(T(5)) @HttpCode(204) @Post('forgot-password')
  forgot(@Body() dto: EmailDto) { return this.auth.requestPasswordReset(dto.email); }

  @Public() @HttpCode(204) @Post('reset-password')
  reset(@Body() dto: ResetPasswordDto) { return this.auth.resetPassword(dto.token, dto.newPassword); }

  @ApiBearerAuth() @Get('organizations')
  orgs(@CurrentUser() u: AuthUser) { return this.auth.listOrganizations(u.userId); }

  @ApiBearerAuth() @HttpCode(200) @Post('switch-organization')
  async switchOrg(@CurrentUser() u: AuthUser, @Body() dto: SwitchDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.withCookie(res, await this.auth.switchOrg(u.userId, dto.organizationId, dto.refreshToken ?? req.cookies?.[COOKIE], meta(req)));
  }

  @ApiBearerAuth() @Get('sessions')
  sessions(@CurrentUser() u: AuthUser) { return this.auth.listSessions(u.userId, u.organizationId); }

  @ApiBearerAuth() @HttpCode(204) @Delete('sessions/:id')
  revoke(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.auth.revokeSession(u.userId, id); }
}
