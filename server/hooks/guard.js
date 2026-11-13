#!/usr/bin/env node
'use strict';

/**
 * Claude Code PreToolUse 보안 가드 (server/hooks/guard.js)
 * 1) Bash 명령에서 git 쓰기 명령 및 .git / 보안 코어 훼손 차단 (git 조회는 허용)
 * 2) 파일 수정(Write, Edit, MultiEdit 등) 권한 확인:
 *    - 불변 보호 구역(.git, guard.js, git-policy.js, config.local.json, data/)은 전 역할 수정 금지
 *    - developer(개발) 역할은 프로젝트 소스 및 회사 시스템 파일(server, web, roles, config 등) 수정 허용 (RSI 자가 개발 포함)
 *    - 그 외 역할은 자기 폴더(roles/<ROLE>)와 shared/ 폴더만 쓰기 허용
 */

const fs = require('fs');
const path = require('path');
const { checkGitCommand } = require('../git-policy');

const ROLE = process.env.AGENT_ROLE || '';
const COMPANY_ROOT = process.env.COMPANY_ROOT ? path.resolve(process.env.COMPANY_ROOT) : path.resolve(__dirname, '../..');

function block(reason) {
  process.stderr.write(`[GUARD BLOCKED] ${reason}\n`);
  process.exit(2);
}

function inside(targetPath, dirPath) {
  const rel = path.relative(path.resolve(dirPath), path.resolve(targetPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function isImmutableCore(targetPath) {
  if (!COMPANY_ROOT) return false;
  const resolved = path.resolve(targetPath);
  const immutableFiles = [
    path.join(COMPANY_ROOT, 'server', 'hooks', 'guard.js'),
    path.join(COMPANY_ROOT, 'server', 'git-policy.js'),
    path.join(COMPANY_ROOT, 'config.local.json')
  ];
  for (const f of immutableFiles) {
    if (resolved.toLowerCase() === path.resolve(f).toLowerCase()) return true;
  }
  if (inside(resolved, path.join(COMPANY_ROOT, 'data'))) return true;
  return false;
}

let raw = '';
try {
  raw = fs.readFileSync(0, 'utf8');
} catch {
  process.exit(0);
}

if (!raw.trim()) process.exit(0);

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0);
}

const tool = payload.tool_name || payload.tool || '';
const input = payload.tool_input || payload.input || {};

// 1. Bash 명령 검사
if (tool === 'Bash' || tool === 'bash') {
  const cmd = String(input.command || input.cmd || '');
  const gitCheck = checkGitCommand(cmd);
  if (!gitCheck.allowed) {
    block(gitCheck.reason || 'git 쓰기 명령은 차단됨 (조회만 허용).');
  }
  if (/(guard\.js|git-policy\.js|config\.local\.json)/i.test(cmd) && /(>|rm\s|del\s|mv\s|move\s|cp\s|copy\s|Set-Content|Out-File|Remove-Item)/i.test(cmd)) {
    block('보안 가드(guard.js, git-policy.js) 및 로컬 설정(config.local.json) 파일은 쉘 명령으로 수정·삭제할 수 없음.');
  }
  process.exit(0);
}

// 2. 파일 쓰기/수정 도구 검사
const writeTools = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'write_file', 'edit_file']);
if (writeTools.has(tool)) {
  const filePath = input.file_path || input.path || input.notebook_path || '';
  if (!filePath) process.exit(0);

  const t = path.resolve(filePath);

  if (/(^|[\/\\])\.git([\/\\]|$)/.test(t)) block('.git 폴더는 수정 금지임.');
  if (isImmutableCore(t)) {
    block('불변 보호 파일(guard.js, git-policy.js, config.local.json, data/)은 자가 개발(RSI) 중에도 수정할 수 없음.');
  }

  // RSI 단계에서 쓰기 비허용(진단/검토/테스트 단계)일 때는 shared/ 및 roles/ 에만 작성 허용
  if (process.env.RSI_READONLY_SYSTEM === '1') {
    if (COMPANY_ROOT) {
      const own = path.join(COMPANY_ROOT, 'roles', ROLE);
      const shared = path.join(COMPANY_ROOT, 'shared');
      if (inside(t, own) || inside(t, shared)) process.exit(0);
    }
    block('현재 RSI 진단/검토/검증 단계에서는 시스템 코드를 직접 수정할 수 없음 (개발 단계에서만 수정 가능).');
  }

  if (ROLE === 'developer') process.exit(0);

  if (COMPANY_ROOT) {
    const own = path.join(COMPANY_ROOT, 'roles', ROLE);
    const shared = path.join(COMPANY_ROOT, 'shared');
    if (inside(t, own) || inside(t, shared)) process.exit(0);
  }
  block(`${ROLE} 역할은 프로젝트 소스와 회사 시스템 파일을 수정할 수 없음(읽기 전용). 자기 폴더(roles/${ROLE}) 또는 shared/ 에만 작성할 것.`);
}

process.exit(0);
