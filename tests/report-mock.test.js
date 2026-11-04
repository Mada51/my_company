'use strict';
// 갭 분석 2순위: 완료 보고 카드, 완료 처리·취소, 승인 코멘트, 반려 사유로 다시 계획
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('../server/index');
const { MockRunner } = require('../server/runner');
const { makeRoot, waitFor } = require('./helpers');

class RecordingRunner extends MockRunner {
  constructor(o) {
    super(o);
    this.calls = [];
  }
  start(opts) {
    this.calls.push({ role: path.basename(opts.cwd), prompt: opts.prompt });
    return super.start(opts);
  }
}

async function boot() {
  const env = makeRoot();
  const runner = new RecordingRunner({ delayMs: 3 });
  const app = createServer({ root: env.root, mock: true, runner });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  await call('PUT', '/api/settings', { projectRoot: env.workspace });
  await call('POST', '/api/projects', { name: '데모', refPath: env.ref });
  return { env, runner, app, call, close: async () => { app.agents.stopAll(); await new Promise((r) => app.server.close(r)); } };
}

const status = (app, id, st) => () => app.company.task(id).status === st;
const summary = async (call, id) => (await call('GET', '/api/tasks')).data.find((t) => t.id === id);

test('완료 보고·승인 코멘트·완료 처리 (MOCK)', async (t) => {
  const s = await boot();
  const { app, call, runner } = s;
  t.after(s.close);

  await t.test('승인 코멘트가 개발 지시문에 들어가고 승인 기록에 남음 → 완료 보고 카드', async () => {
    const id = (await call('POST', '/api/chat', { text: '[단순] 버튼 문구 바꿔줘', newTask: true })).data.taskId;
    await waitFor(status(app, id, 'waiting_approval'));
    const r = await call('POST', `/api/tasks/${id}/approve`, { comment: '문구는 해요체로' });
    assert.strictEqual(r.status, 200);
    await waitFor(status(app, id, 'done'));
    const dev = runner.calls.find((c) => c.role === 'developer' && c.prompt.includes(id));
    assert.match(dev.prompt, /승인 코멘트\(꼭 반영\): 문구는 해요체로/);
    const rep = runner.calls.filter((c) => c.role === 'pm' && c.prompt.includes(id)).pop();
    assert.match(rep.prompt, /승인 코멘트 \(대표 지시이므로 따른 것은 정상\): 문구는 해요체로/, '보고 단계도 승인 코멘트를 앎');
    assert.ok(app.store.state.messages.some((m) => m.taskId === id && m.kind === '승인' && /코멘트: 문구는 해요체로/.test(m.text)));
    const sm = await summary(call, id);
    assert.deepStrictEqual(sm.approvals.map((a) => [a.state, a.comment]), [['approved', '문구는 해요체로']]);
    assert.strictEqual(sm.reportSeen, false, '완료 보고 카드가 뜰 상태');
    assert.strictEqual((await call('POST', `/api/tasks/${id}/report-seen`)).status, 200);
    assert.strictEqual((await summary(call, id)).reportSeen, true);
  });

  await t.test('반려 사유가 있으면 총괄이 사유를 반영해 다시 계획하고 승인을 다시 요청', async () => {
    const id = (await call('POST', '/api/chat', { text: '[단순] 로그 형식 바꿔줘', newTask: true })).data.taskId;
    await waitFor(status(app, id, 'waiting_approval'));
    const before = runner.calls.filter((c) => c.role === 'pm' && c.prompt.includes(id)).length;
    const r = await call('POST', `/api/tasks/${id}/reject`, { reason: 'calc.js는 건드리지 말 것' });
    assert.strictEqual(r.status, 200);
    await waitFor(() => app.company.task(id).status === 'waiting_approval' && app.company.task(id).approvals.length === 2, { label: '다시 승인 요청' });
    const plans = runner.calls.filter((c) => c.role === 'pm' && c.prompt.includes(id));
    assert.strictEqual(plans.length, before + 1, '총괄이 계획을 다시 세움');
    assert.match(plans[plans.length - 1].prompt, /\[승인 반려\] calc\.js는 건드리지 말 것/);
    assert.match(plans[plans.length - 1].prompt, /반려 사유를 꼭 반영/);
    assert.ok(!runner.calls.some((c) => c.role === 'developer' && c.prompt.includes(id)), '반려된 동안 개발은 시작 안 함');
    const sm = await summary(call, id);
    assert.deepStrictEqual(sm.approvals.map((a) => [a.state, a.comment]), [['rejected', 'calc.js는 건드리지 말 것'], [null, '']]);
    // 사유 없이 반려하면 취소
    await call('POST', `/api/tasks/${id}/reject`, {});
    assert.strictEqual(app.company.task(id).status, 'cancelled');
  });

  await t.test('반려로 다시 계획하는 횟수는 상한을 넘으면 대표 판단', async () => {
    await call('PUT', '/api/settings', { testRetries: 1 });
    const id = (await call('POST', '/api/chat', { text: '[단순] 또 바꿔줘', newTask: true })).data.taskId;
    await waitFor(status(app, id, 'waiting_approval'));
    await call('POST', `/api/tasks/${id}/reject`, { reason: '하나' });
    await waitFor(() => app.company.task(id).status === 'waiting_approval' && app.company.task(id).approvals.length === 2);
    await call('POST', `/api/tasks/${id}/reject`, { reason: '둘' });
    assert.strictEqual(app.company.task(id).status, 'needs_decision');
    assert.match(app.company.task(id).decision.reason, /승인 반려 2번째/);
    await call('PUT', '/api/settings', { testRetries: 3 });
  });

  await t.test('완료 처리: 멈춘 업무를 마지막 결과로 끝내고 완료 보고 카드를 띄움', async () => {
    const id = (await call('POST', '/api/chat', { text: '[위험] [테스트실패] 고쳐줘', newTask: true })).data.taskId;
    await waitFor(status(app, id, 'waiting_approval'));
    await call('POST', `/api/tasks/${id}/approve`, {});
    await waitFor(status(app, id, 'needs_decision'), { timeout: 20000, label: '테스트 실패로 판단 필요' });
    const r = await call('POST', `/api/tasks/${id}/complete`);
    assert.strictEqual(r.status, 200);
    const sm = await summary(call, id);
    assert.deepStrictEqual([sm.status, sm.manualComplete, sm.reportSeen], ['done', true, false]);
    const report = fs.readFileSync(path.join(app.paths.shared, sm.reportPath), 'utf8');
    assert.match(report, /직접 완료 처리함/);
    assert.match(report, /\(MOCK\) 1개 실패/, '마지막 담당 결과로 보고서');
    assert.strictEqual((await call('POST', `/api/tasks/${id}/complete`)).status, 409, '이미 끝난 업무');
  });

  await t.test('실행 중에 완료 처리·취소하면 실행을 멈추고 상태가 덮어써지지 않음', async () => {
    runner.delayMs = 150;
    const a = (await call('POST', '/api/chat', { text: '[조사] 오래 걸리는 조사', newTask: true })).data.taskId;
    await waitFor(() => (app.company.task(a).current || {}).role === 'analyst');
    await call('POST', `/api/tasks/${a}/complete`);
    await waitFor(() => !app.company.running, { label: '실행 멈춤' });
    assert.strictEqual(app.company.task(a).status, 'done');

    const b = (await call('POST', '/api/chat', { text: '[조사] 취소할 조사', newTask: true })).data.taskId;
    await waitFor(() => (app.company.task(b).current || {}).role === 'analyst');
    assert.strictEqual((await call('POST', `/api/tasks/${b}/cancel`)).status, 200);
    await waitFor(() => !app.company.running);
    assert.strictEqual(app.company.task(b).status, 'cancelled');
    assert.strictEqual((await call('POST', `/api/tasks/${b}/cancel`)).status, 409);
    runner.delayMs = 3;
  });

  await t.test('끝난 업무의 쪽지는 다른 업무 지시문에 섞이지 않음', async () => {
    const a = (await call('POST', '/api/chat', { text: '[단순] [쪽지] 고쳐줘', newTask: true })).data.taskId;
    await waitFor(status(app, a, 'waiting_approval'));
    // 개발이 테스트에게 쪽지를 남기지만 테스트 단계가 없는 업무 → 끝날 때 버려져야 함
    await call('POST', `/api/tasks/${a}/approve`, {});
    await waitFor(status(app, a, 'done'));
    assert.strictEqual((app.store.state.inbox.tester || []).length, 0);
    assert.ok(app.store.recentEvents((e) => e.type === 'inbox_dropped' && e.taskId === a, 1).length);
    const b = (await call('POST', '/api/chat', { text: '[위험] 다른 업무', newTask: true })).data.taskId;
    await waitFor(status(app, b, 'waiting_approval'));
    await call('POST', `/api/tasks/${b}/approve`, {});
    await waitFor(status(app, b, 'done'));
    const tc = runner.calls.find((c) => c.role === 'tester' && c.prompt.includes(b));
    assert.doesNotMatch(tc.prompt, /calc\.js 바꿨어/);
  });
});
