import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';

@ApiTags('users') @ApiBearerAuth() @Controller()
export class UsersController {
  constructor(private prisma: PrismaService) {}

  @Get('me')
  async me(@CurrentUser() u: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.userId } });
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: u.organizationId } });
    return { id: user.id, email: user.email, fullName: user.fullName, emailVerified: !!user.emailVerifiedAt,
      organization: { id: org.id, name: org.name }, permissions: [...u.permissions].sort() };
  }

  @Get('users') @RequirePermissions('users:read')
  list(@CurrentUser() u: AuthUser) {
    // Always filtered by the organization from the token.
    return this.prisma.organizationMember.findMany({
      where: { organizationId: u.organizationId },
      select: { user: { select: { id: true, email: true, fullName: true } } } }).then((r) => r.map((m) => m.user));
  }
}
