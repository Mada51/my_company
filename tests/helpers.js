'use strict';
// 테스트용 임시 회사 폴더. 실제 config.local.json, data/, shared/ 를 건드리지 않는다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function makeRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'company-'));
  for (const f of ['config.json', 'package.json']) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  fs.cpSync(path.join(ROOT, 'roles'), path.join(dir, 'roles'), {
    recursive: true,
    filter: (src) => !/[\\/](\.claude|outputs|PERSONA\.md)$/.test(src),
  });
  const ref = path.join(dir, 'workspace', 'demo');
  fs.mkdirSync(ref, { recursive: true });
  return { root: dir, workspace: path.join(dir, 'workspace'), ref };
}

async function waitFor(fn, { timeout = 10000, every = 20, label = '조건' } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`${label} 대기 시간 초과`);
    await new Promise((r) => setTimeout(r, every));
  }
}

module.exports = { makeRoot, waitFor, ROOT };
