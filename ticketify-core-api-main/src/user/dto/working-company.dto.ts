import { IsEnum } from 'class-validator';
import { UserSource } from '@prisma/client';

export class WorkingCompanyDto {
  @IsEnum(UserSource)
  source: UserSource;
}
