'use strict';
// 갭 분석 3순위: 해고 기록(퇴사 표시, 인물 설정 기본값 복원), AI 계정 규칙, 디자인 시안 지시문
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

test('해고 기록·AI 계정·디자인 시안 (MOCK)', async (t) => {
  const env = makeRoot();
  const runner = new RecordingRunner({ delayMs: 3 });
  const app = createServer({ root: env.root, mock: true, runner });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  t.after(async () => { app.agents.stopAll(); await new Promise((r) => app.server.close(r)); });
  await call('PUT', '/api/settings', { projectRoot: env.workspace });
  await call('POST', '/api/projects', { name: '데모', refPath: env.ref });
  const local = () => JSON.parse(fs.readFileSync(path.join(env.root, 'config.local.json'), 'utf8'));

  await t.test('해고한 직원의 지난 쪽지는 그때 이름과 퇴사로 남고, 재채용은 새 기록', async () => {
    assert.strictEqual((await call('POST', '/api/staff/reviewer/fire')).status, 200, '5명이라 한 명 자리를 비움');
    await call('POST', '/api/staff/designer/hire', { name: '고은비', gender: '여', character: 3, color: '#D46A92', toneMemo: '바뀐 말투' });
    await call('POST', '/api/chat', { text: '@고은비 안녕' });
    await waitFor(() => app.store.state.messages.some((m) => m.from === 'designer'));
    const said = app.store.state.messages.find((m) => m.from === 'designer');
    const sid = said.fromSid;
    assert.match(sid, /^E-\d{4}$/);
    assert.strictEqual(app.store.state.messages.find((m) => m.to === 'designer' && m.kind === '잡담').toSid, sid);

    // 이름만 바꾸면 같은 직원(같은 기록)
    await call('PUT', '/api/settings', { roles: { designer: { name: '고은별' } } });
    await call('POST', '/api/chat', { text: '@고은별 반가워' });
    await waitFor(() => app.store.state.messages.filter((m) => m.from === 'designer').length === 2);
    assert.strictEqual(app.store.state.messages.filter((m) => m.from === 'designer')[1].fromSid, sid);
    await waitFor(() => !app.agents.isBusy('designer'));

    assert.strictEqual((await call('POST', '/api/staff/designer/fire')).status, 200);
    const st = (await call('GET', '/api/state')).data;
    assert.deepStrictEqual([st.formerStaff[sid].name, st.formerStaff[sid].color, st.formerStaff[sid].role], ['고은별', '#D46A92', 'designer']);
    assert.ok(st.formerStaff[sid].firedAt);
    const fired = app.store.state.messages.filter((m) => /해고: 디자인 고은별/.test(m.text)).pop();
    assert.strictEqual(fired.toSid, sid, '해고 쪽지는 해고된 직원 기록');
    // 인물 설정은 역할 기본값으로
    const d = local().roles.designer;
    assert.deepStrictEqual([d.employed, d.name, d.toneMemo], [false, '', '감각적이고 솔직함. 입버릇: "이거 킹정"']);

    await call('POST', '/api/staff/designer/hire', { name: '배삼식', gender: '남', character: 4, color: '#B06FC4' });
    await call('POST', '/api/chat', { text: '@배삼식 안녕' });
    await waitFor(() => app.store.state.messages.some((m) => m.from === 'designer' && m.fromSid !== sid));
    const now = app.store.state.messages.filter((m) => m.from === 'designer').pop();
    assert.notStrictEqual(now.fromSid, sid, '새 직원은 새 기록');
    assert.strictEqual(app.store.state.messages.find((m) => m.from === 'designer').fromSid, sid, '예전 쪽지는 예전 기록 그대로');
    await waitFor(() => !app.agents.isBusy('designer'));
  });

  await t.test('디자인 시안 지시문: 정해진 구성, 지어내지 말 것', async () => {
    const id = (await call('POST', '/api/chat', { text: '[조사] [디자인] 화면 시안', newTask: true })).data.taskId;
    await waitFor(() => app.company.task(id).status === 'done');
    const p = runner.calls.find((c) => c.role === 'designer' && c.prompt.includes(id)).prompt;
    assert.match(p, /텍스트 와이어프레임/);
    assert.match(p, /문구 표/);
    assert.match(p, /지어내지 말고/);
  });

  await t.test('AI 계정: 이 PC 로그인도 사용 중이 아니면 지우고 다시 추가', async () => {
    let r = await call('GET', '/api/accounts');
    assert.deepStrictEqual(r.data.map((a) => [a.id, a.name, a.active]), [['default', '이 PC 로그인', true]]);
    assert.strictEqual((await call('DELETE', '/api/accounts/default')).status, 409, '사용 중이면 못 지움');
    const sub = (await call('POST', '/api/accounts', { type: 'subscription', name: '회사' })).data.id;
    await call('POST', `/api/accounts/${sub}/use`);
    assert.strictEqual((await call('DELETE', '/api/accounts/default')).status, 200);
    r = await call('GET', '/api/accounts');
    assert.deepStrictEqual(r.data.map((a) => a.id), [sub]);
    assert.strictEqual((await call('POST', '/api/accounts', { type: 'thispc' })).status, 200);
    assert.strictEqual((await call('POST', '/api/accounts', { type: 'thispc' })).status, 409, '이미 있음');
    await call('POST', '/api/accounts/default/use');
    r = await call('GET', '/api/accounts');
    assert.deepStrictEqual(r.data.map((a) => [a.id, a.active]), [[sub, false], ['default', true]]);
    assert.deepStrictEqual(app.accounts.env(), { ANTHROPIC_API_KEY: null });
  });
});

test('예전 설정의 "기본 계정" 이름은 "이 PC 로그인"으로 보여줌', () => {
  const { accountsOf } = require('../server/accounts');
  assert.strictEqual(accountsOf({ accounts: [{ id: 'default', name: '기본 계정', type: 'subscription', configDir: null }] })[0].name, '이 PC 로그인');
  assert.strictEqual(accountsOf({})[0].name, '이 PC 로그인');
});
