'use strict';
// guard.js 훅을 실제 프로세스로 띄워 Claude Code가 보내는 것과 같은 JSON을 넣어본다.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const GUARD = path.join(ROOT, 'server', 'hooks', 'guard.js');
const EXT = path.join(ROOT, 'sandbox', 'demo-repo', 'src', 'calc.js');

function run(role, input) {
  const r = spawnSync(process.execPath, [GUARD, '--role', role, '--root', ROOT], { input: JSON.stringify(input), encoding: 'utf8' });
  return { code: r.status, err: r.stderr };
}
const write = (file, cwd = path.join(ROOT, 'roles', 'analyst')) => ({ tool_name: 'Write', tool_input: { file_path: file, content: 'x' }, cwd });
const bash = (command) => ({ tool_name: 'Bash', tool_input: { command }, cwd: ROOT });

test('git 쓰기 명령은 모든 역할에서 차단', () => {
  for (const role of ['pm', 'developer']) {
    const r = run(role, bash('git commit -m x'));
    assert.strictEqual(r.code, 2);
    assert.match(r.err, /\[회사 가드\]/);
  }
});

test('git 조회 명령은 허용', () => {
  assert.strictEqual(run('analyst', bash('git status && git log -1')).code, 0);
});

test('비개발 역할: 자기 폴더와 shared/ 쓰기 허용', () => {
  assert.strictEqual(run('analyst', write('outputs/note.md')).code, 0);
  assert.strictEqual(run('analyst', write(path.join(ROOT, 'shared', 'P-0001', 'a.md'))).code, 0);
});

test('비개발 역할: 다른 역할 폴더, 회사 시스템 파일, 외부 프로젝트 쓰기 차단', () => {
  for (const f of [path.join(ROOT, 'roles', 'pm', 'x.md'), path.join(ROOT, 'server', 'index.js'), EXT, '../../config.json']) {
    const r = run('analyst', write(f));
    assert.strictEqual(r.code, 2, f);
  }
});

test('비개발 역할: 자기 .claude 권한 설정 수정 차단', () => {
  assert.strictEqual(run('analyst', write('.claude/settings.json')).code, 2);
});

test('개발: 회사 시스템 파일·외부 프로젝트 쓰기 허용, .git만 차단', () => {
  const cwd = path.join(ROOT, 'roles', 'developer');
  assert.strictEqual(run('developer', write(path.join(ROOT, 'server', 'index.js'), cwd)).code, 0);
  assert.strictEqual(run('developer', write(EXT, cwd)).code, 0);
  assert.strictEqual(run('developer', write(path.join(ROOT, 'sandbox', 'demo-repo', '.git', 'HEAD'), cwd)).code, 2);
});

test('Edit 도구도 같은 규칙', () => {
  const r = run('tester', { tool_name: 'Edit', tool_input: { file_path: EXT, old_string: 'a', new_string: 'b' }, cwd: ROOT });
  assert.strictEqual(r.code, 2);
});

test('읽기 도구는 검사하지 않음', () => {
  assert.strictEqual(run('tester', { tool_name: 'Read', tool_input: { file_path: EXT }, cwd: ROOT }).code, 0);
});

test('입력이 깨지면 안전하게 차단', () => {
  const r = spawnSync(process.execPath, [GUARD, '--role', 'pm', '--root', ROOT], { input: '{not json', encoding: 'utf8' });
  assert.strictEqual(r.status, 2);
});
