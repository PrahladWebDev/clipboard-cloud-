import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthService } from './auth.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly auth: AuthService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_SECRET || 'dev-secret-change-me',
    });
  }

  async validate(payload: { sub: string; email: string; iat: number }) {
    if (!payload.sub || !(await this.auth.isCurrent(payload.sub, payload.iat))) {
      throw new UnauthorizedException('Log in again.');
    }
    // Attached to req.user in controllers guarded by JwtAuthGuard.
    return { userId: payload.sub, email: payload.email };
  }
}
