import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSnsBrief, appendSnsBrief } from '../src/sns-brief.js';
import { composeYesterdayBrief, renderYesterdayBrief } from '../src/yesterday-brief.js';
import { sendDailyBossBrief, renderDailyBossBrief } from '../src/worker.js';

const now = new Date('2026-12-21T10:00:00Z');
const token = async () => 'test-token';
const response = values => async () => Response.json({ values });

test('SNS uses only Sheets read scope and the specified two columns; body stays verbatim', async () => {
  const text = '  BJT｜日文｜18:10\n概要：甲 & <乙>\n\n爆款：例\n其余约 3 条  ';
  let readCount = 0;
  const sns = await loadSnsBrief(async (scope, signal) => {
    assert.equal(scope, 'https://www.googleapis.com/auth/spreadsheets.readonly');
    assert.equal(signal.aborted, false);
    return 'test-token';
  }, now, { fetchImpl: async (url, init) => {
    readCount++;
    const parsed = new URL(url);
    assert.equal(parsed.hostname, 'sheets.googleapis.com');
    assert.equal(decodeURIComponent(parsed.pathname), "/v4/spreadsheets/1PzUMLzrN7Xx2NVHce908hWKaaPvAVE-dMZh_akEqx_c/values/'SNS日报'!A2:B");
    assert.equal(init.method, undefined); // GET only
    assert.equal(init.headers.Authorization, 'Bearer test-token');
    return Response.json({ values: [['2026-12-20', '昨天'], ['2026-12-21', text]] });
  } });
  assert.equal(readCount, 1);
  assert.deepEqual(sns, { date: '2026-12-21', status: 'ready', text });
  const old = { text: '原收入\n原正文\n原会员', html: '<html><main><p>原正文</p></main></html>' };
  const appended = appendSnsBrief(old, sns);
  assert.equal(appended.text, `${old.text}\n\nSNS 日报\n${text}`);
  assert.ok(appended.html.includes('甲 &amp; &lt;乙&gt;'));
  assert.equal(appended.html.replace(/<section>.*?<\/section>/s, ''), old.html);
  assert.equal(old.text, '原收入\n原正文\n原会员');
});

test('SNS picks today in Japan, including the UTC day boundary', async () => {
  const result = await loadSnsBrief(token, new Date('2026-12-20T15:00:00Z'), {
    fetchImpl: response([['2026-12-20', '昨天'], ['2026/12/21', '今天']])
  });
  assert.equal(result.text, '今天');
});

test('no row or empty body is missing, never yesterday’s report', async () => {
  for (const values of [undefined, [], [['2026-12-20', '昨天']], [['2026-12-21', '  ']]]) {
    const result = await loadSnsBrief(token, now, { fetchImpl: response(values) });
    assert.equal(result.status, 'missing');
    assert.equal(result.text, '今天的 SNS 日报还没写');
  }
});

test('OAuth failure, Sheets denial, malformed response and duplicate date use safe fallback', async () => {
  const cases = [
    [async () => { throw new Error('private-token'); }, response([])],
    [token, async () => new Response('private Google error', { status: 403 })],
    [token, async () => new Response('bad json')],
    [token, response('bad shape')],
    [token, response([['2026-12-21', '甲'], ['2026-12-21', '乙']])]
  ];
  for (const [getToken, fetchImpl] of cases) {
    const result = await loadSnsBrief(getToken, now, { fetchImpl });
    assert.deepEqual({ date: result.date, status: result.status, text: result.text }, {
      date: '2026-12-21', status: 'unavailable', text: '今天没读到 SNS 表'
    });
  }
});

test('protected read diagnostics expose only a fixed Google reason code, never its message', async () => {
  const result = await loadSnsBrief(token, now, { fetchImpl: async () => Response.json({
    error: { message: 'private value', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED' }] }
  }, { status: 403 }) });
  assert.equal(result.error, 'sns_http_403:SERVICE_DISABLED');
  assert.ok(!JSON.stringify(result).includes('private value'));
});

test('deadline bounds both hung authentication and hung reads, aborting the request', async () => {
  for (const phase of ['token', 'read']) {
    let signal;
    const result = await loadSnsBrief(async (_, receivedSignal) => {
      signal = receivedSignal;
      return phase === 'token' ? new Promise(() => {}) : 'test-token';
    }, now, { timeoutMs: 10, fetchImpl: async () => new Promise(() => {}) });
    assert.equal(signal.aborted, true);
    assert.equal(result.status, 'unavailable');
  }
});

test('read failure still sends the complete sample once to Wan, with no daily marker write', async () => {
  const sns = await loadSnsBrief(async () => { throw new Error('read denied'); }, now);
  const report = { ...composeYesterdayBrief({ events: [] }, now), sns };
  const original = renderYesterdayBrief(report);
  const originalFetch = globalThis.fetch;
  let count = 0;
  globalThis.fetch = async (url, init) => {
    count++;
    assert.equal(String(url), 'https://api.resend.com/emails');
    const mail = JSON.parse(init.body);
    assert.deepEqual(mail.to, ['aboutokinawa@gmail.com']);
    assert.equal(mail.text, original.text + '\n\nSNS 日报\n今天没读到 SNS 表');
    assert.equal(mail.text, renderDailyBossBrief(report));
    assert.equal(mail.html.replace(/<section><h2[^>]*>SNS 日报<\/h2>.*?<\/section>/s, ''), original.html);
    return Response.json({ id: 'test-sns-sample' });
  };
  try {
    const result = await sendDailyBossBrief({
      RESEND_API_KEY: 'test-only', ALERT_FROM_EMAIL: 'Test <test@example.invalid>',
      ALERT_RECIPIENTS: 'wrong@example.invalid',
      DB: { prepare() { throw new Error('sample must not write marker'); } }
    }, now, { sample: true, report });
    assert.equal(result.sent, true);
    assert.equal(count, 1);
  } finally { globalThis.fetch = originalFetch; }
});
