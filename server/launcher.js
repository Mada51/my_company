'use strict';
// 서버 실행 도우미 (Windows / macOS / Linux 공통)
//   node server/launcher.js start [--mock] [--no-open]   이전 서버를 끄고 백그라운드로 새로 띄운 뒤 브라우저를 엶
//   node server/launcher.js stop             서버와 실행 중인 직원 프로세스 종료
//   node server/launcher.js status           실행 상태 확인

const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');
const { ROOT, loadConfig } = require('./config');

const LOGS = path.join(ROOT, 'logs');
const INFO = path.join(LOGS, 'server.json');
const port = Number(loadConfig(ROOT).port) || 7777;

function request(method, p, timeout = 1500) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, timeout }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function forceKill(pid) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else try { process.kill(pid, 'SIGKILL'); } catch {}
}

async function stop({ quiet = false } = {}) {
  let info = null;
  try { info = JSON.parse(fs.readFileSync(INFO, 'utf8')); } catch {}
  const health = await request('GET', '/api/health');
  const pid = (health && health.pid) || (info && info.pid);
  if (!health && !(pid && alive(pid))) {
    if (!quiet) console.log('실행 중인 서버 없음.');
    try { fs.unlinkSync(INFO); } catch {}
    return;
  }
  if (health) await request('POST', '/api/shutdown');
  for (let i = 0; i < 20 && pid && alive(pid); i++) await sleep(250);
  if (pid && alive(pid)) forceKill(pid);
  try { fs.unlinkSync(INFO); } catch {}
  console.log(`서버 종료함 (pid ${pid}).`);
}

// 서버가 뜨면 기본 브라우저로 화면을 연다 (참고 저장소 방식). --no-open 이면 열지 않음
function openBrowser(url) {
  try {
    const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
      : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];
    const c = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    c.on('error', () => {});
    c.unref();
  } catch {}
}

async function start(mock, { open = true } = {}) {
  await stop({ quiet: true });
  fs.mkdirSync(LOGS, { recursive: true });
  const out = fs.openSync(path.join(LOGS, 'server.log'), 'a');
  const args = [path.join(ROOT, 'server', 'index.js')];
  if (mock) args.push('--mock');
  const child = spawn(process.execPath, args, {
    cwd: ROOT, detached: true, stdio: ['ignore', out, out], windowsHide: true,
  });
  child.unref();
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const h = await request('GET', '/api/health');
    if (h) {
      console.log(`서버 실행됨 (${h.mode}, v${h.app}, pid ${h.pid}) → http://localhost:${port}`);
      if (open) openBrowser(`http://localhost:${port}`);
      return;
    }
  }
  console.error(`서버가 응답하지 않음. ${path.join(LOGS, 'server.log')} 를 확인할 것.`);
  process.exitCode = 1;
}

async function status() {
  const h = await request('GET', '/api/health');
  if (h) console.log(`실행 중 (${h.mode}, v${h.app}, pid ${h.pid}) → http://localhost:${port}`);
  else {
    console.log('실행 중이 아님.');
    process.exitCode = 1;
  }
}

const cmd = process.argv[2];
if (cmd === 'start') start(process.argv.includes('--mock'), { open: !process.argv.includes('--no-open') });
else if (cmd === 'stop') stop();
else if (cmd === 'status') status();
else {
  console.log('사용법: node server/launcher.js start [--mock] [--no-open] | stop | status');
  process.exitCode = 1;
}
