import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { PairingService } from './pairing.service';

/** For HTTP routes used from inside a session. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly pairing: PairingService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const { session, member } = await this.pairing.authorize(
      req.headers['x-session-id'],
      req.headers['x-member-token'],
    );
    req.session = session;
    req.member = member;
    return true;
  }
}
