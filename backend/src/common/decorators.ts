import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';
/** Mark a route as not needing login. Everything else is protected by default. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const PERMS_KEY = 'perms';
/** Require ALL listed permissions in the user's current organization. */
export const RequirePermissions = (...perms: string[]) => SetMetadata(PERMS_KEY, perms);

export interface AuthUser { userId: string; organizationId: string; permissions: Set<string>; }

export const CurrentUser = createParamDecorator((_d, ctx: ExecutionContext): AuthUser =>
  ctx.switchToHttp().getRequest().user);
