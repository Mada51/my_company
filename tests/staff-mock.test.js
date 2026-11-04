'use strict';
// 4단계 MOCK 검증: 설정 저장, 직원 관리(디자인·채용/해고·휴가), Claude 계정, 정보.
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
    this.calls.push({ role: path.basename(opts.cwd), prompt: opts.prompt, model: opts.model, maxSteps: opts.maxSteps });
    return super.start(opts);
  }
}

async function boot() {
  const env = makeRoot();
  const runner = new RecordingRunner({ delayMs: 5 });
  const app = createServer({ root: env.root, mock: true, runner });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const close = async () => {
    app.agents.stopAll();
    await new Promise((r) => app.server.close(r));
  };
  return { env, runner, app, call, close };
}

const local = (env) => JSON.parse(fs.readFileSync(path.join(env.root, 'config.local.json'), 'utf8'));
const persona = (env, id) => fs.readFileSync(path.join(env.root, 'roles', id, 'PERSONA.md'), 'utf8');
const staffOf = async (call, id) => (await call('GET', '/api/state')).data.staff.find((s) => s.id === id);

test('4단계 설정·직원 관리 (MOCK)', async (t) => {
  const s = await boot();
  const { app, call, runner, env } = s;
  t.after(s.close);
  await call('PUT', '/api/settings', { projectRoot: env.workspace });
  await call('POST', '/api/projects', { name: '데모', refPath: env.ref });

  await t.test('설정 페이지별 저장: config.local.json에 저장, 다음 실행부터 적용', async () => {
    let r = await call('PUT', '/api/settings', { companyName: '테스트 회사', ceoName: '민지' });
    assert.strictEqual(r.status, 200);
    assert.match(persona(env, 'analyst'), /대표: 민지님/);
    r = await call('PUT', '/api/settings', { models: { analyst: 'opus' }, chatModel: 'haiku', maxSteps: { task: 7, quick: 3 }, testRetries: 2, funLLM: false });
    assert.strictEqual(r.status, 200);
    r = await call('PUT', '/api/settings', { ui: { idleDelaySec: 10, bubbleSpeed: 'fast', defaultZoom: 1.5, messengerCollapsed: true } });
    assert.strictEqual(r.status, 200);
    const l = local(env);
    assert.strictEqual(l.companyName, '테스트 회사');
    assert.strictEqual(l.models.analyst, 'opus');
    assert.deepStrictEqual(l.maxSteps, { task: 7, quick: 3 });
    assert.strictEqual(l.ui.bubbleSpeed, 'fast');
    const st = (await call('GET', '/api/state')).data;
    assert.strictEqual(st.companyName, '테스트 회사');
    assert.strictEqual(st.funLLM, false);
    assert.strictEqual(st.ui.idleDelaySec, 10);

    await call('POST', '/api/chat', { text: '@기획 구조 알려줘' });
    await waitFor(() => runner.calls.find((c) => c.role === 'analyst' && c.prompt.includes('[빠른 작업]')), { label: '빠른 작업' });
    const c = runner.calls.find((x) => x.role === 'analyst' && x.prompt.includes('[빠른 작업]'));
    assert.strictEqual(c.model, 'opus', '바꾼 모델이 재시작 없이 적용');
    assert.strictEqual(c.maxSteps, 3, '바꾼 단계 상한이 적용');
    await waitFor(() => !app.agents.isBusy('analyst'));

    // 잘못된 값은 거절
    for (const bad of [{ maxSteps: { task: 0 } }, { ui: { bubbleSpeed: 'zoom' } }, { companyName: '' }, { models: { pm: 'a b' } }, { foo: 1 }]) {
      assert.strictEqual((await call('PUT', '/api/settings', bad)).status, 400, JSON.stringify(bad));
    }
  });

  await t.test('직원 설정: 이름·색·캐릭터 변경, 이름 중복 거절, 재직 여부는 못 바꿈', async () => {
    let r = await call('PUT', '/api/settings', { roles: { analyst: { name: '나기획', color: '#3A9A90', character: 5, toneMemo: '차분함' } } });
    assert.strictEqual(r.status, 200);
    const a = await staffOf(call, 'analyst');
    assert.deepStrictEqual([a.name, a.color, a.character], ['나기획', '#3A9A90', 5]);
    assert.match(persona(env, 'analyst'), /나: 기획 담당 나기획/);
    assert.match(persona(env, 'tester'), /기획: 나기획/);
    r = await call('PUT', '/api/settings', { roles: { tester: { name: '나기획' } } });
    assert.strictEqual(r.status, 400);
    assert.match(r.data.error, /겹침/);
    r = await call('PUT', '/api/settings', { roles: { tester: { color: '#123456' } } });
    assert.strictEqual(r.status, 400);
    await call('PUT', '/api/settings', { roles: { designer: { employed: true, name: '몰래' } } });
    assert.strictEqual((await staffOf(call, 'designer')).employment, 'vacant', '설정 저장으로 채용되면 안 됨');
    // 새 이름으로 멘션
    r = await call('POST', '/api/chat', { text: '@나기획 안녕' });
    assert.deepStrictEqual(r.data.chat, ['analyst']);
    await waitFor(() => !app.agents.isBusy('analyst'));
  });

  await t.test('디자인 공석: 멘션 거절, 디자인 단계는 건너뛰고 보고에 남김', async () => {
    let r = await call('POST', '/api/chat', { text: '@디자인 시안 줘' });
    assert.strictEqual(r.status, 409);
    assert.match(r.data.error, /비어 있음/);
    r = await call('POST', '/api/chat', { text: '[단순] [디자인] 버튼 색 바꿔줘', newTask: true });
    const id = r.data.taskId;
    await waitFor(() => app.company.task(id).status === 'waiting_approval', { label: '승인 대기' });
    const task = app.company.task(id);
    assert.deepStrictEqual(task.stages.map((x) => x.kind + (x.role ? `:${x.role}` : '')), ['plan:pm', 'work:designer', 'approval', 'work:developer', 'report:pm']);
    assert.ok(task.stages[1].skipped);
    assert.ok(task.outputs.some((o) => o.kind === 'skip' && /공석/.test(o.text)));
    await call('POST', `/api/tasks/${id}/approve`);
    await waitFor(() => app.company.task(id).status === 'done', { label: '완료' });
    const rep = runner.calls.filter((c) => c.role === 'pm').pop();
    assert.match(rep.prompt, /디자인 단계 건너뜀/);
  });

  await t.test('채용: 최대 5명, 필수 직원(총괄·개발)은 해고 불가 → 디자인 입사, 디자인 단계 실행, 개발이 시안을 참고', async () => {
    let r = await call('POST', '/api/staff/designer/hire', { name: '고은비' });
    assert.strictEqual(r.status, 409, '5명이면 더 채용 못 함');
    assert.match(r.data.error, /최대 5명/);
    for (const id of ['pm', 'developer']) {
      r = await call('POST', `/api/staff/${id}/fire`);
      assert.strictEqual(r.status, 409);
      assert.match(r.data.error, /필수 직원/);
    }
    assert.strictEqual((await call('POST', '/api/staff/reviewer/fire')).status, 200, '개발검토는 해고 가능');
    r = await call('POST', '/api/staff/designer/hire', { name: '' });
    assert.strictEqual(r.status, 400);
    r = await call('POST', '/api/staff/designer/hire', { name: '나기획' });
    assert.strictEqual(r.status, 400, '이름 중복');
    r = await call('POST', '/api/staff/designer/hire', { name: '고은비', gender: '여', character: 3, color: '#D46A92', toneMemo: '감각적' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.employment, 'employed');
    assert.strictEqual(local(env).roles.designer.employed, true);
    assert.match(persona(env, 'designer'), /나: 디자인 담당 고은비/);
    assert.match(persona(env, 'pm'), /디자인: 고은비/);
    assert.ok(app.store.state.messages.some((m) => m.kind === '메모' && /채용: 디자인 고은비/.test(m.text)));
    r = await call('POST', '/api/staff/designer/hire', { name: '또채용' });
    assert.strictEqual(r.status, 409);

    r = await call('POST', '/api/chat', { text: '@고은비 반가워요' });
    assert.deepStrictEqual(r.data.chat, ['designer']);
    await waitFor(() => !app.agents.isBusy('designer'));

    r = await call('POST', '/api/chat', { text: '[위험] [디자인] [디자인쪽지] 화면 새로 만들어줘', newTask: true });
    const id = r.data.taskId;
    await waitFor(() => app.company.task(id).status === 'waiting_approval', { label: '승인 대기' });
    const task = app.company.task(id);
    assert.deepStrictEqual(task.stages.map((x) => x.role || x.kind), ['pm', 'analyst', 'designer', 'approval', 'developer', 'tester', 'pm']);
    const d = runner.calls.find((c) => c.role === 'designer' && c.prompt.includes(id));
    assert.match(d.prompt, /시안/);
    assert.match(d.prompt, /designer-<내용>\.md/);
    assert.match(app.company._approvalText(task), /디자인 시안/);
    await call('POST', `/api/tasks/${id}/approve`);
    await waitFor(() => app.company.task(id).status === 'done', { label: '완료' });
    const dev = runner.calls.find((c) => c.role === 'developer' && c.prompt.includes(id));
    assert.match(dev.prompt, /\[디자인\] \(MOCK\) 디자인 작업 완료/);
    assert.match(dev.prompt, /시안대로 반영/);
    assert.ok(app.store.state.messages.some((m) => m.from === 'developer' && m.to === 'designer'), '개발 → 디자인 쪽지 전달');
  });

  await t.test('휴가: 그 단계는 대체 방법으로 건너뜀, 쪽지는 전달 안 함, 일하는 중이면 마치고 떠남, 개발 휴가면 대표 판단', async () => {
    assert.strictEqual((await call('POST', '/api/staff/pm/vacation')).status, 409, '총괄은 휴가 불가');
    let r = await call('POST', '/api/staff/tester/vacation');
    assert.deepStrictEqual([r.status, r.data.state], [200, 'away']);
    assert.strictEqual((await staffOf(call, 'tester')).employment, 'vacation');
    r = await call('POST', '/api/chat', { text: '@임춘배 뭐해' });
    assert.strictEqual(r.status, 409);
    assert.match(r.data.error, /휴가/);

    // 테스트 휴가 → 테스트 단계는 개발 자체 확인으로 대신, 보고서에 "테스트 생략"
    r = await call('POST', '/api/chat', { text: '[위험] [쪽지] 로직 수정', newTask: true });
    const id = r.data.taskId;
    await waitFor(() => app.company.task(id).status === 'waiting_approval');
    await call('POST', `/api/tasks/${id}/approve`);
    await waitFor(() => app.company.task(id).status === 'done', { label: '테스트 건너뛰고 완료' });
    const t1 = app.company.task(id);
    assert.ok(t1.stages.find((x) => x.kind === 'test').skipped);
    assert.ok(t1.outputs.some((o) => o.kind === 'skip' && /테스트 생략/.test(o.text)));
    const dev = runner.calls.find((c) => c.role === 'developer' && c.prompt.includes(id));
    assert.match(dev.prompt, /테스트 임춘배 휴가 중이라 테스트 단계를 건너뜀/);
    const rep = runner.calls.filter((c) => c.role === 'pm' && c.prompt.includes(id)).pop();
    assert.match(rep.prompt, /"테스트 생략"이라고 꼭 적어/);
    assert.strictEqual((app.store.state.inbox.tester || []).length, 0, '휴가자에게 쪽지 전달 안 함');
    assert.ok(app.store.state.messages.some((m) => m.taskId === id && /휴가 중이라 쪽지를 전달하지 못함/.test(m.text)));
    assert.ok(!runner.calls.some((c) => c.role === 'tester' && c.prompt.includes(id)));
    assert.strictEqual((await call('POST', '/api/staff/tester/return')).status, 200);

    // 일하는 중에 휴가를 보내면 하던 일을 마치고 떠남
    runner.delayMs = 150;
    const p = call('POST', '/api/chat', { text: '@개발 잠깐 봐줘' });
    await waitFor(() => app.agents.isBusy('developer'));
    r = await call('POST', '/api/staff/developer/vacation');
    assert.deepStrictEqual([r.status, r.data.state], [200, 'leaving']);
    assert.strictEqual((await staffOf(call, 'developer')).vacationState, 'leaving');
    await p;
    await waitFor(() => app.store.state.messages.some((m) => /빠른 작업/.test(m.kind) && m.from === 'developer'), { label: '하던 일 마침' });
    await waitFor(() => (app.store.state.vacation.developer || {}).state === 'away', { label: '떠남' });
    assert.ok(app.store.state.messages.some((m) => /하던 일을 마치고 휴가를 떠남/.test(m.text)));
    runner.delayMs = 5;
    assert.strictEqual((await call('POST', '/api/chat', { text: '@개발 하나 더' })).status, 409, '떠난 뒤 새 요청은 거절');

    // 개발이 휴가면 개발 착수 대신 대표 판단 → 복귀 후 지시로 재개
    r = await call('POST', '/api/chat', { text: '[단순] 문구 수정', newTask: true });
    const id2 = r.data.taskId;
    await waitFor(() => app.company.task(id2).status === 'waiting_approval');
    await call('POST', `/api/tasks/${id2}/approve`);
    await waitFor(() => app.company.task(id2).status === 'needs_decision', { label: '개발 휴가로 판단 요청' });
    assert.match(app.company.task(id2).decision.reason, /개발 마금례 휴가 중이라 개발에 착수할 수 없음/);
    await call('POST', '/api/staff/developer/return');
    await call('POST', '/api/chat', { text: '개발 복귀했으니 이어서 해줘' });
    await waitFor(() => app.company.task(id2).status === 'done', { label: '복귀 후 재개' });
  });

  await t.test('해고·공석: 기억 삭제, 테스트·기획 공석은 대체 방법으로 건너뜀(멈추지 않음)', async () => {
    app.store.staff('tester').sessionId = 'old-session';
    let r = await call('POST', '/api/staff/tester/fire');
    assert.strictEqual(r.status, 200);
    const tst = await staffOf(call, 'tester');
    assert.strictEqual(tst.employment, 'vacant');
    assert.strictEqual(tst.sessionId, null);
    assert.ok(app.store.state.messages.some((m) => /해고: 테스트 임춘배/.test(m.text)), '지난 기록은 예전 이름 그대로');
    assert.strictEqual((await call('POST', '/api/chat', { text: '@임춘배 안녕' })).data.chat.length, 0, '해고된 이름은 멘션 아님');

    r = await call('POST', '/api/chat', { text: '[위험] 다시 고쳐줘', newTask: true });
    const id = r.data.taskId;
    await waitFor(() => app.company.task(id).status === 'waiting_approval');
    await call('POST', `/api/tasks/${id}/approve`);
    await waitFor(() => app.company.task(id).status === 'done', { label: '테스트 공석이어도 완료' });
    assert.ok(app.company.task(id).outputs.some((o) => o.kind === 'skip' && /테스트 자리가 공석/.test(o.text)));

    // 기획 공석: 총괄 정리 요구사항으로 진행
    assert.strictEqual((await call('POST', '/api/staff/analyst/fire')).status, 200);
    r = await call('POST', '/api/chat', { text: '[조사] 구조 정리', newTask: true });
    const id2 = r.data.taskId;
    await waitFor(() => app.company.task(id2).status === 'done', { label: '기획 공석이어도 완료' });
    const plan = runner.calls.find((c) => c.role === 'pm' && c.prompt.includes(id2)).prompt;
    assert.match(plan, /공석·휴가 중인 역할/);
    assert.match(plan, /기획 자리가 공석 → 그 단계는 건너뜀/);
    assert.match(plan, /briefs\.analyst에 요구사항/);
    const skip = app.company.task(id2).outputs.find((o) => o.kind === 'skip');
    assert.match(skip.text, /총괄 정리 요구사항: 조사해줘/);
    assert.ok(!runner.calls.some((c) => c.role === 'analyst' && c.prompt.includes(id2)));

    r = await call('POST', '/api/staff/tester/hire', { name: '임새봄', gender: '여', character: 4, color: '#D9706A' });
    assert.strictEqual(r.status, 200);
    assert.match(persona(env, 'tester'), /나: 테스트 담당 임새봄/);
    assert.strictEqual(app.store.staff('tester').sessionId, undefined, '새 직원은 기억 없이 시작');
  });

  await t.test('Claude 계정: 목록·추가·사용·삭제, API 키는 화면에 끝 4자리만', async () => {
    let r = await call('GET', '/api/accounts');
    assert.deepStrictEqual(r.data.map((a) => [a.id, a.active]), [['default', true]]);
    r = await call('POST', '/api/accounts', { type: 'apikey', apiKey: 'nope' });
    assert.strictEqual(r.status, 400);
    r = await call('POST', '/api/accounts', { type: 'apikey', name: '회사 키', apiKey: 'sk-ant-test-1234567890abcd' });
    assert.strictEqual(r.data.apiKeyHint, '…abcd');
    const keyId = r.data.id;
    r = await call('POST', '/api/accounts', { type: 'subscription', name: '두 번째' });
    const subId = r.data.id;
    assert.ok(fs.existsSync(path.join(env.root, 'data', 'accounts', subId)), '계정별 설정 폴더');
    const settings = await call('GET', '/api/settings');
    assert.strictEqual(JSON.stringify(settings.data).includes('sk-ant-test'), false, '설정 조회에 키가 보이면 안 됨');
    assert.strictEqual(local(env).accounts.find((a) => a.id === keyId).apiKey, 'sk-ant-test-1234567890abcd');

    await call('POST', `/api/accounts/${subId}/use`);
    assert.deepStrictEqual(app.accounts.env(), { CLAUDE_CONFIG_DIR: path.join(env.root, 'data', 'accounts', subId), ANTHROPIC_API_KEY: null });
    await call('POST', `/api/accounts/${keyId}/use`);
    assert.strictEqual(app.accounts.env().ANTHROPIC_API_KEY, 'sk-ant-test-1234567890abcd');
    assert.strictEqual((await call('DELETE', `/api/accounts/${keyId}`)).status, 409, '사용 중 계정 삭제 불가');
    await call('POST', '/api/accounts/default/use');
    assert.strictEqual((await call('DELETE', `/api/accounts/${keyId}`)).status, 200);
    assert.strictEqual((await call('DELETE', '/api/accounts/default')).status, 409);
    r = await call('POST', `/api/accounts/${subId}/login`);
    assert.match(r.data.command, /CLAUDE_CONFIG_DIR=.*auth login/);
    r = await call('POST', '/api/accounts/default/check');
    assert.strictEqual(r.data.ok, true);
    assert.strictEqual((await call('GET', '/api/state')).data.account, '이 PC 로그인');
  });

  await t.test('정보·데이터 초기화는 직원 설정·계정·휴가를 지우지 않음', async () => {
    const info = (await call('GET', '/api/info')).data;
    assert.strictEqual(info.maker, 'ciny');
    assert.ok(info.node && info.os && info.app);
    await call('POST', '/api/staff/developer/vacation');
    const r = await call('POST', '/api/reset', {});
    assert.deepStrictEqual(r.data.cleared, ['업무 기록', '직원 기억', '업무 산출물', '사용량']);
    assert.strictEqual((await staffOf(call, 'tester')).name, '임새봄');
    assert.strictEqual((await staffOf(call, 'developer')).employment, 'vacation');
    assert.strictEqual(local(env).accounts.length, 2);
  });
});

test('멈춘 실행도 받은 메시지 사용량으로 토큰을 남김', () => {
  const { ClaudeRunner } = require('../server/runner');
  const r = new ClaudeRunner({ claudeBin: 'x' });
  const result = { steps: 0, _msgUsage: new Map() };
  const run = { emit() {}, stop() {} };
  const u = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 };
  r._onLine(JSON.stringify({ type: 'assistant', message: { id: 'm1', usage: u, content: [] } }), run, result, {});
  r._onLine(JSON.stringify({ type: 'assistant', message: { id: 'm1', usage: u, content: [] } }), run, result, {});
  r._onLine(JSON.stringify({ type: 'assistant', message: { id: 'm2', usage: { input_tokens: 1, output_tokens: 1 }, content: [] } }), run, result, {});
  assert.strictEqual(result._msgUsage.size, 2, '같은 메시지는 한 번만');
});

test('Claude Code 세션 변수는 직원에게 넘기지 않음 (설정 변수는 남김)', () => {
  const { buildEnv } = require('../server/runner');
  const saved = { ...process.env };
  Object.assign(process.env, { CLAUDECODE: '1', CLAUDE_CODE_SIMPLE: '1', CLAUDE_CODE_SESSION_ID: 'x', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CONFIG_DIR: '/tmp/c' });
  try {
    const env = buildEnv({ ANTHROPIC_API_KEY: null });
    assert.strictEqual(env.CLAUDECODE, undefined);
    assert.strictEqual(env.CLAUDE_CODE_SIMPLE, undefined);
    assert.strictEqual(env.CLAUDE_CODE_SESSION_ID, undefined);
    assert.strictEqual(env.CLAUDE_CODE_USE_BEDROCK, '1');
    assert.strictEqual(env.CLAUDE_CONFIG_DIR, '/tmp/c');
    assert.strictEqual(env.PATH, process.env.PATH);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test('서버가 강제로 꺼지며 남긴 직원 프로세스는 다음 시작 때 정리', { skip: process.platform === 'win32' }, async () => {
  const { ChildList } = require('../server/runner');
  const { spawn } = require('node:child_process');
  const os = require('node:os');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kids-')), 'children.json');
  // 이름에 claude가 들어간 가짜 직원 프로세스 (자기 프로세스 그룹)
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 60000) /* claude -p */'], { detached: true, stdio: 'ignore' });
  const list = new ChildList(file);
  list.add(child.pid, { cwd: 'x' });
  list.add(999999, { cwd: 'gone' }); // 이미 없는 프로세스는 건너뜀
  const exited = new Promise((r) => child.on('exit', r));
  const killed = new ChildList(file).cleanup();
  assert.deepStrictEqual(killed.map((k) => k.pid), [child.pid]);
  await exited;
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
});
