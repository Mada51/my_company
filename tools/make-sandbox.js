#!/usr/bin/env node
'use strict';
// 실제 Claude 검증용 연습 저장소를 만든다: sandbox/demo-repo (git 저장소, 테스트 포함)
// 테스트를 일부러 실패시키려면 sandbox/demo-repo/FAIL 파일을 만든다.
//   node tools/make-sandbox.js [--reset]

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.resolve(__dirname, '..', 'sandbox', 'demo-repo');

if (fs.existsSync(dir)) {
  if (!process.argv.includes('--reset')) {
    console.log(`이미 있음: ${dir} (다시 만들려면 --reset)`);
    process.exit(0);
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

const files = {
  'package.json': JSON.stringify({ name: 'demo-repo', version: '1.0.0', private: true, scripts: { test: 'node --test' } }, null, 2) + '\n',
  'README.md': '# demo-repo\n\n간단한 계산기 모듈. `npm test`로 테스트.\n',
  'src/calc.js': [
    "'use strict';",
    '',
    'function add(a, b) {',
    '  return a + b;',
    '}',
    '',
    'function divide(a, b) {',
    '  return a / b;',
    '}',
    '',
    'module.exports = { add, divide };',
    '',
  ].join('\n'),
  'test/calc.test.js': [
    "'use strict';",
    "const test = require('node:test');",
    "const assert = require('node:assert');",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const { add, divide } = require('../src/calc');",
    '',
    "test('add', () => assert.strictEqual(add(2, 3), 5));",
    "test('divide', () => assert.strictEqual(divide(6, 3), 2));",
    '',
    '// FAIL 파일이 있으면 일부러 실패 (되돌림 흐름 검증용)',
    "test('fail switch', () => {",
    "  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'FAIL')), 'FAIL 스위치가 켜져 있음');",
    '});',
    '',
  ].join('\n'),
};

for (const [rel, text] of Object.entries(files)) {
  const f = path.join(dir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
}

const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
git('init', '-q');
git('add', '-A');
git('-c', 'user.name=sandbox', '-c', 'user.email=sandbox@localhost', 'commit', '-q', '-m', 'init: demo-repo');
console.log(`만듦: ${dir}`);
