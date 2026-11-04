'use strict';
// 오픈소스 비교 1순위 (docs/oss-comparison.md): A 변경 기록·되돌리기, B 사용 한도 대기, C 알림 설정, D 프로젝트 메모
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createServer } = require('../server/index');
const { MockRunner, detectLimit } = require('../server/runner');
const { makeRoot, waitFor } = require('./helpers');

// 개발 실행 때 hook(opts)으로 참고 경로 파일을 바꾸고, limits에 넣은 결과로 사용 한도를 흉내 낸다
class FakeRunner extends MockRunner {
  constructor(o) {
    super(o);
    this.calls = [];
    this.onDeveloper = null;
    this.limits = []; // 다음 개발 실행들이 돌려줄 한도 결과 { limitResetAt }
  }
  start(opts) {
    const role = path.basename(opts.cwd);
    this.calls.push({ role, prompt: opts.prompt });
    const run = super.start(opts);
    if (role === 'developer' && this.limits.length) {
      const lim = this.limits.shift();
      run.done = run.done.then((r) => ({ ...r, ok: false, text: '', error: "You've hit your limit · resets 3pm", limited: true, limitResetAt: lim.limitResetAt }));
    } else if (role === 'developer' && this.onDeveloper) {
      run.done = run.done.then((r) => (this.onDeveloper(opts), r));
    }
    return run;
  }
}

const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...a], { cwd, encoding: 'utf8' });

async function boot() {
  const env = makeRoot();
  const runner = new FakeRunner({ delayMs: 3 });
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
const summary = async (call, id) => (await call('GET', '/api/tasks')).data.find((t) => t.id === id);

async function simpleTask(s, text) {
  const id = (await s.call('POST', '/api/chat', { text, newTask: true })).data.taskId;
  await waitFor(status(s.app, id, 'waiting_approval'));
  await s.call('POST', `/api/tasks/${id}/approve`, {});
  return id;
}

test('D 프로젝트 메모 (MOCK)', async (t) => {
  const s = await boot();
  t.after(s.close);
  const { app, call, runner, proj } = s;

  await t.test('소개·메모를 저장하고 상한을 넘으면 오래된 줄부터 지움', async () => {
    const long = Array.from({ length: 200 }, (_, i) => `- 줄 ${i} ${'가'.repeat(20)}`).join('\n');
    const r = await call('PUT', `/api/projects/${proj.id}`, { intro: '계산기 앱. calc.js는 공개 API라 이름을 바꾸지 말 것', memo: long });
    assert.strictEqual(r.status, 200);
    assert.ok(r.data.memo.length <= 3000);
    assert.ok(!r.data.memo.includes('줄 0 '), '오래된 줄이 지워짐');
    assert.ok(r.data.memo.includes('줄 199 '));
    await call('PUT', `/api/projects/${proj.id}`, { memo: '- 빌드는 없음' });
  });

  await t.test('보고의 "알아둘 것"이 메모에 붙고, 다음 업무 지시문마다 소개·메모가 들어감', async () => {
    const a = (await call('POST', '/api/chat', { text: '[조사] [메모] 구조 파악', newTask: true })).data.taskId;
    await waitFor(status(app, a, 'done'));
    const p = app.company.project(proj.id);
    assert.match(p.memo, /^- 빌드는 없음\n- 테스트는 node --test로 돌림 \(T-\d+\)\n- calc\.js가 계산 담당 \(T-\d+\)$/);
    const rep = app.store.state.messages.filter((m) => m.taskId === a && m.from === 'pm' && m.to === 'ceo' && m.kind === '보고').pop();
    assert.doesNotMatch(rep.text, /알아둘 것/, '대표에게 가는 보고 본문에서는 뺌');
    assert.ok(app.store.state.messages.some((m) => m.taskId === a && /프로젝트 메모에 추가함/.test(m.text)));
    const reportPrompt = runner.calls.filter((c) => c.role === 'pm' && c.prompt.includes(a)).pop().prompt;
    assert.match(reportPrompt, /알아둘 것: <한 줄>/);

    // 같은 내용은 다시 붙지 않음
    const b = (await call('POST', '/api/chat', { text: '[조사] [메모] 다시 파악', newTask: true })).data.taskId;
    await waitFor(status(app, b, 'done'));
    assert.strictEqual(app.company.project(proj.id).memo.split('\n').length, 3);
    for (const c of runner.calls.filter((x) => x.prompt.includes(`[업무 ${b}]`))) {
      assert.match(c.prompt, /프로젝트 소개 \(.+님 작성\): 계산기 앱/, `${c.role} 지시문에 소개`);
      assert.match(c.prompt, /프로젝트 메모 \(지난 업무에서 알게 된 것/, `${c.role} 지시문에 메모`);
    }
  });

  await t.test('빠른 작업 지시문에도 소개·메모', async () => {
    await call('POST', '/api/chat', { text: '@기획 한 줄 요약' });
    await waitFor(() => runner.calls.some((c) => c.prompt.startsWith('[빠른 작업]')));
    assert.match(runner.calls.find((c) => c.prompt.startsWith('[빠른 작업]')).prompt, /프로젝트 메모/);
  });
});

test('A 변경 기록·되돌리기 (MOCK)', async (t) => {
  const s = await boot();
  t.after(s.close);
  const { app, call, runner, env } = s;
  const ref = env.ref;
  const read = (f) => fs.readFileSync(path.join(ref, f), 'utf8');

  await t.test('git 저장소가 아니면 기록 없음으로 표시', async () => {
    const id = await simpleTask(s, '[단순] 고쳐줘');
    await waitFor(status(app, id, 'done'));
    assert.deepStrictEqual((await summary(call, id)).changes, { available: false, reason: '참고 경로가 git 저장소가 아님' });
  });

  git(ref, 'init', '-q');
  fs.writeFileSync(path.join(ref, 'calc.js'), 'module.exports = (a, b) => a + b;\n');
  fs.writeFileSync(path.join(ref, 'old.txt'), '지울 파일\n');
  git(ref, 'add', '-A');
  git(ref, 'commit', '-q', '-m', 'init');
  // 대표가 커밋하지 않은 변경은 기준에 들어가고, 되돌려도 남아야 함
  fs.writeFileSync(path.join(ref, 'notes.md'), '대표 메모\n');

  let id;
  await t.test('개발이 바꾼 파일만 기록하고 보고 지시문에 서버 기준 목록을 줌', async () => {
    runner.onDeveloper = () => {
      fs.writeFileSync(path.join(ref, 'calc.js'), 'module.exports = (a, b) => Number(a) + Number(b);\n');
      fs.writeFileSync(path.join(ref, 'calc.test.js'), 'test\n');
      fs.rmSync(path.join(ref, 'old.txt'));
    };
    id = await simpleTask(s, '[단순] 숫자 변환 넣어줘');
    await waitFor(status(app, id, 'done'));
    runner.onDeveloper = null;
    const ch = (await summary(call, id)).changes;
    assert.strictEqual(ch.available, true);
    assert.deepStrictEqual(ch.files, [{ status: 'M', path: 'calc.js' }, { status: 'A', path: 'calc.test.js' }, { status: 'D', path: 'old.txt' }]);
    assert.ok(fs.existsSync(path.join(app.paths.shared, ch.patchPath)));
    const rep = runner.calls.filter((c) => c.role === 'pm' && c.prompt.includes(id)).pop().prompt;
    assert.match(rep, /서버가 git으로 확인한 바뀐 파일 \(변경 파일 목록은 이것 기준으로\): M calc\.js, A calc\.test\.js, D old\.txt/);
    const detail = (await call('GET', `/api/tasks/${id}`)).data;
    assert.match(detail.patch, /\+module\.exports = \(a, b\) => Number\(a\)/);
    assert.strictEqual(git(ref, 'status', '--porcelain').includes('calc.js'), true, '실제 index·커밋은 그대로');
    assert.strictEqual(git(ref, 'log', '--oneline').trim().split('\n').length, 1);
  });

  await t.test('되돌리기: 개발 전으로 돌아가고 대표의 변경은 남음. 두 번은 안 됨', async () => {
    const r = await call('POST', `/api/tasks/${id}/undo`);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(read('calc.js'), 'module.exports = (a, b) => a + b;\n');
    assert.ok(!fs.existsSync(path.join(ref, 'calc.test.js')));
    assert.strictEqual(read('old.txt'), '지울 파일\n');
    assert.strictEqual(read('notes.md'), '대표 메모\n');
    assert.ok(r.data.changes.undoneAt);
    assert.strictEqual((await call('POST', `/api/tasks/${id}/undo`)).status, 409);
  });

  await t.test('그 뒤에 같은 곳이 바뀌었으면 아무것도 바꾸지 않고 거부', async () => {
    runner.onDeveloper = () => fs.writeFileSync(path.join(ref, 'calc.js'), 'module.exports = (a, b) => a - b;\n');
    const b = await simpleTask(s, '[단순] 빼기로');
    await waitFor(status(app, b, 'done'));
    runner.onDeveloper = null;
    fs.writeFileSync(path.join(ref, 'calc.js'), 'module.exports = (a, b) => a * b;\n'); // 대표가 직접 또 고침
    const r = await call('POST', `/api/tasks/${b}/undo`);
    assert.strictEqual(r.status, 409);
    assert.match(r.data.error, /그 뒤에 바뀐 내용과 겹쳐/);
    assert.strictEqual(read('calc.js'), 'module.exports = (a, b) => a * b;\n');
  });

  await t.test('테스트 실패로 개발을 다시 해도 처음 기준에서 누적', async () => {
    let n = 0;
    runner.onDeveloper = () => fs.writeFileSync(path.join(ref, `step${++n}.txt`), `${n}\n`);
    const c = (await call('POST', '/api/chat', { text: '[위험] [테스트실패] 두 번 고쳐', newTask: true })).data.taskId;
    await waitFor(status(app, c, 'waiting_approval'));
    await call('POST', `/api/tasks/${c}/approve`, {});
    await waitFor(status(app, c, 'needs_decision'), { timeout: 20000 });
    runner.onDeveloper = null;
    assert.deepStrictEqual((await summary(call, c)).changes.files.map((f) => f.path), ['step1.txt', 'step2.txt', 'step3.txt', 'step4.txt']);
  });
});

test('B 사용 한도 대기와 자동 재개 (MOCK)', async (t) => {
  const s = await boot();
  t.after(s.close);
  const { app, call, runner } = s;
  app.company.limitMarginMs = 30;

  await t.test('한도에 걸리면 한도 대기 → 그동안 새 업무는 시작 안 함 → 풀리면 그 단계부터 이어서 완료', async () => {
    runner.limits.push({ limitResetAt: Date.now() + 600 });
    const a = await simpleTask(s, '[단순] 한도 걸릴 업무');
    await waitFor(status(app, a, 'limit_wait'));
    const sm = await summary(call, a);
    assert.match(sm.decision.reason, /사용 한도에 걸림\. \d\d:\d\d에 개발 단계부터 자동으로 이어서 진행/);
    assert.ok(sm.waitUntil);
    const st = (await call('GET', '/api/state')).data;
    assert.strictEqual(st.limit.taskId, a);
    assert.strictEqual(app.agents.snapshot().find((x) => x.id === 'developer').status, 'idle', '직원 오류로 보이지 않음');

    const b = (await call('POST', '/api/chat', { text: '[조사] 기다릴 업무', newTask: true })).data.taskId;
    await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(app.company.task(b).status, 'queued', '한도 대기 중에는 시작하지 않음');

    await waitFor(status(app, a, 'done'), { timeout: 5000, label: '자동 재개 후 완료' });
    await waitFor(status(app, b, 'done'), { timeout: 5000 });
    const devPrompts = runner.calls.filter((c) => c.role === 'developer' && c.prompt.includes(a));
    assert.strictEqual(devPrompts.length, 2);
    assert.match(devPrompts[1].prompt, /사용 한도 때문에 멈췄던 이 단계를 다시 하는 중/);
    assert.ok(app.store.state.messages.some((m) => m.taskId === a && /사용 한도가 풀려 이어서 진행함/.test(m.text)));
    assert.strictEqual((await call('GET', '/api/state')).data.limit, null);
  });

  await t.test('"지금 다시 시도"는 기다리지 않고 바로 이어 함', async () => {
    runner.limits.push({ limitResetAt: Date.now() + 60 * 60 * 1000 });
    const a = await simpleTask(s, '[단순] 계정 바꿔서 다시');
    await waitFor(status(app, a, 'limit_wait'));
    assert.strictEqual((await call('POST', `/api/tasks/${a}/resume`)).status, 200);
    await waitFor(status(app, a, 'done'));
    assert.strictEqual(app.store.state.limit, undefined);
  });

  await t.test('풀리는 시각을 모르면 대표 판단', async () => {
    runner.limits.push({ limitResetAt: null });
    const a = await simpleTask(s, '[단순] 시각 모름');
    await waitFor(status(app, a, 'needs_decision'));
    assert.match(app.company.task(a).decision.reason, /사용 한도에 걸림 \(풀리는 시각을 알 수 없음\)/);
  });

  await t.test('서버를 다시 켜도 한도 대기가 이어지고 시각이 되면 재개', async () => {
    runner.limits.push({ limitResetAt: Date.now() + 400 });
    const a = await simpleTask(s, '[단순] 재시작 사이 한도');
    await waitFor(status(app, a, 'limit_wait'));
    app.agents.stopAll();
    clearTimeout(app.company._limitTimer); // 꺼진 서버로 친다: 이전 서버의 재개 타이머는 돌지 않게
    const again = createServer({ root: s.env.root, mock: true, runner: new MockRunner({ delayMs: 3 }) });
    again.company.limitMarginMs = 30;
    t.after(() => again.agents.stopAll());
    assert.strictEqual(again.company.task(a).status, 'limit_wait', '재시작해도 중단됨으로 바뀌지 않음');
    await waitFor(() => again.company.task(a).status === 'done', { timeout: 5000 });
  });
});

test('detectLimit: Claude Code rate_limit_event·오류 문장', () => {
  const at = 1793845800;
  const r1 = detectLimit({ ok: false, error: 'x', rateLimit: { status: 'rejected', resetsAt: at } });
  assert.deepStrictEqual([r1.limited, r1.limitResetAt], [true, at * 1000]);
  const r2 = detectLimit({ ok: false, error: "You've hit your limit · resets 3pm (Asia/Seoul)" });
  assert.deepStrictEqual([r2.limited, r2.limitResetAt], [true, null]);
  assert.strictEqual(detectLimit({ ok: false, error: 'x', apiErrorStatus: 429 }).limited, true);
  assert.strictEqual(detectLimit({ ok: true, text: 'rate limited 이야기', rateLimit: { status: 'allowed_warning' } }).limited, false);
  assert.strictEqual(detectLimit({ ok: false, stopped: 'cancel', error: 'usage limit reached' }).limited, false);
  assert.strictEqual(detectLimit({ ok: false, error: 'claude 종료 코드 1' }).limited, false);
});

test('C 알림 설정 저장 (MOCK)', async (t) => {
  const s = await boot();
  t.after(s.close);
  const r = await s.call('PUT', '/api/settings', { ui: { notifySound: false, notifyDesktop: true } });
  assert.strictEqual(r.status, 200);
  const ui = (await s.call('GET', '/api/state')).data.ui;
  assert.deepStrictEqual([ui.notifySound, ui.notifyDesktop], [false, true]);
});
