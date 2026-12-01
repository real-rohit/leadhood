import { Injectable, NestMiddleware, Logger } from '@nestjs/common';

import { IncomingMessage, ServerResponse } from 'http';
import { httpRequestPath } from '../latency/latency-route.util.js';
import { LatencySampler } from '../latency/latency-sampler.service.js';
import { redactUrlSecrets } from './redact-url.util.js';

type ReqWithPath = IncomingMessage & {
  originalUrl?: string;
  baseUrl?: string;
  routerPath?: string;
  routeOptions?: { url?: string };
  raw?: { url?: string; originalUrl?: string };
};

@Injectable()
export class RequestLoggerMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  constructor(private readonly sampler: LatencySampler) {}

  use(req: IncomingMessage, res: ServerResponse, next: () => void) {
    const method = req.method || 'GET';
    const targetUrl = httpRequestPath(req as ReqWithPath);
    const startTime = Date.now();

    const logRequest = () => {
      const duration = Date.now() - startTime;
      const statusCode = res.statusCode;
      const contentLength = res.getHeader('content-length') || '';

      if (!this.sampler.isHttpHooked()) {
        this.sampler.recordHttp(method, targetUrl, statusCode, duration);
      }

      const logMessage = `${method} ${redactUrlSecrets(targetUrl)} ${statusCode} ${contentLength ? `${String(contentLength)}b ` : ''}- ${duration}ms`;

      if (statusCode >= 500) {
        this.logger.error(logMessage);
      } else if (statusCode >= 400) {
        this.logger.warn(logMessage);
      } else {
        this.logger.log(logMessage);
      }
    };

    res.on('finish', logRequest);

    next();
  }
}
