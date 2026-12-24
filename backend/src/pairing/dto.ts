import { IsBoolean, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';

export const SESSION_HOURS = [1, 24, 168];

export class CreateSessionDto {
  @IsOptional()
  @IsBoolean()
  encrypted?: boolean;

  /** How long the session lasts: 1 hour, 24 hours or 7 days. */
  @IsOptional()
  @IsIn(SESSION_HOURS, { message: 'A session can last 1 hour, 24 hours or 7 days.' })
  hours?: number;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  deviceLabel?: string;
}

export class JoinSessionDto {
  @IsString()
  @Length(6, 6, { message: 'Pairing code must be exactly 6 digits.' })
  code: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  deviceLabel?: string;
}
