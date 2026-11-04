#!/usr/bin/env node
'use strict';
// PreToolUse 훅: 직원(Claude Code)이 명령을 실행하거나 파일을 쓰기 직전에 검사한다.
// 종료 코드 2 = 차단. stderr 내용이 Claude에게 그대로 전달된다.
// 사용: node guard.js --role <역할ID> --root <회사 루트> [--log <차단 기록 파일>]

const fs = require('fs');
const path = require('path');
const policy = require('../git-policy');

const MARK = '[회사 가드]';

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? null : process.argv[i + 1];
}

const ROLE = arg('--role');
const COMPANY_ROOT = arg('--root');
const LOG = arg('--log');

const caseless = process.platform === 'win32' || process.platform === 'darwin';
function norm(p) {
  const r = path.resolve(p);
  return caseless ? r.toLowerCase() : r;
}
function inside(child, parent) {
  const rel = path.relative(norm(parent), norm(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function block(reason, detail) {
  if (LOG) {
    try {
      fs.mkdirSync(path.dirname(LOG), { recursive: true });
      fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), role: ROLE, reason, detail }) + '\n');
    } catch {}
  }
  process.stderr.write(`${MARK} ${reason}\n`);
  process.exit(2);
}

function checkWrite(target) {
  if (policy.isGitDirPath(target)) block('.git 폴더는 수정 금지임.', target);
  if (ROLE === 'developer') return;
  if (COMPANY_ROOT) {
    const own = path.join(COMPANY_ROOT, 'roles', ROLE);
    const shared = path.join(COMPANY_ROOT, 'shared');
    if (inside(target, path.join(own, '.claude'))) block('자기 권한 설정(.claude)은 수정 금지임.', target);
    if (inside(target, own) || inside(target, shared)) return;
  }
  block(`${ROLE} 역할은 프로젝트 소스와 회사 시스템 파일을 수정할 수 없음(읽기 전용). 자기 폴더(roles/${ROLE}/) 또는 shared/ 에만 작성할 것.`, target);
}

function main(input) {
  const tool = input.tool_name;
  const ti = input.tool_input || {};
  const cwd = input.cwd || process.cwd();

  if (tool === 'Bash' || tool === 'PowerShell') {
    const r = policy.checkCommand(ti.command || '');
    if (!r.ok) block(r.reason, ti.command);
    return;
  }
  if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') {
    const p = ti.file_path || ti.notebook_path;
    if (p) checkWrite(path.resolve(cwd, p));
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (buf += d));
process.stdin.on('end', () => {
  let input;
  try {
    input = JSON.parse(buf || '{}');
  } catch {
    block('훅 입력을 읽을 수 없어 안전을 위해 차단함.');
  }
  main(input);
  process.exit(0);
});
