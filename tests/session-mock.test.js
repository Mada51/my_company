'use strict';
// 토큰 절약 (갭 분석 1순위): 업무별 대화 분리, 대화 길이 한도, MCP 정의 제외, 이어갈 대화가 없을 때 새 대화로 재시도
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../server/index');
const { MockRunner, ClaudeRunner } = require('../server/runner');
const { makeRoot, waitFor } = require('./helpers');

// 직원에게 간 실행을 기록하는 MOCK. 'gone' 세션을 이어가려 하면 "대화 없음"으로 끝난다
class SessionRunner extends MockRunner {
  constructor(o) {
    super(o);
    this.calls = [];
  }
  start(opts) {
    this.calls.push({ role: path.basename(opts.cwd), prompt: opts.prompt, sessionId: opts.sessionId || null });
    if (opts.sessionId === 'gone') {
      const run = super.start({ ...opts, sessionId: null });
      run.done = run.done.then(() => ({ ok: false, text: '', sessionId: 'gone', tokens: 0, costUsd: 0, steps: 0, stopped: null,
        error: 'No conversation found with session ID: gone', mock: true, ctx: 0, sessionMissing: true }));
      return run;
    }
    return super.start(opts);
  }
}

async function boot() {
  const env = makeRoot();
  const runner = new SessionRunner({ delayMs: 3 });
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

const done = (app, id) => () => app.company.task(id).status === 'done';
const callsFor = (runner, role, taskId) => runner.calls.filter((c) => c.role === role && c.prompt.includes(taskId));

test('토큰 절약 (MOCK)', async (t) => {
  const s = await boot();
  const { app, call, runner } = s;
  t.after(s.close);

  await t.test('업무마다 새 대화, 같은 업무 안(되돌림·판정 재질문)은 같은 대화를 이어감', async () => {
    const a = (await call('POST', '/api/chat', { text: '[조사] [검토] [반려1] 첫 업무', newTask: true })).data.taskId;
    await waitFor(done(app, a), { label: '첫 업무' });
    const first = callsFor(runner, 'analyst', a);
    assert.strictEqual(first.length, 2, '기획 → 반려 → 기획 다시');
    assert.strictEqual(first[0].sessionId, null, '첫 실행은 새 대화');
    assert.ok(first[1].sessionId && first[1].sessionId.startsWith('mock-'), '되돌림은 같은 업무 대화를 이어감');

    const b = (await call('POST', '/api/chat', { text: '[조사] 둘째 업무', newTask: true })).data.taskId;
    await waitFor(done(app, b), { label: '둘째 업무' });
    assert.strictEqual(callsFor(runner, 'analyst', b)[0].sessionId, null, '다른 업무의 대화를 읽지 않음');
    const sessions = app.store.staff('analyst').sessions;
    assert.ok(sessions[a] && sessions[b] && sessions[a].id !== sessions[b].id, '업무별로 따로 보관');

    // 빠른 작업은 빠른 작업끼리 이어감
    await call('POST', '/api/chat', { text: '@기획 하나' });
    await waitFor(() => !app.agents.isBusy('analyst') && app.store.staff('analyst').sessions.quick);
    await call('POST', '/api/chat', { text: '@기획 둘' });
    await waitFor(() => runner.calls.filter((c) => c.role === 'analyst' && c.prompt.includes('[빠른 작업]')).length === 2);
    const q = runner.calls.filter((c) => c.role === 'analyst' && c.prompt.includes('[빠른 작업]'));
    assert.strictEqual(q[1].sessionId, sessions.quick.id);
    await waitFor(() => !app.agents.isBusy('analyst'));
  });

  await t.test('대화 길이 한도를 넘으면 새 대화로 시작하고 기록을 남김', async () => {
    await call('PUT', '/api/settings', { maxContextK: 20 });
    runner.ctx = 25000; // 직전 호출이 읽은 대화 길이
    await call('POST', '/api/chat', { text: '@기획 길어진 대화' });
    await waitFor(() => !app.agents.isBusy('analyst') && app.store.staff('analyst').sessions.quick.ctx === 25000);
    const before = runner.calls.length;
    await call('POST', '/api/chat', { text: '@기획 다음 질문' });
    await waitFor(() => runner.calls.length > before && !app.agents.isBusy('analyst'));
    assert.strictEqual(runner.calls[before].sessionId, null, '한도를 넘은 대화는 이어가지 않음');
    const ev = app.store.recentEvents((e) => e.type === 'session_reset' && e.reason === 'overflow', 5);
    assert.strictEqual(ev.length, 1);
    assert.deepStrictEqual([ev[0].ctx, ev[0].limit], [25000, 20000]);
    runner.ctx = 0;
    await call('PUT', '/api/settings', { maxContextK: 150 });
  });

  await t.test('업무별 대화를 끄면 예전처럼 직원당 대화 하나', async () => {
    await call('PUT', '/api/settings', { sessionPerTask: false });
    const a = (await call('POST', '/api/chat', { text: '[조사] 셋째', newTask: true })).data.taskId;
    await waitFor(done(app, a));
    const b = (await call('POST', '/api/chat', { text: '[조사] 넷째', newTask: true })).data.taskId;
    await waitFor(done(app, b));
    const [ca] = callsFor(runner, 'analyst', a);
    const [cb] = callsFor(runner, 'analyst', b);
    assert.ok(cb.sessionId, '이어감');
    assert.strictEqual(cb.sessionId, app.store.staff('analyst').sessions.all.id);
    assert.ok(ca.sessionId === null || ca.sessionId === cb.sessionId);
    await call('PUT', '/api/settings', { sessionPerTask: true });
  });

  await t.test('업무 대화는 직원마다 최근 6개만 보관', async () => {
    for (let i = 0; i < 7; i++) {
      const id = (await call('POST', '/api/chat', { text: `[조사] 보관 ${i}`, newTask: true })).data.taskId;
      await waitFor(done(app, id));
    }
    assert.strictEqual(Object.keys(app.store.staff('analyst').sessions).length, 6);
  });

  await t.test('이어갈 대화가 없으면(계정 변경 등) 새 대화로 한 번 더 하고 오류로 보이지 않음', async () => {
    app.store.staff('tester').sessions = { quick: { id: 'gone', ctx: 0, at: new Date().toISOString() } };
    const n = app.store.state.messages.length;
    await call('POST', '/api/chat', { text: '@테스트 테스트 돌려봐' });
    await waitFor(() => app.store.state.messages.slice(n).some((m) => m.from === 'tester'), { label: '테스트 답' });
    const c = runner.calls.filter((x) => x.role === 'tester');
    assert.deepStrictEqual(c.slice(-2).map((x) => x.sessionId), ['gone', null]);
    const reply = app.store.state.messages.slice(n).find((m) => m.from === 'tester');
    assert.doesNotMatch(reply.text, /오류/);
    assert.notStrictEqual(app.store.staff('tester').sessions.quick.id, 'gone');
    const runs = app.store.recentEvents((e) => e.type === 'run_done' && e.role === 'tester', 2);
    assert.deepStrictEqual(runs.map((e) => e.retrying), [true, false]);
    assert.strictEqual(app.store.recentEvents((e) => e.type === 'session_reset' && e.reason === 'missing', 5).length, 1);
  });

  await t.test('기억 초기화는 업무 대화도 모두 지움', async () => {
    assert.strictEqual((await call('POST', '/api/agents/analyst/reset-memory')).status, 200);
    assert.strictEqual(app.store.staff('analyst').sessions, undefined);
  });
});

test('실제 실행기: MCP 정의 제외 옵션, 대화 길이, "대화 없음" 감지', { skip: process.platform === 'win32' }, async () => {
  // 받은 인자를 돌려주는 가짜 claude. --resume 이면 "대화 없음"으로 끝난다
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-claude-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes('--resume')) { process.stderr.write('No conversation found with session ID: x\\n'); process.exit(1); }
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
out({ type: 'system', subtype: 'init', session_id: 's1', model: 'fake' });
out({ type: 'assistant', message: { id: 'm1', usage: { input_tokens: 5, cache_read_input_tokens: 30000, cache_creation_input_tokens: 2000, output_tokens: 9 }, content: [{ type: 'text', text: 'hi' }] } });
out({ type: 'result', result: JSON.stringify(args), session_id: 's1', total_cost_usd: 0, usage: { input_tokens: 5, output_tokens: 9 } });
`);
  fs.chmodSync(bin, 0o755);
  const runner = new ClaudeRunner({ claudeBin: bin });
  const ok = await runner.start({ prompt: 'x', cwd: dir, model: 'sonnet' }).done;
  const args = JSON.parse(ok.text);
  assert.ok(args.includes('--strict-mcp-config'), 'MCP 정의 제외');
  assert.ok(args.includes('--disable-slash-commands'));
  assert.strictEqual(ok.ctx, 32005, '직전 호출이 읽은 대화 길이');
  assert.strictEqual(ok.sessionMissing, false);
  const miss = await runner.start({ prompt: 'x', cwd: dir, model: 'sonnet', sessionId: 'x' }).done;
  assert.strictEqual(miss.sessionMissing, true);
});
