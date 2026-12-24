import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

const SHORT = { message: 'Password must be at least 8 characters.' };

export class RegisterDto {
  @IsEmail({}, { message: 'Enter a valid email address.' })
  email: string;

  @IsString()
  @MinLength(8, SHORT)
  @MaxLength(72, { message: 'Password can be at most 72 characters.' }) // bcrypt ignores the rest
  password: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  displayName?: string;
}

export class LoginDto {
  @IsEmail({}, { message: 'Enter a valid email address.' })
  email: string;

  @IsString()
  password: string;
}

export class ForgotPasswordDto {
  @IsEmail({}, { message: 'Enter a valid email address.' })
  email: string;
}

export class ResetPasswordDto {
  @IsString()
  @MaxLength(100)
  token: string;

  @IsString()
  @MinLength(8, SHORT)
  @MaxLength(72, { message: 'Password can be at most 72 characters.' })
  password: string;
}
