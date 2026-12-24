import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';
import { User, UserDocument } from './schemas/user.schema';
import { RegisterDto, LoginDto } from './dto';
import { RedisService } from '../redis/redis.service';
import { MailService } from '../mail/mail.service';
import { PairingService } from '../pairing/pairing.service';
import { generateToken, hashToken } from '../common/utils/code-generator';

const RESET_MINUTES = 30;
const resetKey = (token: string) => `cc:reset:${hashToken(token)}`;

@Injectable()
export class AuthService {
  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    private readonly jwtService: JwtService,
    private readonly redis: RedisService,
    private readonly mail: MailService,
    private readonly pairing: PairingService,
  ) {}

  private async signToken(user: UserDocument) {
    const payload = { sub: user._id.toString(), email: user.email };
    return this.jwtService.signAsync(payload);
  }

  async register(dto: RegisterDto) {
    const existing = await this.userModel.findOne({ email: dto.email.trim().toLowerCase() });
    if (existing) {
      throw new ConflictException('An account with that email already exists.');
    }
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = await this.userModel.create({
      email: dto.email,
      passwordHash,
      displayName: dto.displayName,
    });
    const accessToken = await this.signToken(user);
    return {
      accessToken,
      user: { id: user._id, email: user.email, displayName: user.displayName },
    };
  }

  async login(dto: LoginDto) {
    const user = await this.userModel.findOne({ email: dto.email.trim().toLowerCase() });
    if (!user) throw new UnauthorizedException('Invalid email or password.');
    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) throw new UnauthorizedException('Invalid email or password.');
    const accessToken = await this.signToken(user);
    return {
      accessToken,
      user: { id: user._id, email: user.email, displayName: user.displayName },
    };
  }

  async findById(id: string) {
    const user = await this.userModel.findById(id);
    if (!user) throw new UnauthorizedException('Log in again.');
    return { id: user._id, email: user.email, displayName: user.displayName };
  }

  /** Whether a login issued at this time (in seconds) still counts. */
  async isCurrent(id: string, issuedAt: number): Promise<boolean> {
    const user = await this.userModel.findById(id).select('passwordChangedAt').catch(() => null);
    if (!user) return false;
    return !user.passwordChangedAt || issuedAt >= Math.floor(user.passwordChangedAt.getTime() / 1000);
  }

  get canReset() {
    return this.mail.enabled;
  }

  /** Says the same whether or not the account exists. */
  async forgotPassword(email: string) {
    if (!this.mail.enabled) throw new BadRequestException('Password reset is not available yet.');
    const user = await this.userModel.findOne({ email: email.trim().toLowerCase() });
    if (user) {
      const token = generateToken();
      await this.redis.set(resetKey(token), user._id.toString(), RESET_MINUTES * 60);
      const site = (process.env.CORS_ORIGIN || 'http://localhost:3000').split(',')[0];
      // Not awaited: the time it takes would give away that the account exists.
      void this.mail.send(
        user.email,
        'Reset your Clipboard Cloud password',
        `Open this link to choose a new password:\n\n${site}/reset#${token}\n\nIt works once, for ${RESET_MINUTES} minutes. If you didn't ask for this, ignore this email.`,
      );
    }
    return { ok: true };
  }

  async resetPassword(token: string, password: string) {
    const userId = await this.redis.get(resetKey(token));
    if (!userId || !(await this.redis.del(resetKey(token)))) {
      throw new BadRequestException('This link has expired or was already used. Ask for a new one.');
    }
    const passwordHash = await bcrypt.hash(password, 12);
    await this.userModel.updateOne({ _id: userId }, { passwordHash, passwordChangedAt: new Date() });
    await this.pairing.closePersonal(userId);
    return { ok: true };
  }
}
