import { ForbiddenException } from '@nestjs/common';
import { AgentIdentityService } from './agent-identity.service';
import { agentIdentityPromptLines, cleanAgentName, DEFAULT_AGENT_IDENTITY, parseAgentIdentity } from './agent-identity.util';
import { employeeCharacter, personaPromptLines, roleKind, withCharacter } from './employee-character.util';
import { assistantSystemPrompt } from '../assistant/assistant-prompt';

describe('agent identity', () => {
  it('defaults to Veda and keeps only valid values', () => {
    expect(parseAgentIdentity(null).name).toBe('Veda');
    const id = parseAgentIdentity({ name: '  Meera  ', hue: 'neon', eyes: 'wide', persona: 'Calm.\u0000\nKind.', greeting: 'brief' });
    expect(id).toMatchObject({ name: 'Meera', hue: DEFAULT_AGENT_IDENTITY.hue, eyes: 'wide', persona: 'Calm. Kind.', greeting: 'brief' });
  });

  it('accepts names in other scripts and refuses odd ones', () => {
    expect(cleanAgentName('वेदा')).toBe('वेदा');
    expect(cleanAgentName('<script>')).toBeNull();
    expect(cleanAgentName('x'.repeat(30))).toBeNull();
  });

  it('puts the name and character into the agent system prompt', () => {
    const prompt = assistantSystemPrompt({
      identity: parseAgentIdentity({ name: 'Tara', persona: 'Brisk and kind.' }),
      userName: 'Ankit',
      role: 'owner',
      language: 'english',
      now: '2026-11-17 10:00',
    } as never);
    expect(prompt).toContain('Your name is Tara');
    expect(prompt).toContain('Brisk and kind.');
    expect(agentIdentityPromptLines(DEFAULT_AGENT_IDENTITY)[0]).toContain('Veda');
  });

  it('only a super admin may rename the agent; everyone reads the new name', async () => {
    const values: unknown[] = [];
    const db = {
      db: {
        select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve(values.length ? [{ value: values[values.length - 1] }] : []) }) }) }),
        insert: () => ({ values: (v: { value: unknown }) => ({ onConflictDoUpdate: () => { values.push(v.value); return Promise.resolve(); } }) }),
      },
    };
    const deny = { requireSuperAdmin: jest.fn().mockRejectedValue(new ForbiddenException('no')) };
    await expect(new AgentIdentityService(db as never, deny as never).set({ name: 'Raju' }, 'u-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(values).toHaveLength(0);

    const allow = { requireSuperAdmin: jest.fn().mockResolvedValue(undefined) };
    const svc = new AgentIdentityService(db as never, allow as never);
    const saved = await svc.set({ name: 'Tara', hue: 'success' }, 'super-1');
    expect(saved).toMatchObject({ name: 'Tara', hue: 'success', eyes: DEFAULT_AGENT_IDENTITY.eyes });
    // A fresh reader (another instance, no cache) sees the rename.
    expect((await new AgentIdentityService(db as never, allow as never).get()).name).toBe('Tara');
  });
});

describe('AI employee character', () => {
  const sales = { id: 'e-1', name: 'Riya', title: 'Follow-up desk', job: 'Chase leads that went quiet', avatar: { icon: 'bell', color: 'info' } };

  it('gives role defaults and a stable face', () => {
    expect(roleKind('Factory dispatch watcher')).toBe('ops');
    const a = employeeCharacter(sales);
    const b = employeeCharacter(sales);
    expect(a).toEqual(b);
    expect(a.personality).toMatchObject({ tone: 'cheerful', forCustomers: false });
    expect(a.face.seed).toBe('e-1');
  });

  it('keeps owner edits and merges patches into the avatar', () => {
    const avatar = withCharacter(sales.avatar, { eyes: 'focused', hue: 'nope' }, { tone: 'calm', style: 'Quiet and exact.', forCustomers: true });
    expect(avatar).toMatchObject({ icon: 'bell', face: { eyes: 'focused' }, personality: { tone: 'calm', style: 'Quiet and exact.', forCustomers: true } });
    const c = employeeCharacter({ ...sales, avatar });
    expect(c.face.eyes).toBe('focused');
    expect(c.personality.tone).toBe('calm');
  });

  it('keeps the personality out of customer messages unless switched on', () => {
    const team = personaPromptLines('Riya', employeeCharacter(sales).personality).join(' ');
    expect(team).toContain('Your personality (Riya)');
    expect(team).toContain('keeps the business\'s own configured tone');
    const on = personaPromptLines('Riya', { ...employeeCharacter(sales).personality, forCustomers: true }).join(' ');
    expect(on).toContain('with customers too');
  });
});
