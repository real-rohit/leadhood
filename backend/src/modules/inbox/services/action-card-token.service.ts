import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

export interface ActionCardTokenPayload {
  typ: 'action_card';
  leadId: string;
  agentId: string;
  orgId: string;
  conversationId: string;
}

@Injectable()
export class ActionCardTokenService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  sign(payload: Omit<ActionCardTokenPayload, 'typ'>): string {
    return this.jwtService.sign(
      { ...payload, typ: 'action_card' },
      {
        secret: this.configService.get<string>('JWT_SECRET'),
        expiresIn: '7d',
      },
    );
  }

  verify(token: string): ActionCardTokenPayload {
    try {
      const decoded = this.jwtService.verify<ActionCardTokenPayload>(token, {
        secret: this.configService.get<string>('JWT_SECRET'),
      });
      if (decoded.typ !== 'action_card' || !decoded.leadId) {
        throw new UnauthorizedException('Invalid action card token');
      }
      return decoded;
    } catch {
      throw new UnauthorizedException('Invalid or expired action card link');
    }
  }
}
