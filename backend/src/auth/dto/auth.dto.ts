import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

const STRONG = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,72}$/;
const STRONG_MSG = 'Password must be 8-72 chars with upper, lower and a digit';

export class RegisterDto {
  @IsEmail() email: string;
  @Matches(STRONG, { message: STRONG_MSG }) password: string;
  @IsString() @Length(2, 100) fullName: string;
  @IsString() @Length(2, 100) organizationName: string;
}
export class LoginDto {
  @IsEmail() email: string;
  @IsString() @MaxLength(72) password: string;
}
export class RefreshDto { @IsOptional() @IsString() refreshToken?: string; }
export class TokenDto { @IsString() @Length(10, 200) token: string; }
export class EmailDto { @IsEmail() email: string; }
export class ResetPasswordDto {
  @IsString() @Length(10, 200) token: string;
  @Matches(STRONG, { message: STRONG_MSG }) newPassword: string;
}
export class SwitchDto { @IsString() organizationId: string; @IsOptional() @IsString() refreshToken?: string; }
