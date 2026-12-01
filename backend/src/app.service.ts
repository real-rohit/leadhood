import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  // Public liveness only: dependency readiness and authenticated app flows
  // must be checked separately; do not expose database or credential details.
  getHealth() {
    return { status: 'ok', service: 'ventaiq-api' };
  }
}
