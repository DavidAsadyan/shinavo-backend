import { IsEnum } from 'class-validator';

enum MemberRoleDto {
  co_host = 'co_host',
  viewer = 'viewer',
}

export class ChangeRoleDto {
  @IsEnum(MemberRoleDto)
  role: 'co_host' | 'viewer';
}
