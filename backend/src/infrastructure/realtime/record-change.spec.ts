import { of, lastValueFrom } from 'rxjs';
import {
  RECORD_CHANGE_EVENT,
  RECORD_CHANGED_EVENT,
  RECORD_CHANGED_SOCKET_EVENT,
  RECORD_BURST_MAX,
  coalesceChanges,
  recordChangeFromNotify,
  splitBursts,
  entityForTool,
  recordChangeFromHttp,
  recordChangeFromTool,
  toWire,
  type RecordChange,
} from './record-change';
import { RealtimeGateway, recordChangeRooms } from './realtime.gateway';
import { RecordChangeInterceptor } from './record-change.interceptor';
import { RecordChangeService } from './record-change.service';

const ORG = '00000000-0000-4000-8000-0000000000aa';
const AGENT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const LEAD = '33333333-3333-4333-8333-333333333333';
const FORM = '44444444-4444-4444-8444-444444444444';
const SUB = '55555555-5555-4555-8555-555555555555';

describe('record.changed (live dashboards)', () => {
  describe('from MCP tools', () => {
    it('maps tool names to the entity a dashboard follows', () => {
      expect(entityForTool('update_lead')).toBe('lead');
      expect(entityForTool('assign_lead')).toBe('lead');
      expect(entityForTool('add_lead_note')).toBe('note');
      expect(entityForTool('submit_ops_form')).toBe('ops_entry');
      expect(entityForTool('update_ops_form_submission')).toBe('ops_entry');
      expect(entityForTool('update_ops_form')).toBe('ops_form');
      expect(entityForTool('snooze_followup')).toBe('followup');
      expect(entityForTool('complete_task')).toBe('task');
      // Pipeline settings and filter presets are not records.
      expect(entityForTool('update_lead_stage')).toBeNull();
      expect(entityForTool('delete_lead_filter_preset')).toBeNull();
      expect(entityForTool('update_org_settings')).toBeNull();
    });

    it('a write says what changed, by whom, with small hints only', () => {
      const c = recordChangeFromTool({
        organizationId: ORG,
        userId: OTHER,
        name: 'update_lead',
        readOnly: false,
        args: { leadId: LEAD, stageId: 'st-2', name: 'Sharma Marbles', phone: '+91 98' },
        result: { ok: true, assignedUserId: AGENT },
      })!;
      expect(c).toMatchObject({
        organizationId: ORG,
        entity: 'lead',
        id: LEAD,
        action: 'updated',
        by: OTHER,
        data: { leadId: LEAD, stageId: 'st-2' },
      });
      // Names and phones never travel in the event.
      expect(JSON.stringify(c.data)).not.toMatch(/Sharma|\+91/);
      expect(c.audience.staff).toBe(true);
      expect(c.audience.userIds.sort()).toEqual([AGENT, OTHER].sort());
    });

    it('creates take the new id from the result, deletes from the args', () => {
      const created = recordChangeFromTool({
        organizationId: ORG, userId: AGENT, name: 'submit_ops_form', readOnly: false,
        args: { formId: FORM, values: { qty: 3 } }, result: { id: SUB },
      })!;
      expect(created).toMatchObject({ entity: 'ops_entry', id: SUB, action: 'created', data: { formId: FORM } });
      const deleted = recordChangeFromTool({
        organizationId: ORG, userId: AGENT, name: 'delete_ops_form_submission', readOnly: false,
        args: { submissionId: SUB }, result: { ok: true },
      })!;
      expect(deleted).toMatchObject({ entity: 'ops_entry', id: SUB, action: 'deleted' });
    });

    it('reads make no event', () => {
      expect(
        recordChangeFromTool({ organizationId: ORG, userId: AGENT, name: 'search_leads', readOnly: true, args: {}, result: {} }),
      ).toBeNull();
    });
  });

  describe('from app writes (HTTP)', () => {
    const base = { organizationId: ORG, userId: AGENT, body: {}, response: {} };

    it('maps the app routes', () => {
      expect(recordChangeFromHttp({ ...base, method: 'PUT', path: `/api/leads/${LEAD}` })).toMatchObject({
        entity: 'lead', id: LEAD, action: 'updated',
      });
      expect(recordChangeFromHttp({ ...base, method: 'POST', path: `/api/leads/${LEAD}/notes`, response: { id: 'n1' } })).toMatchObject({
        entity: 'note', id: 'n1', action: 'created', data: { leadId: LEAD },
      });
      expect(recordChangeFromHttp({ ...base, method: 'POST', path: `/api/operations/forms/${FORM}/submit`, response: { id: SUB } })).toMatchObject({
        entity: 'ops_entry', id: SUB, action: 'created', data: { formId: FORM },
      });
      expect(recordChangeFromHttp({ ...base, method: 'DELETE', path: `/api/operations/forms/${FORM}/submissions/${SUB}` })).toMatchObject({
        entity: 'ops_entry', id: SUB, action: 'deleted',
      });
      expect(recordChangeFromHttp({ ...base, method: 'POST', path: `/api/operations/forms/${FORM}/submissions/${SUB}/restore` })).toMatchObject({
        entity: 'ops_entry', id: SUB, action: 'updated',
      });
      expect(recordChangeFromHttp({ ...base, method: 'POST', path: '/api/tasks?x=1', response: { id: 't9' } })).toMatchObject({
        entity: 'task', id: 't9', action: 'created',
      });
    });

    it('a dashboard store write goes to the whole org; reads and unknown routes make nothing', () => {
      const d = recordChangeFromHttp({ ...base, method: 'PUT', path: `/api/custom-dashboards/${FORM}/data/rates/main` })!;
      expect(d).toMatchObject({ entity: 'dashboard_data', id: 'main', data: { collection: 'rates', dashboardId: FORM } });
      expect(d.audience.org).toBe(true);
      expect(recordChangeFromHttp({ ...base, method: 'GET', path: `/api/leads/${LEAD}` })).toBeNull();
      // The dashboard bridge's own calls are reported by the MCP executor, not here (no double event).
      expect(recordChangeFromHttp({ ...base, method: 'POST', path: `/api/custom-dashboards/${FORM}/tools/update_lead` })).toBeNull();
      expect(recordChangeFromHttp({ ...base, method: 'POST', path: '/api/settings/ai' })).toBeNull();
    });

    it('the interceptor emits after the handler succeeded, with the checked org', async () => {
      const events = { emit: jest.fn() };
      const ic = new RecordChangeInterceptor(events as any);
      const req = { method: 'PUT', path: `/api/leads/${LEAD}`, body: {}, organizationId: ORG, user: { id: AGENT } };
      const ctx = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => req }) } as any;
      await lastValueFrom(ic.intercept(ctx, { handle: () => of({ assignedUserId: OTHER }) }));
      expect(events.emit).toHaveBeenCalledWith(
        RECORD_CHANGE_EVENT,
        expect.objectContaining({ organizationId: ORG, entity: 'lead', id: LEAD, by: AGENT }),
      );
      const audience = (events.emit.mock.calls[0][1] as RecordChange).audience;
      expect(audience.userIds.sort()).toEqual([AGENT, OTHER].sort());

      // No org on the request (public route): nothing.
      events.emit.mockClear();
      const pub = { ...req, organizationId: undefined, user: undefined };
      const ctx2 = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => pub }) } as any;
      await lastValueFrom(ic.intercept(ctx2, { handle: () => of({}) }));
      expect(events.emit).not.toHaveBeenCalled();
    });
  });

  describe('gateway', () => {
    const change = (over: Partial<RecordChange> = {}): RecordChange => ({
      organizationId: ORG, entity: 'lead', id: LEAD, action: 'updated', by: OTHER,
      data: { stageId: 's' }, audience: { userIds: [AGENT, OTHER], staff: true }, ...over,
    });

    it('sends to the staff room and the people on the record only (agents hear their own)', () => {
      expect(recordChangeRooms(change()).sort()).toEqual(
        [`org_${ORG}_staff`, `user_${ORG}_${AGENT}`, `user_${ORG}_${OTHER}`].sort(),
      );
      expect(recordChangeRooms(change({ audience: { userIds: [], staff: false, org: true } }))).toEqual([`org_${ORG}`]);
      expect(recordChangeRooms(change({ organizationId: '' }))).toEqual([]);
    });

    it('emits record:changed with the wire payload (no audience)', () => {
      const emit = jest.fn();
      const to = jest.fn(() => ({ emit }));
      const gw = new RealtimeGateway({} as never, {} as never, {} as never, {} as never);
      (gw as any).server = { to };
      gw.handleRecordChanged(change({ at: '2026-11-17T00:00:00.000Z' }));
      expect(to).toHaveBeenCalledWith(expect.arrayContaining([`org_${ORG}_staff`, `user_${ORG}_${AGENT}`]));
      expect(emit).toHaveBeenCalledWith(RECORD_CHANGED_SOCKET_EVENT, {
        entity: 'lead', id: LEAD, action: 'updated', at: '2026-11-17T00:00:00.000Z', by: OTHER, data: { stageId: 's' },
      });
      expect(toWire(change())).not.toHaveProperty('audience');
    });
  });

  describe('background writes (Postgres NOTIFY) and the central debounce', () => {
    const notify = (o: Record<string, unknown>) => JSON.stringify({ org: ORG, ...o });

    it('reads a trigger payload: action, hints and the assignee', () => {
      expect(recordChangeFromNotify(notify({ e: 'lead', op: 'i', id: LEAD, a: AGENT, c: 'c1' }))).toMatchObject({
        entity: 'lead', id: LEAD, action: 'created', by: null, data: { conversationId: 'c1' },
        audience: { userIds: [AGENT], staff: true },
      });
      expect(recordChangeFromNotify(notify({ e: 'ops_entry', op: 'x', id: SUB, f: FORM }))).toMatchObject({
        entity: 'ops_entry', action: 'deleted', data: { formId: FORM },
      });
      expect(recordChangeFromNotify(notify({ e: 'broadcast', op: 'u', id: 'b1', s: 'sending' }))).toMatchObject({
        entity: 'broadcast', action: 'updated', data: { status: 'sending' },
      });
      expect(recordChangeFromNotify(notify({ e: 'users', op: 'u', id: 'x' }))).toBeNull();
      expect(recordChangeFromNotify(JSON.stringify({ e: 'lead', op: 'u', id: 'x' }))).toBeNull();
      expect(recordChangeFromNotify('not json')).toBeNull();
    });

    it('coalesces one record per window and keeps who did it', () => {
      const trig = recordChangeFromNotify(notify({ e: 'lead', op: 'i', id: LEAD, a: AGENT }))!;
      const upd = recordChangeFromNotify(notify({ e: 'lead', op: 'u', id: LEAD, a: AGENT }))!;
      const http = recordChangeFromHttp({ organizationId: ORG, userId: OTHER, method: 'PUT', path: `/api/leads/${LEAD}`, body: {}, response: {} })!;
      const out = coalesceChanges([trig, upd, http]);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ action: 'created', by: OTHER });
      expect(out[0].audience.userIds.sort()).toEqual([AGENT, OTHER].sort());
      const del = recordChangeFromNotify(notify({ e: 'lead', op: 'd', id: LEAD }))!;
      expect(coalesceChanges([trig, del])[0].action).toBe('deleted');
    });

    it('folds a burst (an import) into one "many changed" event', () => {
      const many = Array.from({ length: RECORD_BURST_MAX + 5 }, (_, i) =>
        recordChangeFromNotify(notify({ e: 'lead', op: 'i', id: `l${i}`, a: i % 2 ? AGENT : OTHER }))!,
      );
      const task = recordChangeFromNotify(notify({ e: 'task', op: 'u', id: 't1' }))!;
      const out = splitBursts([...many, task]);
      expect(out).toHaveLength(2);
      expect(out[0]).toMatchObject({ entity: 'lead', id: null, action: 'updated', data: { count: RECORD_BURST_MAX + 5 } });
      expect(out[0].audience.userIds.sort()).toEqual([AGENT, OTHER].sort());
      expect(out[1]).toMatchObject({ entity: 'task', id: 't1' });
    });

    it('the service waits ~250 ms, adds the chat owner and emits record.changed once per record', async () => {
      const chain: any = {};
      for (const k of ['select', 'from', 'leftJoin']) chain[k] = jest.fn(() => chain);
      chain.where = jest.fn(async () => [{ id: 'c1', a: null, la: AGENT }]);
      const events = { emit: jest.fn() };
      const svc = new RecordChangeService({ db: chain } as any, events as any);
      // An inbound WhatsApp message and the chat's own update land in the same window.
      svc.push(recordChangeFromNotify(notify({ e: 'message', op: 'i', id: 'm1', c: 'c1' }))!);
      svc.push(recordChangeFromNotify(notify({ e: 'conversation', op: 'u', id: 'c1', c: 'c1', s: 'open' }))!);
      await new Promise((r) => setTimeout(r, 100));
      expect(events.emit).not.toHaveBeenCalled();
      await new Promise((r) => setTimeout(r, 300));
      const sent = events.emit.mock.calls.filter((c) => c[0] === RECORD_CHANGED_EVENT).map((c) => c[1] as RecordChange);
      expect(sent.map((c) => `${c.entity}:${c.id}:${c.action}`).sort()).toEqual(['conversation:c1:updated', 'message:m1:created']);
      // One lookup for the whole window; the agent who owns the chat's lead hears about it.
      expect(chain.where).toHaveBeenCalledTimes(1);
      for (const c of sent) expect(c.audience.userIds).toContain(AGENT);
    });
  });
});
