#!/usr/bin/env node
'use strict';

/**
 * 백그라운드 실행/종료/상태 관리 런처 (server/launcher.js)
 * - Windows / macOS / Linux 공통 동작
 * - 시작 전 기존 7777 포트 서버 및 이전 PID 프로세스 자동 종료 (하위 프로세스 포함)
 * - 백그라운드로 서버 구동 후 브라우저 자동 열기 옵션 지원
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execSync } = require('child_process');

// macOS(Apple Silicon/Intel) 및 Linux에서 Finder/GUI 실행 시 Homebrew, NVM, ~/.local/bin 경로 자동 보강
if (process.platform !== 'win32') {
  const home = os.homedir();
  const extra = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.volta', 'bin')
  ];
  try {
    const nvmDir = path.join(home, '.nvm', 'versions', 'node');
    if (fs.existsSync(nvmDir)) {
      const vers = fs.readdirSync(nvmDir).sort();
      if (vers.length) extra.unshift(path.join(nvmDir, vers[vers.length - 1], 'bin'));
    }
  } catch {}
  const cur = (process.env.PATH || '').split(':');
  for (const p of extra) {
    if (p && !cur.includes(p) && fs.existsSync(p)) cur.unshift(p);
  }
  process.env.PATH = cur.filter(Boolean).join(':');
}

const ROOT = path.resolve(__dirname, '..');
const PID_FILE = path.join(ROOT, '.server.pid');
const LOG_FILE = path.join(ROOT, '.server.log');

function getPort() {
  try {
    const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
    let local = {};
    if (fs.existsSync(path.join(ROOT, 'config.local.json'))) {
      local = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.local.json'), 'utf8'));
    }
    return Number(local.port || base.port || 7777);
  } catch {
    return 7777;
  }
}

function killPidTree(pid) {
  if (!pid || Number.isNaN(Number(pid))) return;
  const numPid = Number(pid);
  if (numPid === process.pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /PID ${numPid} /T /F`, { stdio: 'ignore', windowsHide: true });
    } else {
      try {
        process.kill(-numPid, 'SIGTERM');
      } catch {
        process.kill(numPid, 'SIGTERM');
      }
    }
  } catch {
    // 이미 종료된 경우 무시
  }
}

function stopExistingOnPort(port) {
  // 1. PID 파일 확인
  if (fs.existsSync(PID_FILE)) {
    try {
      const savedPid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
      if (savedPid) killPidTree(savedPid);
    } catch {}
    try {
      fs.unlinkSync(PID_FILE);
    } catch {}
  }

  // 2. 포트를 점유 중인 프로세스 확인 및 종료
  try {
    if (process.platform === 'win32') {
      const out = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf8', windowsHide: true });
      const lines = out.split(/\r?\n/);
      const pids = new Set();
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 5 && parts[1] && parts[1].endsWith(`:${port}`) && parts[3] === 'LISTENING') {
          const p = Number(parts[4]);
          if (p && p !== process.pid) pids.add(p);
        }
      }
      for (const p of pids) killPidTree(p);
    } else {
      // macOS / Linux: LISTEN 상태인 서버 프로세스만 정확히 종료 (접속 중인 브라우저 보호)
      const out = execSync(`lsof -nP -iTCP:${port} -sTCP:LISTEN -t`, { encoding: 'utf8' });
      for (const line of out.split(/\r?\n/)) {
        const p = Number(line.trim());
        if (p && p !== process.pid) killPidTree(p);
      }
    }
  } catch {
    // 점유 프로세스 없음
  }
}

function waitForServer(port, timeoutMs = 6000) {
  const start = Date.now();
  return new Promise((resolve) => {
    const check = () => {
      const req = http.get(`http://127.0.0.1:${port}/api/version`, (res) => {
        if (res.statusCode === 200) {
          res.resume();
          return resolve(true);
        }
        res.resume();
        retry();
      });
      req.on('error', retry);
      req.setTimeout(800, () => {
        req.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() - start >= timeoutMs) return resolve(false);
      setTimeout(check, 250);
    };
    check();
  });
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {}
}

async function main() {
  const args = process.argv.slice(2);
  const action = args[0] || 'start';
  const isMock = args.includes('--mock');
  const noBrowser = args.includes('--no-browser');
  const port = getPort();

  if (action === 'stop') {
    stopExistingOnPort(port);
    console.log(`[Mada AI Agent Company] 서버(포트 ${port})를 종료했습니다.`);
    return;
  }

  if (action === 'status') {
    const ok = await waitForServer(port, 1200);
    console.log(ok ? `[Mada AI Agent Company] 서버 실행 중 (http://localhost:${port})` : `[Mada AI Agent Company] 서버 꺼져 있음`);
    return;
  }

  // supervise: 데몬 슈퍼바이저 루프 (코드 75 종료 시 새 백엔드 코드로 즉시 핫 재시작)
  if (action === 'supervise') {
    const serverArgs = [path.join(ROOT, 'server', 'index.js')];
    if (isMock) serverArgs.push('--mock');
    let activeChild = null;
    const shutdown = () => {
      if (activeChild) {
        try { activeChild.kill('SIGTERM'); } catch {}
      }
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    const runWorker = () => {
      activeChild = spawn(process.execPath, serverArgs, {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: {
          ...process.env,
          AGENT_COMPANY_MODE: isMock ? 'mock' : 'live',
          MADA_SUPERVISED: '1'
        }
      });
      activeChild.stdout.on('data', (chunk) => {
        try { process.stdout.write(chunk); } catch {}
      });
      activeChild.stderr.on('data', (chunk) => {
        try { process.stderr.write(chunk); } catch {}
        try { fs.appendFileSync(LOG_FILE, chunk); } catch {}
      });
      activeChild.on('exit', (code) => {
        activeChild = null;
        if (code === 75) {
          try { console.log('[Mada Supervisor] RSI 서버 핫 재시작 요청 감지 (코드 75) -> 새 서버 모듈 로드 중...'); } catch {}
          setTimeout(runWorker, 250);
          return;
        }
        process.exit(code || 0);
      });
    };
    runWorker();
    return;
  }

  // start 또는 restart
  stopExistingOnPort(port);

  const supArgs = [path.join(ROOT, 'server', 'launcher.js'), 'supervise'];
  if (isMock) supArgs.push('--mock');

  const child = spawn(process.execPath, supArgs, {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      AGENT_COMPANY_MODE: isMock ? 'mock' : 'live'
    }
  });

  fs.writeFileSync(PID_FILE, String(child.pid), 'utf8');
  child.unref();

  const ready = await waitForServer(port, 6000);
  const url = `http://localhost:${port}`;
  if (ready) {
    console.log(`[Mada AI Agent Company] ${isMock ? 'MOCK' : 'LIVE'} 서버가 시작되었습니다: ${url} (PID: ${child.pid})`);
    if (!noBrowser) openBrowser(url);
  } else {
    console.error(`[Mada AI Agent Company] 서버 시작 확인 지연. 로그 파일(.server.log)을 확인해 주세요.`);
  }
}

main();
