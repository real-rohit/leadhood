import { Injectable, LoggerService } from '@nestjs/common';

@Injectable()
export class AppLogger implements LoggerService {
  private isProduction = process.env.NODE_ENV === 'production';

  log(message: unknown, context?: string) {
    this.print('info', message, context);
  }

  error(message: unknown, stack?: string, context?: string) {
    this.print('error', message, context, stack);
  }

  warn(message: unknown, context?: string) {
    this.print('warn', message, context);
  }

  debug(message: unknown, context?: string) {
    this.print('debug', message, context);
  }

  verbose(message: unknown, context?: string) {
    this.print('verbose', message, context);
  }

  private print(
    level: string,
    message: unknown,
    context?: string,
    stack?: string,
  ) {
    let formattedMessage = '';
    let finalStack = stack;

    if (message instanceof Error) {
      formattedMessage = message.message;
      if (!finalStack) {
        finalStack = message.stack;
      }
    } else if (typeof message === 'object' && message !== null) {
      formattedMessage = JSON.stringify(message);
    } else {
      formattedMessage = String(message);
    }

    if (this.isProduction) {
      console.log(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level,
          context: context || 'Application',
          message: formattedMessage,
          ...(finalStack && { stack: finalStack }),
        }),
      );
    } else {
      const color = this.getColor(level);
      const reset = '\x1b[0m';
      const timestamp = new Date().toLocaleTimeString();

      console.log(
        `[Nest] ${timestamp} ${color}${level.toUpperCase().padStart(7)}${reset} [${context || 'Application'}] ${formattedMessage}`,
      );

      if (finalStack) {
        console.error(finalStack);
      }
    }
  }

  private getColor(level: string): string {
    switch (level) {
      case 'info':
        return '\x1b[32m'; // green
      case 'warn':
        return '\x1b[33m'; // yellow
      case 'error':
        return '\x1b[31m'; // red
      case 'debug':
        return '\x1b[36m'; // cyan
      case 'verbose':
        return '\x1b[35m'; // magenta
      default:
        return '\x1b[37m'; // white
    }
  }
}
