import { IsEmail, IsString, MinLength, IsPhoneNumber, IsEnum, IsUUID, IsOptional } from 'class-validator';

export class PasswordResetRequestDto {
  @IsEmail()
  email!: string;
}

export class PasswordResetConfirmDto {
  @IsString()
  @MinLength(1)
  token!: string;

  @IsString()
  @MinLength(6)
  password!: string;
}

export enum IdentityProvider {
  EMAIL = 'email',
  GOOGLE = 'google',
  APPLE = 'apple',
  FACEBOOK = 'facebook',
  PHONE = 'phone',
  AETHER = 'aether',
}

export class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(6)
  password!: string;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsString()
  @IsOptional()
  @IsPhoneNumber()
  phone?: string;

  @IsString()
  @IsOptional()
  profileId?: string;
}

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;
}

export class LoginPhoneDto {
  @IsString()
  @IsOptional()
  @IsPhoneNumber()
  phone?: string;

  @IsString()
  password!: string;
}

export class IdentityLinkDto {
  @IsUUID()
  profileId!: string;

  @IsEmail()
  email!: string;

  @IsString()
  @IsEnum(IdentityProvider)
  provider!: IdentityProvider;

  @IsString()
  @IsOptional()
  providerAccountId?: string;
}

export class IdentityUpdateDto {
  @IsEmail()
  @IsOptional()
  email?: string;

  @IsString()
  @MinLength(6)
  @IsOptional()
  password?: string;

  @IsString()
  @IsOptional()
  name?: string;
}
