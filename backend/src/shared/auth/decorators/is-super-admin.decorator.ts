import { SetMetadata } from '@nestjs/common';

export const IS_SUPER_ADMIN_KEY = 'is_super_admin';
export const IsSuperAdmin = () => SetMetadata(IS_SUPER_ADMIN_KEY, true);
