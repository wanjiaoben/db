import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';

import {
  PATH_CHECK_BASELINES,
  checkPathContract,
  isFastPathCheckFailure,
  shouldSendPathCheckAlert,
  updatePathCheckState,
  stableFingerprint
} from '../src/worker.js';

test('path failures including timeout wait for the fourth consecutive check and reset after recovery', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
  sqlite.exec(schema.match(/CREATE TABLE IF NOT EXISTS path_check_state \([\s\S]*?\n\)/)[0]);
  const DB = {
    prepare(sql) {
      return { bind(...args) { return {
        first: async () => sqlite.prepare(sql).get(...args),
        run: async () => sqlite.prepare(sql).run(...args)
      }; } };
    }
  };
  try {
    for (const [key, status, error, groupFailure] of [
      ['timeout', 0, 'timeout', true],
      ['server', 503, 'status_503', true],
      ['contract', 200, 'missing_text', false]
    ]) {
      const failure = { key, label: key, url: 'https://example.test/', ok: false,
        critical: true, status, error, fingerprint: stableFingerprint(key) };
      for (let count = 1; count <= 4; count++) {
        const state = await updatePathCheckState({ DB }, failure, new Date(Date.UTC(2026, 11, 11, 0, count * 15)), groupFailure);
        assert.equal(state.threshold, 4);
        assert.equal(state.consecutive_failures, count);
        assert.equal(state.should_alert, count === 4, `${key}, failure ${count}`);
      }
      const recovered = await updatePathCheckState({ DB }, { ...failure, ok: true }, new Date('2026-12-11T01:15:00Z'), false);
      assert.equal(recovered.status, 'green');
      assert.equal(recovered.consecutive_failures, 0);
      assert.equal(recovered.should_alert, false);
      const next = await updatePathCheckState({ DB }, failure, new Date('2026-12-11T01:30:00Z'), groupFailure);
      assert.equal(next.consecutive_failures, 1);
      assert.equal(next.should_alert, false);
    }
  } finally { sqlite.close(); }
});

test('path checker baseline covers customer-facing pages and APIs', () => {
  const keys = new Set(PATH_CHECK_BASELINES.map((target) => target.key));
  for (const key of [
    'bjt-mogi-trial',
    'bjt-patto-trial',
    'bjt-patto-bjt-trial',
    'bjt-patto-keigo-trial',
    'bjt-buy',
    'bjt-login',
    'bjt-questions-free',
    'bjt-check-locked',
    'bjt-ebook-catalog',
    'bjt-video-logs-locked',
    'site-snorkel-home',
    'site-kiso-home'
  ]) {
    assert.ok(keys.has(key), `${key} is missing from path checker baseline`);
  }
  assert.equal(PATH_CHECK_BASELINES.filter((target) => target.key.startsWith('site-')).length, 14);
});

test('BJT trial resource probes target trial-only files and keep full banks as reverse probes', () => {
  const byKey = new Map(PATH_CHECK_BASELINES.map((target) => [target.key, target]));
  const resources = [
    ...(byKey.get('bjt-patto-trial')?.resources || []),
    ...(byKey.get('bjt-patto-bjt-trial')?.resources || []),
    ...(byKey.get('bjt-patto-keigo-trial')?.resources || []),
  ];
  const expected = new Map([
    ['https://bjt.nice.okinawa/patto/trial_bank.js', [200]],
    ['https://bjt.nice.okinawa/patto/bjt/trial/trial_bank.js', [200]],
    ['https://bjt.nice.okinawa/patto/keigo/trial/trial_bank.js', [200]],
    ['https://bjt.nice.okinawa/audio/voca/bank01.js', [404]],
    ['https://bjt.nice.okinawa/patto/keigo/keigo_a_bank.js', [404]],
  ]);
  for (const [url, statuses] of expected) {
    const match = resources.find((resource) => resource.url === url);
    assert.ok(match, `${url} is missing from BJT trial path checker resources`);
    assert.deepEqual(match.okStatuses, statuses, `${url} must use the expected status contract`);
  }
  assert.equal(resources.filter((resource) => resource.url === 'https://bjt.nice.okinawa/audio/voca/bank01.js').length, 1);
  assert.equal(resources.filter((resource) => resource.url === 'https://bjt.nice.okinawa/patto/keigo/keigo_a_bank.js').length, 1);
});

test('path checker text contracts catch broken 200 shells', () => {
  assert.deepEqual(
    checkPathContract({ type: 'text_contains', contains: '体验版固定开放 9 题' }, '<main>体验版固定开放 9 题</main>'),
    { ok: true }
  );
  const broken = checkPathContract({ type: 'text_contains', contains: '体验版固定开放 9 题' }, '<main></main>');
  assert.equal(broken.ok, false);
  assert.match(broken.error, /missing_text/);
});

test('BJT home contract follows the current homepage and verifies the purchase destination', () => {
  const target = PATH_CHECK_BASELINES.find((item) => item.key === 'site-bjt-home');
  assert.equal(target.contract.type, 'text_contains_all');
  assert.deepEqual(target.contract.contains, [
    'BJT 考前突击，来这里刷题',
    '900 日元<span>／次</span>',
    '1,900 日元',
    '3,100 日元',
    'href="https://bjt.nice.okinawa/pro/buy/?lang=zh-Hans"',
    '查看 Pro 购买页'
  ]);
  assert.deepEqual(target.resources, [{
    url: 'https://bjt.nice.okinawa/pro/buy/',
    okStatuses: [200]
  }]);
  const liveShape = `
    <title>BJT 考前突击，来这里刷题 · 深耕自留地</title>
    <p>900 日元<span>／次</span></p><strong>3 天 1,900 日元</strong><strong>10 天 3,100 日元</strong>
    <a href="https://bjt.nice.okinawa/pro/buy/?lang=zh-Hans">查看 Pro 购买页</a>`;
  assert.deepEqual(checkPathContract(target.contract, liveShape), { ok: true });
  assert.match(checkPathContract(target.contract, liveShape.replace('900 日元', '')).error, /missing_text:900 日元/);
  assert.match(checkPathContract(target.contract, liveShape.replace('3,100 日元', '')).error, /missing_text:3,100 日元/);
  assert.match(checkPathContract(target.contract, liveShape.replace('pro\/buy', 'missing')).error, /missing_text:href=/);
});

test('japanusedcars home contract uses stable title text case-insensitively', () => {
  const byKey = new Map(PATH_CHECK_BASELINES.map((target) => [target.key, target]));
  const target = byKey.get('site-japanusedcars-home');
  assert.equal(target.contract.contains, 'Okinawa Used Cars');
  assert.equal(target.contract.case_insensitive, true);
  assert.deepEqual(
    checkPathContract(target.contract, '<title>okinawa used cars | export support</title>'),
    { ok: true }
  );
});

test('translation home contract survives language-list changes but rejects a broken 200 shell', () => {
  const target = PATH_CHECK_BASELINES.find((item) => item.key === 'site-translation-home');
  assert.equal(target.contract.contains, '商务文件翻译');
  assert.equal(target.contract.case_insensitive, true);
  for (const languages of ['中日英德', '中日英']) {
    assert.deepEqual(checkPathContract(target.contract,
      `<title>冲绳・${languages}商务文件翻译・法务劳务税务手续预约协调同行翻译</title>`), { ok: true });
  }
  assert.equal(checkPathContract(target.contract, '<main>服务暂不可用</main>').ok, false);
});

test('path checker JSON contracts require fields and exact values', () => {
  const contract = {
    type: 'json_fields',
    fields: ['ok', 'access', 'questions', 'lockedCount'],
    equals: { ok: true, access: 'free' }
  };
  assert.deepEqual(
    checkPathContract(contract, JSON.stringify({ ok: true, access: 'free', questions: [], lockedCount: 80 })),
    { ok: true }
  );
  assert.equal(checkPathContract(contract, JSON.stringify({ ok: true, questions: [] })).ok, false);
  assert.equal(checkPathContract(contract, JSON.stringify({ ok: true, access: 'pro', questions: [], lockedCount: 0 })).ok, false);
});

test('path checker uses fast debounce for group, DNS, and 5xx failures', () => {
  assert.equal(isFastPathCheckFailure([{ status: 500 }], [{}, {}, {}]), true);
  assert.equal(isFastPathCheckFailure([{ status: 0 }], [{}, {}, {}]), true);
  assert.equal(isFastPathCheckFailure([{ status: 403 }, { status: 404 }], [{}, {}, {}, {}]), true);
  assert.equal(isFastPathCheckFailure([{ status: 403 }], [{}, {}, {}, {}, {}]), false);
});

test('path checker fingerprints are stable and compact', () => {
  const one = stableFingerprint('bjt-mogi-trial|missing_text');
  const two = stableFingerprint('bjt-mogi-trial|missing_text');
  const three = stableFingerprint('bjt-mogi-trial|status_500');
  assert.equal(one, two);
  assert.notEqual(one, three);
  assert.match(one, /^[0-9a-f]{8}$/);
});

test('path checker alert escalation repeats unresolved red lights daily', () => {
  const now = new Date('2026-08-16T12:00:00.000Z');
  const result = { ok: false, critical: true, fingerprint: 'deadbeef' };
  const previous = {
    fingerprint: 'deadbeef',
    last_ok_at: '2026-08-15T11:00:00.000Z',
    last_alert_at: '2026-08-15T11:30:00.000Z'
  };

  assert.equal(shouldSendPathCheckAlert({
    result,
    previous,
    consecutiveFailures: 100,
    threshold: 3,
    now
  }), true);
});

test('path checker alert escalation keeps same-fingerprint red lights quiet inside daily window', () => {
  const now = new Date('2026-08-16T12:00:00.000Z');
  const result = { ok: false, critical: true, fingerprint: 'deadbeef' };
  assert.equal(shouldSendPathCheckAlert({
    result,
    previous: {
      fingerprint: 'deadbeef',
      last_ok_at: '2026-08-15T11:00:00.000Z',
      last_alert_at: '2026-08-16T01:00:00.000Z'
    },
    consecutiveFailures: 100,
    threshold: 3,
    now
  }), false);
  assert.equal(shouldSendPathCheckAlert({
    result,
    previous: {
      fingerprint: 'deadbeef',
      last_ok_at: '2026-08-16T06:00:00.000Z',
      last_alert_at: '2026-08-15T11:00:00.000Z'
    },
    consecutiveFailures: 10,
    threshold: 3,
    now
  }), false);
});

test('path checker test hooks do not send dashboard self-check email', () => {
  const source = readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8');
  const wrangler = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const previewCronBlock = source.slice(
    source.indexOf('cron === PATH_CHECK_PREVIEW_TEST_EMAIL_CRON'),
    source.indexOf('cron === PATH_CHECK_CRON')
  );
  assert.match(previewCronBlock, /sendPathCheckTestAlert\(env\)/);
  assert.doesNotMatch(previewCronBlock, /sendManualTestAlert\(env\)/);

  const monthlyFunction = source.slice(
    source.indexOf('async function sendMonthlyAlertChannelSelfCheck'),
    source.indexOf('export function collectAlertItems')
  );
  assert.doesNotMatch(monthlyFunction, /sendAlertEmail\(/);
  assert.match(monthlyFunction, /no_email: true/);
  assert.match(source, /pathCheckAlertsEnabled\(env\)/);
  assert.match(source, /dashboardAlertsEnabled\(env\)/);
  assert.match(wrangler, /PATH_CHECK_ALERTS_ENABLED = "1"/);
  assert.match(wrangler, /DASHBOARD_ALERTS_ENABLED = "1"/);
  assert.match(wrangler, /\[env\.preview\.vars\][\s\S]*PATH_CHECK_ALERTS_ENABLED = "0"/);
  assert.match(wrangler, /\[env\.preview\.vars\][\s\S]*DASHBOARD_ALERTS_ENABLED = "0"/);
});
