import {
  Injectable,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { FastifyRequest } from 'fastify';

export interface AuthenticatedRequest extends FastifyRequest {
  user?: {
    id: string;
    email: string;
    isSuperAdmin: boolean;
    organizationId?: string;
    role?: string;
    /** Set when this request's Super Admin rights come from the PIN / OTP gate, not the account. */
    superAdminElevation?: {
      id: string;
      expiresAt: string;
      organizationId: string | null;
      method: string;
    };
  };
}

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  canActivate(context: ExecutionContext) {
    return super.canActivate(context);
  }

  handleRequest(err: any, user: any, info: any) {
    if (err || !user) {
      throw (
        err ||
        new UnauthorizedException(
          'Access token is missing, invalid, or expired',
        )
      );
    }
    return user;
  }
}
