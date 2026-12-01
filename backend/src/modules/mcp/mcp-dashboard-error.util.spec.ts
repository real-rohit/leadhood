import {
  DASHBOARD_DATA_FAILED,
  dashboardToolMessage,
} from './mcp-dashboard-error.util';

describe('dashboardToolMessage', () => {
  it('hides a database failure behind a plain sentence', () => {
    const sql = `Failed query: \n      WITH matching AS MATERIALIZED (\n SELECT "conversations"."id" …\nparams: a,b,c`;
    expect(dashboardToolMessage(sql)).toBe(DASHBOARD_DATA_FAILED);
    expect(dashboardToolMessage('canceling statement due to statement timeout')).toBe(DASHBOARD_DATA_FAILED);
  });

  it('hides a wall of text', () => {
    expect(dashboardToolMessage('x'.repeat(601))).toBe(DASHBOARD_DATA_FAILED);
  });

  it('keeps a short refusal the viewer can act on', () => {
    const msg = 'Lead not found';
    expect(dashboardToolMessage(msg)).toBe(msg);
  });
});
