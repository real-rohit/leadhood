import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import {
  CAPTURE_AGENT_ACTIONS,
  CAPTURE_AGENT_ACTION_NAMES,
  agentAction,
  confirmFor,
  formFor,
  validateAction,
} from './capture-agent-actions.js';

const ALL = CAPTURE_AGENT_ACTION_NAMES;

describe('capture agent action catalogue', () => {
  it('lists every action of the panel once, with the confirm and manager marks of the spec', () => {
    expect(new Set(ALL).size).toBe(ALL.length);
    expect([...ALL].sort()).toEqual(
      [
        'connect', 'disconnect', 'settings.save', 'site.allow', 'recipe.teach', 'recipe.save', 'list.capture',
        'job.stop', 'job.pause', 'job.resume', 'page.save', 'page.saveAll', 'page.aiRead', 'dataset.show',
        'lookup.start', 'lookup.pause', 'lookup.resume', 'lookup.cancel', 'lookup.status', 'dataset.saveAsLeads',
        'buylead.check', 'buylead.buy', 'buylead.buyPicks', 'buylead.pause', 'buylead.status',
        'comment.start', 'comment.add', 'comment.next', 'comment.skip', 'comment.redraft', 'comment.stop',
        'linkedin.start', 'linkedin.add', 'linkedin.next', 'linkedin.skip', 'linkedin.redraft', 'linkedin.stop',
        'device.pair', 'device.disconnect', 'hands.start', 'hands.stop', 'help',
      ].sort(),
    );
    const marked = (k: 'confirm' | 'managerOnly') => CAPTURE_AGENT_ACTIONS.filter((x) => x[k]).map((x) => x.name).sort();
    expect(marked('confirm')).toEqual(
      ['buylead.buy', 'buylead.buyPicks', 'dataset.saveAsLeads', 'device.disconnect', 'device.pair', 'disconnect', 'hands.start', 'lookup.cancel', 'lookup.start', 'recipe.save', 'site.allow'].sort(),
    );
    expect(marked('managerOnly')).toEqual(['dataset.saveAsLeads', 'recipe.save', 'recipe.teach']);
  });

  it('the extension mirror (agent/actions.js) names every action', () => {
    const mirror = resolve(process.cwd(), '../extensions/ventaiq-capture/agent/actions.js');
    // The mirror arrives with extension 1.9.0; until then there is nothing to compare.
    if (!existsSync(mirror)) return;
    const text = readFileSync(mirror, 'utf8');
    const missing = ALL.filter((n) => !text.includes(`'${n}'`) && !text.includes(`"${n}"`));
    expect(missing).toEqual([]);
  });
});

describe('validateAction', () => {
  it('refuses an action that does not exist or that the panel did not offer', () => {
    expect(validateAction('leads.deleteAll', {}, ALL, 'owner')).toMatchObject({ ok: false, reason: 'unknown' });
    expect(validateAction('__proto__', {}, ALL, 'owner')).toMatchObject({ ok: false, reason: 'unknown' });
    expect(validateAction('list.capture', { maxPages: 5 }, ['help'], 'owner')).toMatchObject({ ok: false, reason: 'not_offered' });
  });

  it('keeps manager-only actions to owner, admin and manager', () => {
    for (const role of ['owner', 'admin', 'manager', 'super_admin']) {
      expect(validateAction('recipe.teach', { want: 'list' }, ALL, role).ok).toBe(true);
    }
    for (const role of ['agent', 'member', '', null]) {
      expect(validateAction('recipe.teach', { want: 'list' }, ALL, role)).toMatchObject({ ok: false, reason: 'role' });
      expect(validateAction('dataset.saveAsLeads', { key: 'cpwd-contractors', mapping: { phone: 'phone' } }, ALL, role)).toMatchObject({ ok: false, reason: 'role' });
    }
    expect(validateAction('list.capture', {}, ALL, 'agent').ok).toBe(true);
  });

  it('checks kinds, ranges and enums, drops unknown keys and fills defaults', () => {
    expect(validateAction('list.capture', {}, ALL, 'agent')).toMatchObject({ ok: true, params: { maxPages: 50 } });
    expect(validateAction('list.capture', { maxPages: '1,000', evil: 'rm -rf', url: 'https://x.test' }, ALL, 'agent')).toMatchObject({ ok: true, params: { maxPages: 1000 } });
    const tooMany = validateAction('list.capture', { maxPages: 5000 }, ALL, 'agent');
    expect(tooMany).toMatchObject({ ok: false, reason: 'params', missing: ['maxPages'] });
    const settings = validateAction('settings.save', { importAs: 'Lead', delaySeconds: 20, dailyLimit: 5, callTask: 'yes', language: 'klingon', tags: ['cpwd', 'delhi'] }, ALL, 'agent');
    expect(settings).toMatchObject({ ok: true, params: { importAs: 'lead', delaySeconds: 20, callTask: true, tags: 'cpwd, delhi' } });
    expect((settings as { params: Record<string, unknown> }).params).not.toHaveProperty('dailyLimit');
    expect((settings as { params: Record<string, unknown> }).params).not.toHaveProperty('language');
    expect(validateAction('site.allow', { hosts: 'cpwd.gov.in, javascript:alert(1), https://evil.test/x' }, ALL, 'agent')).toMatchObject({ ok: true, params: { hosts: ['cpwd.gov.in'] } });
    expect(validateAction('lookup.start', { datasetKey: 'cpwd-contractors', nameColumn: 'contractor', sources: ['Google', 'bing'] }, ALL, 'agent')).toMatchObject({
      ok: true,
      params: { datasetKey: 'cpwd-contractors', nameColumn: 'contractor', sources: ['google'] },
    });
  });

  it('says which required params are missing, keeping the valid ones', () => {
    expect(validateAction('lookup.start', { datasetKey: 'cpwd-contractors', nameColumn: 'bad column!' }, ALL, 'agent')).toMatchObject({
      ok: false,
      reason: 'params',
      missing: ['nameColumn'],
      params: { datasetKey: 'cpwd-contractors' },
    });
    expect(validateAction('dataset.saveAsLeads', { key: 'cpwd-contractors', mapping: { name: 'contractor' } }, ALL, 'owner')).toMatchObject({
      ok: false,
      reason: 'params',
      missing: ['mapping.phone'],
    });
    expect(validateAction('hands.start', {}, ALL, 'agent')).toMatchObject({ ok: false, reason: 'params', missing: ['goal'] });
  });

  it('folds the flat keys a form sends back into an object param', () => {
    expect(validateAction('dataset.saveAsLeads', { key: 'cpwd-contractors', 'mapping.phone': 'phone', 'mapping.name': 'contractor', tags: 'cpwd' }, ALL, 'manager')).toMatchObject({
      ok: true,
      params: { key: 'cpwd-contractors', mapping: { phone: 'phone', name: 'contractor' }, tags: ['cpwd'] },
    });
  });
});

describe('form and confirm cards', () => {
  it('builds a form with the required fields first, defaults and column selects', () => {
    const form = formFor(agentAction('lookup.start')!, { datasetKey: 'cpwd-contractors' }, ['contractor', 'city']);
    expect(form).toMatchObject({ title: 'Find phone numbers', action: 'lookup.start', submit: 'Continue', cancel: 'Cancel' });
    expect(form.id).toMatch(/^f_[a-z0-9]+$/);
    expect(form.fields.map((f) => f.name)).toEqual(['datasetKey', 'nameColumn', 'cityColumn', 'limitRows', 'sources']);
    expect(form.fields[0]).toMatchObject({ type: 'text', required: true, default: 'cpwd-contractors' });
    expect(form.fields[1]).toMatchObject({ type: 'select', required: true, options: [{ value: 'contractor', label: 'contractor' }, { value: 'city', label: 'city' }] });
    expect(form.fields[4]).toMatchObject({ type: 'multiselect', options: [{ value: 'google', label: 'Google' }, { value: 'justdial', label: 'Justdial' }, { value: 'indiamart', label: 'Indiamart' }] });
    const list = formFor(agentAction('list.capture')!);
    expect(list).toMatchObject({ title: 'Capture this list', submit: 'Start' });
    expect(list.fields).toEqual([{ name: 'maxPages', label: 'Pages to read', required: true, default: 50, type: 'number', min: 1, max: 1000 }]);
    expect(formFor(agentAction('dataset.saveAsLeads')!).fields.map((f) => f.name)).toContain('mapping.phone');
  });

  it('writes the confirm lines itself', () => {
    const c = confirmFor(agentAction('lookup.start')!, { datasetKey: 'cpwd-contractors', nameColumn: 'contractor' }, { rowsWithoutPhone: 29 });
    expect(c).toMatchObject({ title: 'Find phone numbers for 29 rows', action: 'lookup.start', danger: false, confirm: 'Start', cancel: 'Not now' });
    expect(c.params).toEqual({ datasetKey: 'cpwd-contractors', nameColumn: 'contractor' });
    expect(c.lines.join(' ')).toContain('read-only');
    expect(confirmFor(agentAction('buylead.buy')!, { key: 'k1' })).toMatchObject({ danger: true, confirm: 'Buy' });
    expect(confirmFor(agentAction('hands.start')!, { goal: 'Open the tender list' }).lines[0]).toBe('Goal: Open the tender list');
  });
});
