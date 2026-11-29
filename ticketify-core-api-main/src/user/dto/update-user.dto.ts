import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PermissionOverrideDto } from 'src/auth/access/permission.dto';

/** Admin edit of another user. Overrides replace the user's existing ones. */
export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(160)
  email?: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== '')
  @IsString()
  @Matches(/^\+?[0-9 ]{6,20}$/, { message: 'Invalid phone number' })
  phone?: string;

  /** Real CRM user id. Ignored when blank. */
  @IsOptional()
  @ValidateIf((_, value) => value !== '')
  @IsString()
  @Matches(/^[A-Za-z0-9-]{8,64}$/, { message: 'Invalid CRM user id' })
  crm_user_id?: string;

  /** Numeric FMS user id. Blank removes it. */
  @IsOptional()
  @ValidateIf((_, value) => value !== '')
  @IsString()
  @Matches(/^[0-9]{1,12}$/, { message: 'Invalid Ooredoo user id' })
  ooredoo_user_id?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  role_id?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PermissionOverrideDto)
  permissions?: PermissionOverrideDto[];
}
