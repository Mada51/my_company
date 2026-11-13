#!/usr/bin/env node
'use strict';

/**
 * 기기 간 작업 이어하기 동기화 도구 (tools/sync.js)
 * - Windows PC <-> MacBook <-> GCP VM 간 코드 및 RSI 진화 내역을 한 줄로 주고받기 위한 스크립트
 * - 사용법:
 *   npm run sync:save           -> 현재 변경 사항을 커밋 후 GitHub(origin/main)에 업로드
 *   npm run sync:load           -> GitHub 최신 변경 사항을 받아오고 실행 중인 로컬 서버 재시작
 */

const os = require('os');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const { exportAllProjectSessions } = require('./export-session');

const ROOT = path.resolve(__dirname, '..');
const mode = process.argv[2] || 'status';

function run(cmd, opts = {}) {
  return execSync(cmd, { cwd: ROOT, stdio: 'pipe', encoding: 'utf8', ...opts }).trim();
}

function main() {
  if (mode === 'save') {
    // 저장 전 현재 기기의 Antigravity 대화 세션도 .agents/sessions/ 에 자동 백업
    try {
      exportAllProjectSessions();
    } catch {}

    const status = run('git status --porcelain');
    if (!status) {
      console.log('[sync:save] 변경된 파일이 없습니다. 원격 저장소와 최신 상태를 확인합니다...');
      spawnSync('git', ['push', 'origin', 'main'], { cwd: ROOT, stdio: 'inherit' });
      return;
    }

    const host = os.hostname() || process.platform;
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const customMsg = process.argv.slice(3).join(' ').trim();
    const msg = customMsg || `sync(${process.platform}/${host}): 작업 및 RSI 상태 동기화 (${stamp})`;

    console.log('[sync:save] 변경 사항을 스테이징하고 GitHub에 업로드합니다...');
    spawnSync('git', ['add', '-A'], { cwd: ROOT, stdio: 'inherit' });
    const c = spawnSync('git', ['commit', '-m', msg], { cwd: ROOT, stdio: 'inherit' });
    if (c.status !== 0) process.exit(c.status || 1);

    const p = spawnSync('git', ['push', 'origin', 'main'], { cwd: ROOT, stdio: 'inherit' });
    if (p.status !== 0) process.exit(p.status || 1);
    console.log('✅ [sync:save] 업로드 완료! 다른 기기(맥북/PC/VM)에서 `npm run sync:load`를 실행해 이어서 작업하세요.');
    return;
  }

  if (mode === 'load') {
    console.log('[sync:load] GitHub에서 최신 코드 및 진화 기억을 가져옵니다...');
    const dirty = run('git status --porcelain');
    let stashed = false;
    if (dirty) {
      console.log('[sync:load] 로컬 미커밋 변경분을 임시 보관(stash)합니다...');
      run('git stash push -u -m "auto-sync-load"');
      stashed = true;
    }

    const pull = spawnSync('git', ['pull', '--rebase', 'origin', 'main'], { cwd: ROOT, stdio: 'inherit' });
    if (stashed) {
      spawnSync('git', ['stash', 'pop'], { cwd: ROOT, stdio: 'inherit' });
    }
    if (pull.status !== 0) process.exit(pull.status || 1);

    // 이미 로컬 서버가 켜져 있으면 최신 코드로 재기동(브라우저 중복 오픈 방지)
    const st = run(`${JSON.stringify(process.execPath)} server/launcher.js status`);
    if (st.includes('실행 중')) {
      console.log('[sync:load] 실행 중인 로컬 서버를 최신 코드로 재시작합니다...');
      spawnSync(process.execPath, ['server/launcher.js', 'start', '--no-browser'], { cwd: ROOT, stdio: 'inherit' });
    }
    console.log('✅ [sync:load] 동기화 완료! 바로 이어서 작업하실 수 있습니다.');
    return;
  }

  console.log('사용법: npm run sync:save (업로드) | npm run sync:load (이어받기)');
}

main();
