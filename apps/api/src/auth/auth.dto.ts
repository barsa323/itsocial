import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, USERNAME_PATTERN } from '@itp/types';
import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'bat@example.com' })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: 'bat_dev', pattern: USERNAME_PATTERN.source })
  @Matches(USERNAME_PATTERN)
  username!: string;

  @ApiProperty({ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @Length(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH)
  password!: string;
}

/** The one thing Google cannot tell: the public name. */
export class UsernameDto {
  @ApiProperty({ example: 'bat_dev', pattern: USERNAME_PATTERN.source })
  @Matches(USERNAME_PATTERN)
  username!: string;
}

export class LoginDto {
  @ApiProperty()
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password!: string;
}

export class TwoFactorLoginDto {
  @ApiProperty()
  @IsString()
  @Length(20, 100)
  challengeToken!: string;

  @ApiProperty({ description: '6 оронтой код эсвэл нөөц код' })
  @IsString()
  @Length(6, 20)
  code!: string;
}

export class TokenDto {
  @ApiProperty()
  @IsString()
  @Length(20, 100)
  token!: string;
}

export class EmailDto {
  @ApiProperty()
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class ResetPasswordDto {
  @ApiProperty()
  @IsString()
  @Length(20, 100)
  token!: string;

  @ApiProperty({ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @Length(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH)
  password!: string;
}

export class RefreshDto {
  @ApiPropertyOptional({ description: 'Апп-д. Вэб cookie ашиглана' })
  @IsOptional()
  @IsString()
  @Length(20, 100)
  refreshToken?: string;
}

export class TwoFactorCodeDto {
  @ApiProperty()
  @IsString()
  @Length(6, 20)
  code!: string;
}
