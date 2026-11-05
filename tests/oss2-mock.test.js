'use strict';
// 오픈소스 비교 2순위 (docs/oss-comparison.md): E 하루 사용 상한, F 대화 길이 게이지, G 결과물 보관함
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('../server/index');
const { MockRunner } = require('../server/runner');
const { makeRoot, waitFor } = require('./helpers');

// 실행마다 토큰 1000개를 쓴 것으로 친다
class TokenRunner extends MockRunner {
  start(opts) {
    const run = super.start(opts);
    run.done = run.done.then((r) => ({ ...r, tokens: 1000, costUsd: 0.01 }));
    return run;
  }
}

async function boot() {
  const env = makeRoot();
  const runner = new TokenRunner({ delayMs: 3 });
  const app = createServer({ root: env.root, mock: true, runner });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  await call('PUT', '/api/settings', { projectRoot: env.workspace });
  const proj = (await call('POST', '/api/projects', { name: '데모', refPath: env.ref })).data;
  return { env, runner, app, call, proj, close: async () => { app.agents.stopAll(); await new Promise((r) => app.server.close(r)); } };
}

const status = (app, id, st) => () => app.company.task(id).status === st;

test('E 하루 사용 상한 (MOCK)', async (t) => {
  const s = await boot();
  t.after(s.close);
  const { app, call } = s;

  await t.test('값 검사: 음수·소수 토큰은 거절, 0이면 끔', async () => {
    assert.strictEqual((await call('PUT', '/api/settings', { dailyLimit: { tokens: -1 } })).status, 400);
    assert.strictEqual((await call('PUT', '/api/settings', { dailyLimit: { tokens: 1.5 } })).status, 400);
    assert.strictEqual((await call('PUT', '/api/settings', { dailyLimit: { costUsd: -2 } })).status, 400);
    const r = await call('PUT', '/api/settings', { dailyLimit: { tokens: 0, costUsd: 0 } });
    assert.deepStrictEqual(r.data.dailyLimit, { tokens: 0, costUsd: 0 });
  });

  await t.test('상한에 닿으면 다음 단계를 시작하지 않고 대표 판단 → 상한을 올리고 이어서 진행', async () => {
    await call('PUT', '/api/settings', { dailyLimit: { tokens: 1500, costUsd: 0 } });
    const id = (await call('POST', '/api/chat', { text: '[조사] 상한 확인', newTask: true })).data.taskId;
    await waitFor(status(app, id, 'needs_decision'));
    const tk = app.company.task(id);
    assert.match(tk.decision.reason, /오늘 사용 토큰\(2,000\)이 하루 상한\(1,500\)에 닿음/);
    assert.strictEqual(tk.stages[tk.stageIndex].kind, 'report', '계획·기획까지 하고 보고 전에 멈춤');
    assert.strictEqual((await call('GET', '/api/state')).data.dailyLimit.tokens, 1500, '화면에 상한을 줌');

    // 빠른 작업도 실행하지 않음, 놀이 대사도 끔
    const before = app.store.state.usage[Object.keys(app.store.state.usage)[0]].runs;
    await call('POST', '/api/chat', { text: '@기획 한 줄 요약' });
    const reply = await waitFor(() => app.store.state.messages.find((m) => m.from === 'analyst' && m.kind === '빠른 작업'));
    assert.match(reply.text, /^\(서버\) 오늘 사용 토큰.*실행하지 않음/);
    assert.deepStrictEqual((await call('POST', '/api/fun', { kind: 'book', role: 'analyst' })).data, { lines: null, off: true });
    assert.strictEqual(app.store.state.usage[Object.keys(app.store.state.usage)[0]].runs, before, '실행 없음');

    await call('PUT', '/api/settings', { dailyLimit: { tokens: 0, costUsd: 0.05 } });
    await call('POST', `/api/tasks/${id}/resume`);
    await waitFor(status(app, id, 'done'));
  });

  await t.test('금액 상한', async () => {
    const id = (await call('POST', '/api/chat', { text: '[조사] 금액', newTask: true })).data.taskId;
    await waitFor(status(app, id, 'needs_decision'));
    assert.match(app.company.task(id).decision.reason, /오늘 사용 금액\(\$0\.0[5-9]\)이 하루 상한\(\$0\.05\)에 닿음/);
    await call('PUT', '/api/settings', { dailyLimit: { tokens: 0, costUsd: 0 } });
  });
});

test('F 대화 길이 게이지·G 결과물 보관함 (MOCK)', async (t) => {
  const s = await boot();
  t.after(s.close);
  const { app, call, runner, proj } = s;

  let id;
  await t.test('F: 직원마다 마지막 업무 대화의 길이를 알려줌', async () => {
    runner.ctx = 42000;
    id = (await call('POST', '/api/chat', { text: '[조사] 길이', newTask: true })).data.taskId;
    await waitFor(status(app, id, 'done'));
    const st = (await call('GET', '/api/state')).data;
    const a = st.staff.find((x) => x.id === 'analyst');
    assert.deepStrictEqual([a.ctx.key, a.ctx.tokens], [id, 42000]);
    assert.strictEqual(st.maxContextK, 150);
    assert.strictEqual(st.staff.find((x) => x.id === 'tester').ctx, null, '실행한 적 없으면 없음');
  });

  await t.test('G: 프로젝트 산출물을 업무별로, 최근 수정순으로', async () => {
    const dir = path.join(app.paths.shared, proj.id, id);
    fs.writeFileSync(path.join(dir, 'analyst-result.md'), '# 조사 결과\n');
    fs.mkdirSync(path.join(app.paths.shared, proj.id, 'quick'), { recursive: true });
    fs.writeFileSync(path.join(app.paths.shared, proj.id, 'quick', 'note.txt'), 'x');
    fs.writeFileSync(path.join(app.paths.shared, proj.id, '.hidden'), 'x');
    const r = await call('GET', `/api/projects/${proj.id}/files`);
    assert.strictEqual(r.status, 200);
    const rels = r.data.files.map((f) => f.rel);
    assert.ok(rels.includes(`${proj.id}/${id}/report.md`));
    assert.ok(rels.includes(`${proj.id}/${id}/analyst-result.md`));
    assert.ok(!rels.some((x) => x.endsWith('.hidden')), '숨김 파일 제외');
    assert.deepStrictEqual(r.data.files.find((f) => f.name === 'note.txt').group, 'quick');
    assert.strictEqual(r.data.files.find((f) => f.name === 'report.md').group, id);
    assert.strictEqual(r.data.titles[id], app.company.task(id).title);
    const times = r.data.files.map((f) => f.mtime);
    assert.deepStrictEqual(times, [...times].sort().reverse());
    // 목록의 경로로 파일을 열 수 있음
    const res = await fetch(`http://127.0.0.1:${app.server.address().port}/api/file?path=${encodeURIComponent(`${proj.id}/${id}/analyst-result.md`)}`);
    assert.strictEqual(await res.text(), '# 조사 결과\n');
    assert.strictEqual((await call('GET', '/api/projects/P-9999/files')).status, 404);
  });
});
