import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { clientErrorDetails, HttpExceptionFilter } from './http-exception.filter';

function run(exception: unknown) {
  let sent: any;
  let code = 0;
  const reply = {
    status(c: number) {
      code = c;
      return reply;
    },
    send(body: unknown) {
      sent = body;
    },
  };
  const host: any = {
    switchToHttp: () => ({
      getResponse: () => reply,
      getRequest: () => ({ url: '/api/x', method: 'GET' }),
    }),
  };
  new HttpExceptionFilter().catch(exception, host);
  return { code, message: sent.message, body: sent };
}

describe('HttpExceptionFilter messages', () => {
  it('keeps a message a person can act on', () => {
    expect(
      run(new UnauthorizedException('Wrong email or password. Please check them and try again.')),
    ).toMatchObject({
      code: 401,
      message: 'Wrong email or password. Please check them and try again.',
    });
    expect(run(new BadRequestException(['name is required'])).message).toEqual([
      'name is required',
    ]);
  });

  it('turns framework defaults into plain sentences', () => {
    expect(run(new UnauthorizedException()).message).toBe(
      'Your session has ended. Please sign in again.',
    );
    expect(run(new ForbiddenException()).message).toBe(
      "You don't have permission to do this.",
    );
    expect(run(new NotFoundException('Cannot GET /api/nope')).message).toBe(
      "We couldn't find this. It may have been deleted or moved.",
    );
    expect(run(new Error('relation "x" does not exist')).message).toBe(
      'Something went wrong on our side. Please try again in a moment.',
    );
  });

  it('keeps a short string code / state for clients, never other shapes', () => {
    const off = run(new ForbiddenException({ error: 'browser_hands_off', code: 'module_off', message: 'Browser hands is not switched on.' }));
    expect(off.body).toMatchObject({ error: 'browser_hands_off', code: 'module_off' });
    const late = run(new BadRequestException({ error: 'late', state: 'expired' }));
    expect(late.body.state).toBe('expired');
    const odd = run(new BadRequestException({ error: 'x', code: { nested: true } }));
    expect(odd.body.code).toBeUndefined();
  });
});

describe('clientErrorDetails', () => {
  it('keeps the price of a Studio cost confirm, so the app can ask "Confirm the cost?"', () => {
    expect(
      clientErrorDetails({ message: 'This uses AI credits. Confirm the cost to go ahead.', code: 'studio_cost_confirm_needed', estimateUsd: 1.55 }),
    ).toEqual({ estimateUsd: 1.55 });
  });

  it('keeps small plain values and objects (a translation quote, tries left)', () => {
    expect(clientErrorDetails({ quote: { totalUsd: 2, lines: [1, 2] }, triesLeft: 2, resumeBlocked: true, assignedUserName: 'Asha' })).toEqual({
      quote: { totalUsd: 2, lines: [1, 2] },
      triesLeft: 2,
      resumeBlocked: true,
      assignedUserName: 'Asha',
    });
  });

  it('leaves out reserved keys, non-finite numbers, long text, big or non-plain objects', () => {
    class Secret {
      key = 'x';
    }
    expect(
      clientErrorDetails({
        statusCode: 999,
        stack: 'at x',
        cause: { a: 1 },
        n: Number.NaN,
        long: 'x'.repeat(600),
        big: { blob: 'x'.repeat(5000) },
        cls: new Secret(),
        date: new Date(),
      }),
    ).toEqual({});
  });
});

describe('HttpExceptionFilter cost confirm body', () => {
  it('sends code and estimateUsd together, with the fixed fields winning', () => {
    const { body: sent } = run(new BadRequestException({ message: "This uses AI credits. Confirm the cost to go ahead.", code: "studio_cost_confirm_needed", estimateUsd: 1.55, statusCode: 999 }));
    expect(sent.code).toBe('studio_cost_confirm_needed');
    expect(sent.estimateUsd).toBe(1.55);
    expect(sent.statusCode).toBe(400);
  });
});

describe('HttpExceptionFilter AI credits', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { AiCreditsExhaustedError } = require('../../modules/ai/utils/ai-spend-cap.util');
  it('says "used up" only when nothing is left', () => {
    expect(run(new AiCreditsExhaustedError('org', 0, 0)).body.code).toBe('ai_credits_used_up');
  });
  it('says "not enough for this" when credits are left but the job needs more', () => {
    const r = run(new AiCreditsExhaustedError('org', 2062.8, 3168));
    expect(r.code).toBe(403);
    expect(r.body.code).toBe('ai_credits_not_enough');
    expect(r.message).toMatch(/more AI credits than are left/);
  });
});
