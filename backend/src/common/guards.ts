import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC, PERMS_KEY } from './decorators';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Runs on every request. Verifies the access token, then loads the user's
 * permissions FROM THE DATABASE (not from the token), so removing a role
 * takes effect immediately. The organization comes from the signed token only,
 * never from the request body/URL: that is what isolates companies.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private jwt: JwtService, private reflector: Reflector, private prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Missing access token');
    let payload: { sub: string; org: string };
    try { payload = await this.jwt.verifyAsync(header.slice(7)); }
    catch { throw new UnauthorizedException('Invalid or expired access token'); }

    const member = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: payload.org, userId: payload.sub } },
      include: { user: true },
    });
    if (!member || member.user.deletedAt) throw new UnauthorizedException('Account no longer active');

    // DEMO_MODE=true: the shared demo account cannot change credentials, roles, invites or org settings.
    // Sales, stock and other business actions are unaffected.
    if (process.env.DEMO_MODE === 'true' && member.user.email === (process.env.DEMO_EMAIL ?? 'demo@nexus-erp-demo.dev').toLowerCase()
      && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
      && /^\/(roles|users|invites|organization|auth\/sessions)(\/|$|\?)/.test(req.originalUrl ?? req.url)) {
      throw new ForbiddenException('Disabled on the demo account');
    }

    const rows = await this.prisma.userRole.findMany({
      where: { userId: payload.sub, organizationId: payload.org },
      select: { role: { select: { rolePermissions: { select: { permission: { select: { code: true } } } } } } },
    });
    const permissions = new Set<string>();
    rows.forEach((r) => r.role.rolePermissions.forEach((rp) => permissions.add(rp.permission.code)));
    req.user = { userId: payload.sub, organizationId: payload.org, permissions };
    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    const needed = this.reflector.getAllAndOverride<string[]>(PERMS_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!needed?.length) return true;
    const user = ctx.switchToHttp().getRequest().user;
    if (!user) return true; // public route
    const missing = needed.filter((p) => !user.permissions.has(p));
    if (missing.length) throw new ForbiddenException(`Missing permission: ${missing.join(', ')}`);
    return true;
  }
}
