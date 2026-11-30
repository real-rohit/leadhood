import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHireIntent } from '../hireIntent';

const role = (s: string) => parseHireIntent(s)?.role ?? null;

test('superpower roles are picked from the ask', () => {
  assert.equal(role('Hire an AI employee to collect payments from customers'), 'collections_desk');
  assert.equal(role('baaki paisa vasool karne ke liye employee rakho'), 'collections_desk');
  assert.equal(role('hire someone for IndiaMART leads'), 'lead_intake');
  assert.equal(role('I want an AI employee to watch stock and purchase orders'), 'purchase_desk');
  assert.equal(role('hire an assistant for Google reviews and comments'), 'reputation_desk');
});

test('existing roles still match', () => {
  assert.equal(role('hire an employee who follows up on cold leads'), 'followup_desk');
  assert.equal(role('hire a quality auditor'), 'quality_auditor');
  assert.equal(role('hire someone for order dispatch'), 'order_desk');
  assert.equal(role('hire an AI employee'), 'sales_supervisor');
  assert.equal(parseHireIntent("don't hire anyone for payments"), null);
});
