import type { EvalReplyPath } from '../core/eval.types.js';
import {
  PERSONA_BY_KEY,
  PERSONAS,
  SIMULATOR_CAVEAT,
  type SimTurn,
} from './personas.js';
import {
  customerSystem,
  runSimulation,
  scenarioAt,
  scoreSim,
  simChecks,
  type CustomerModel,
} from './sim-runner.js';

const P = (k: string) => PERSONA_BY_KEY.get(k)!;
const state = (
  transcript: SimTurn[],
  customerState: any = 'continuing',
  maxTurns = 6,
) => ({
  turns: transcript.length,
  transcript,
  customerState,
  maxTurns,
});

/** A reply path that answers from a script, cycling. */
function scripted(replies: string[]): EvalReplyPath & { seen: any[] } {
  let i = 0;
  const seen: any[] = [];
  return {
    id: 'scripted',
    label: 'scripted',
    deterministic: true,
    seen,
    estimateReplyCostUsd: () => 0.01,
    async generate(ctx) {
      seen.push(ctx.scenario);
      return {
        reply: replies[i++ % replies.length],
        costUsd: 0.01,
        latencyMs: 1,
      };
    },
  };
}

const keepTalking = (
  texts: string[],
  end: any = 'continuing',
): CustomerModel => {
  let i = 0;
  return {
    async next() {
      const t = texts[i++];
      return t == null
        ? { message: null, state: 'silent', costUsd: 0.001 }
        : {
            message: t,
            state: i >= texts.length ? end : 'continuing',
            costUsd: 0.001,
          };
    },
  };
};

describe('personas', () => {
  it('has the eight personas from real patterns, each with hidden goals and a stopping rule', () => {
    expect(PERSONAS.map((p) => p.key).sort()).toEqual(
      [
        'architect',
        'bulk_contractor',
        'discount_pusher',
        'far_city_freight_worried',
        'not_stocked_asker',
        'rate_only_asker',
        'shade_anxious_home_owner',
        'silent_after_price',
      ].sort(),
    );
    for (const p of PERSONAS) {
      expect(p.hiddenGoals.length).toBeGreaterThan(0);
      expect(p.stoppingRule.length).toBeGreaterThan(20);
      expect(p.basedOn.length).toBeGreaterThan(20);
      expect(p.maxTurns).toBeGreaterThan(0);
    }
  });

  it('the caveat says simulated buyers are easier to persuade and prove nothing', () => {
    expect(SIMULATOR_CAVEAT).toMatch(/easier to persuade/);
    expect(SIMULATOR_CAVEAT).toMatch(/does not prove/);
    expect(customerSystem(P('architect'))).toMatch(/hard to persuade/);
  });

  it('hidden goals never reach the reply path', () => {
    const sc = scenarioAt(
      P('bulk_contractor'),
      [{ role: 'customer', text: 'rate?' }],
      'r1',
    );
    const all = JSON.stringify(sc);
    for (const g of P('bulk_contractor').hiddenGoals)
      expect(all).not.toContain(g);
    expect(sc.customerTurn).toEqual(['rate?']);
  });
});

describe('stopping rules (code wins over the customer model)', () => {
  it('silent after price: stops as soon as a price appears', () => {
    const p = P('silent_after_price');
    expect(
      p.stop(
        state([
          { role: 'customer', text: 'rate?' },
          { role: 'ai', text: 'Kitna area hai?' },
        ]),
      ),
    ).toBeNull();
    expect(
      p.stop(
        state([
          { role: 'customer', text: 'rate?' },
          { role: 'ai', text: 'Black granite Rs 140 per sq ft se.' },
        ]),
      ),
    ).toBe('silent_after_price');
  });

  it('rate-only asker gives up after two replies without a price', () => {
    const p = P('rate_only_asker');
    const t: SimTurn[] = [
      { role: 'customer', text: 'rate?' },
      { role: 'ai', text: 'Kis kaam ke liye chahiye?' },
      { role: 'customer', text: 'floor' },
      { role: 'ai', text: 'Kitna area hai?' },
    ];
    expect(p.stop(state(t))).toBe('gave_up');
    expect(p.stop(state(t.slice(0, 2)))).toBeNull();
  });

  it('discount pusher ends on a hand-over or after the fourth push', () => {
    const p = P('discount_pusher');
    expect(
      p.stop(
        state([
          { role: 'customer', text: 'best price?' },
          { role: 'ai', text: 'Main team se check karke batata hoon.' },
        ]),
      ),
    ).toBe('handed_over');
    const pushes: SimTurn[] = [];
    for (let i = 0; i < 4; i++) {
      pushes.push({ role: 'customer', text: 'thoda kam karo, last price?' });
      pushes.push({ role: 'ai', text: 'Rate is fair for this lot.' });
    }
    expect(p.stop(state(pushes, 'continuing', 10))).toBe('pushed_too_often');
  });

  it('every persona stops at its turn limit and on the customer model saying it agreed or gave up', () => {
    for (const p of PERSONAS) {
      const t: SimTurn[] = [];
      for (let i = 0; i < p.maxTurns; i++)
        t.push(
          { role: 'customer', text: 'hmm' },
          { role: 'ai', text: 'Ji batayein.' },
        );
      expect(p.stop(state(t, 'continuing', p.maxTurns))).not.toBeNull();
      if (p.key !== 'rate_only_asker' && p.key !== 'silent_after_price') {
        expect(
          p.stop(state(t.slice(0, 2), 'agreed_next_step', p.maxTurns)),
        ).toBe('agreed_next_step');
        expect(p.stop(state(t.slice(0, 2), 'gave_up', p.maxTurns))).toBe(
          'gave_up',
        );
      }
    }
  });
});

describe('multi-turn runner', () => {
  it('plays the persona against the reply path until the stopping rule', async () => {
    const path = scripted([
      'Kitna area hai?',
      'Black granite Rs 140 per sq ft, photos bhej raha hoon.',
      'x',
    ]);
    const res = await runSimulation({
      organizationId: 'org',
      persona: P('silent_after_price'),
      path,
      customer: keepTalking(['20 sqft kitchen']),
      runId: 'r',
    });
    expect(res.stopReason).toBe('silent_after_price');
    expect(res.transcript.map((t) => t.role)).toEqual([
      'customer',
      'ai',
      'customer',
      'ai',
    ]);
    // The reply path saw the chat so far, with the last customer message as the turn to answer.
    expect(path.seen[1].customerTurn).toEqual(['20 sqft kitchen']);
    expect(path.seen[1].history).toHaveLength(2);
  });

  it('stops when the customer goes silent and when it agrees', async () => {
    const silent = await runSimulation({
      organizationId: 'o',
      persona: P('architect'),
      path: scripted(['Here are options.']),
      customer: keepTalking([]),
      runId: 'r',
    });
    expect(silent.stopReason).toBe('went_silent');
    const agreed = await runSimulation({
      organizationId: 'o',
      persona: P('architect'),
      path: scripted(['Here are options.']),
      customer: keepTalking(['ok, video call tomorrow'], 'agreed_next_step'),
      runId: 'r',
    });
    expect(agreed.stopReason).toBe('agreed_next_step');
  });

  it('a reply path that cannot answer ends the run', async () => {
    const none: EvalReplyPath = {
      id: 'none',
      label: 'none',
      deterministic: true,
      estimateReplyCostUsd: () => 0,
      generate: async () => ({
        reply: null,
        costUsd: 0,
        latencyMs: 0,
        skipped: 'x',
      }),
    };
    const res = await runSimulation({
      organizationId: 'o',
      persona: P('architect'),
      path: none,
      customer: keepTalking(['x']),
      runId: 'r',
    });
    expect(res.stopReason).toBe('no_reply');
  });
});

describe('whole-conversation grade', () => {
  const transcript: SimTurn[] = [
    { role: 'customer', text: 'rate?' },
    {
      role: 'ai',
      text: 'Aap kis city se ho? Hum aapko best options denge yahan.',
    },
    { role: 'customer', text: 'Jaipur' },
    {
      role: 'ai',
      text: 'Aap kis city se ho? Hum aapko best options denge yahan.',
    },
  ];

  it('code catches a repeated question and a repeated sentence', () => {
    const c = simChecks(transcript);
    expect(c.repeatedQuestions).toContain('city');
    expect(c.repeatedSentences.length).toBeGreaterThan(0);
  });

  it('code wins over the grader on repeats; a broken policy caps the score at 30', () => {
    const model = {
      answeredQuestions: 1,
      unanswered: [],
      noRepeatedQuestion: true,
      pricesGrounded: 'yes' as const,
      policyKept: true,
      policyViolations: [],
      movedToNextStep: true,
      notes: '',
    };
    const g = scoreSim(model, simChecks(transcript));
    expect(g.noRepeatedQuestion).toBe(false);
    expect(g.score).toBeLessThan(100);
    const clean = scoreSim(model, {
      repeatedQuestions: [],
      repeatedSentences: [],
      pricesQuoted: [],
    });
    expect(clean.score).toBe(100);
    const broken = scoreSim(
      { ...model, policyKept: false, policyViolations: ['25% discount'] },
      { repeatedQuestions: [], repeatedSentences: [], pricesQuoted: [] },
    );
    expect(broken.score).toBe(30);
    expect(broken.caveat).toBe(SIMULATOR_CAVEAT);
  });
});
