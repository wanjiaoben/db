import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import worker from '../src/worker.js';

test('GET /alerts/test returns a friendly dashboard-key hint instead of not_found', async () => {
  const res = await worker.fetch(new Request('https://analytics.nice.okinawa/alerts/test'), {}, {});
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.equal(data.error, 'missing_dashboard_key');
  assert.match(data.message, /Dashboard key/);
});

test('manual alert test dry-run forces a TEST subject and configured recipient', async () => {
  const res = await worker.fetch(new Request('https://analytics.nice.okinawa/alerts/test?dry_run=1', {
    method: 'POST',
    headers: { 'x-dashboard-key': 'test-key' }
  }), {
    DASHBOARD_KEY: 'test-key',
    ALERT_RECIPIENTS: 'zhujiao@nice.okinawa',
    ALERT_FROM_EMAIL: 'Nice Okinawa Inquiry <noreply@nice.okinawa>'
  }, {});
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.sent, false);
  assert.equal(data.dry_run, true);
  assert.match(data.subject, /^\[TEST\] /);
  assert.equal(data.recipient, 'zhujiao@nice.okinawa');
});

test('manual alert uses the configured zhujiao recipient only and still requires authorization', async (t) => {
  const messages = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    messages.push(JSON.parse(options.body));
    return Response.json({ id: 'test-email-id' });
  });
  const wrangler = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const recipients = [...wrangler.matchAll(/^ALERT_RECIPIENTS = "([^"]+)"/gm)].map(m => m[1]);
  assert.deepEqual(recipients, ['zhujiao@nice.okinawa', 'zhujiao@nice.okinawa']);
  const env = { DASHBOARD_KEY: 'test-key', RESEND_API_KEY: 'fake-test-key',
    ALERT_RECIPIENTS: recipients[0], ALERT_FROM_EMAIL: 'test@example.test' };
  const denied = await worker.fetch(new Request('https://analytics.nice.okinawa/alerts/test', { method: 'POST' }), env, {});
  assert.equal(denied.status, 403);
  assert.equal(messages.length, 0);
  const res = await worker.fetch(new Request('https://analytics.nice.okinawa/alerts/test', {
    method: 'POST', headers: { 'x-dashboard-key': 'test-key' }
  }), env, {});
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.sent, true);
  assert.equal(data.to, 'zhujiao@nice.okinawa');
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].to, ['zhujiao@nice.okinawa']);
  assert.match(messages[0].subject, /^\[TEST\] /);
  assert.equal(messages[0].cc, undefined);
  assert.equal(messages[0].bcc, undefined);
});

test('dashboard exposes a path-check test alert button', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="sendTestAlert"/);
  assert.match(html, /发测试告警/);
  assert.match(html, /'已发到 ' \+ data\.to/);
  assert.match(html, /API_ROOT \+ '\/alerts\/test'/);
});

test('proxied production dashboard no longer renders dashboard-key controls', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="keyStatus"/);
  assert.doesNotMatch(html, /id="key" type="password"/);
  assert.doesNotMatch(html, /id="saveKey"/);
  assert.doesNotMatch(html, /nice_dashboard_key/);
  assert.match(html, /loadPathCheckStatus\(\);/);
});
