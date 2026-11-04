'use strict';
// 릴리스 노트 도구: 태그·package.json·CHANGELOG 확인, 본문 추출
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('../tools/release-notes');

function repo(version, changelog) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }));
  if (changelog !== null) fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), changelog);
  return dir;
}

const LOG = '# 변경 내역\n\n## [0.2.0] - 2026-11-04\n\n### 추가\n- 대시보드\n\n## [0.1.0] - 2026-11-01\n\n- 처음\n';

test('배포 상태면 --check 통과, 본문은 그 버전만', () => {
  const root = repo('0.2.0', LOG);
  assert.strictEqual(run(['--check', 'v0.2.0', '--root', root]).code, 0);
  const notes = run(['v0.2.0', '--root', root]);
  assert.strictEqual(notes.out, '### 추가\n- 대시보드');
  assert.strictEqual(run(['v0.1.0', '--root', root]).out, '- 처음');
});

test('미배포·버전 불일치·항목 없음·형식 오류는 실패', () => {
  assert.match(run(['--check', 'v0.2.0', '--root', repo('0.2.0', LOG.replace('2026-11-04', '미배포'))]).err, /미배포/);
  assert.match(run(['--check', 'v0.3.0', '--root', repo('0.2.0', LOG)]).err, /다름/);
  assert.match(run(['--check', 'v0.3.0', '--root', repo('0.3.0', LOG)]).err, /항목이 없음/);
  assert.match(run(['--check', 'v0.2.0', '--root', repo('0.2.0', null)]).err, /CHANGELOG/);
  assert.strictEqual(run(['--check', '0.2.0']).code, 2);
});

test('이 저장소: package.json 버전이 CHANGELOG에 있음', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const r = run([`v${pkg.version}`]);
  assert.strictEqual(r.code, 0, r.err);
});
