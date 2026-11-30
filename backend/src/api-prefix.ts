import { RequestMethod } from '@nestjs/common';

// These exact public aliases bypass the API prefix; feature routes keep /api.
export const API_PREFIX_OPTIONS = {
  exclude: [
    ...['', 'health', 'api', 'api/health'].map(path => ({ path, method: RequestMethod.GET })),
    { path: '.well-known', method: RequestMethod.GET },
    { path: '.well-known/{*path}', method: RequestMethod.GET },
  ],
};
