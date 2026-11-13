#!/usr/bin/env node
'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { URL } = require('url');

// macOS / Linux 환경에서 Homebrew, NVM, ~/.local/bin (claude CLI 기본 설치 위치) PATH 자동 보강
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
const { Company } = require('./company');
const { AccountManager } = require('./accounts');

const ROOT = path.resolve(__dirname, '..');
// 앱 버전: package.json 의 version 이 원본 (릴리즈 태그 v<버전> 과 맞출 것)
const APP_VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '0.0.0'; } catch { return '0.0.0'; } })();
// 화면-서버 호환 번호: 화면 파일과 서버 파일이 같은 시점 것인지 확인용. web/app.js 의 CLIENT_VERSION 과 맞출 것
const SERVER_VERSION = 13;

const isMock = process.argv.includes('--mock') || process.env.AGENT_COMPANY_MODE === 'mock';
const company = new Company(ROOT, { mode: isMock ? 'mock' : 'live' });
const accountManager = new AccountManager(
  ROOT,
  () => company.config,
  (patch) => company.saveLocalConfig(patch)
);
company.accountManager = accountManager;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf'
};

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req, maxBytes = 60 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        return reject(new Error('파일 또는 요청 크기가 한도(50MB)를 초과했음.'));
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('잘못된 JSON 요청 형식임.'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, baseDir, relPath, download = false) {
  const safePath = path.resolve(baseDir, '.' + decodeURIComponent(relPath));
  const rel = path.relative(path.resolve(baseDir), safePath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return json(res, 403, { error: '접근 권한이 없음.' });
  }
  if (!fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
    return json(res, 404, { error: '파일을 찾을 수 없음.' });
  }
  const ext = path.extname(safePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const headers = {
    'Content-Type': mime,
    'Cache-Control': 'no-cache'
  };
  if (download) {
    headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(safePath))}`;
  }
  res.writeHead(200, headers);
  fs.createReadStream(safePath).pipe(res);
}

// SSE 연결 클라이언트 관리
const sseClients = new Set();
company.on('sse', ({ event, data }) => {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
});

// 5초마다 사용량 갱신 브로드캐스트
setInterval(() => {
  if (sseClients.size > 0) {
    const payload = `event: usage\ndata: ${JSON.stringify(company.getUsageSummary())}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  }
}, 5000).unref();

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const p = u.pathname;

    // 1. SSE 스트림
    if (p === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      });
      res.write(`event: hello\ndata: ${JSON.stringify({ version: SERVER_VERSION, app: APP_VERSION, mode: company.mode })}\n\n`);
      res.write(`event: state\ndata: ${JSON.stringify(company.getSnapshot())}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // 2. 버전 및 상태 조회
    if (p === '/api/version') return json(res, 200, { version: SERVER_VERSION, app: APP_VERSION, mode: company.mode, os: process.platform, node: process.version });
    if (p === '/api/state' && req.method === 'GET') return json(res, 200, { version: SERVER_VERSION, app: APP_VERSION, ...company.getSnapshot() });
    if (p === '/api/usage' && req.method === 'GET') return json(res, 200, company.getUsageSummary());

    // 3. 사내 메신저 필터 조회
    if (p === '/api/messages' && req.method === 'GET') {
      const date = u.searchParams.get('date') || '';
      const scope = u.searchParams.get('scope') || 'all';
      const tagsRaw = u.searchParams.get('tags') || '';
      const tags = tagsRaw ? tagsRaw.split(',').filter(Boolean) : [];
      return json(res, 200, {
        messages: company.queryMessages({ date, scope, tags }),
        availableDates: company.getAvailableDates()
      });
    }

    // 4. 채팅/업무 지시/빠른 작업/사적 대화
    if (p === '/api/chat' && req.method === 'POST') {
      const body = await readBody(req);
      const out = company.handleChat(body);
      return json(res, 200, out);
    }

    // 5. 승인 및 반려
    if (p === '/api/approve' && req.method === 'POST') {
      const body = await readBody(req);
      return json(res, 200, company.approveTask(body.taskId, body.comment));
    }
    if (p === '/api/reject' && req.method === 'POST') {
      const body = await readBody(req);
      return json(res, 200, company.rejectTask(body.taskId, body.reason));
    }

    // 6. 전체 작업 중단
    if (p === '/api/stop' && req.method === 'POST') {
      return json(res, 200, company.stopAllWork('대표님 수동 중지'));
    }

    // 7. 오브젝트 상호작용
    if (p === '/api/interact' && req.method === 'POST') {
      const body = await readBody(req);
      return json(res, 200, company.triggerObjectInteraction(body));
    }

    // 8. 설정 저장 및 조회
    if (p === '/api/settings' && req.method === 'POST') {
      const body = await readBody(req);
      company.saveLocalConfig(body);
      return json(res, 200, { ok: true, config: company.getPublicConfig() });
    }

    // 9. 직원 설정 저장 / 채용 / 해고 / 휴가
    if (p === '/api/staff' && req.method === 'POST') {
      const body = await readBody(req);
      const updated = company.updateStaffSettings(body.staff);
      return json(res, 200, { ok: true, staff: updated });
    }

    // 10. 프로젝트 경로 확인 및 claude 실행 파일 확인
    if (p === '/api/check-path' && req.method === 'POST') {
      const body = await readBody(req);
      const target = String(body.path || '').trim();
      if (!target) return json(res, 200, { ok: false, message: '경로가 비어 있음 (shared/에만 작성됨)' });
      try {
        const resolved = path.resolve(target);
        if (!fs.existsSync(resolved)) {
          return json(res, 200, { ok: false, message: `경로가 존재하지 않음: ${resolved}` });
        }
        const stat = fs.statSync(resolved);
        if (!stat.isDirectory()) {
          return json(res, 200, { ok: true, isFile: true, path: resolved, entries: [] });
        }
        const entries = fs.readdirSync(resolved, { withFileTypes: true }).slice(0, 30).map((d) => ({
          name: d.name,
          isDir: d.isDirectory()
        }));
        return json(res, 200, { ok: true, path: resolved, entries });
      } catch (e) {
        return json(res, 200, { ok: false, message: e.message });
      }
    }

    // 11. 기억 초기화 & 히스토리 전체 초기화
    if (p === '/api/reset-memory' && req.method === 'POST') {
      const body = await readBody(req);
      return json(res, 200, { ok: true, ...company.resetMemory(body.roleId || null) });
    }
    if (p === '/api/reset-data' && req.method === 'POST') {
      const body = await readBody(req);
      return json(res, 200, company.resetData(body));
    }

    // 12. Claude 다중 계정 관리
    if (p === '/api/accounts' && req.method === 'GET') {
      return json(res, 200, { accounts: accountManager.listAccounts() });
    }
    if (p === '/api/accounts' && req.method === 'POST') {
      const body = await readBody(req);
      const act = body.action;
      if (act === 'add') return json(res, 200, { ok: true, accounts: accountManager.addAccount(body) });
      if (act === 'select') return json(res, 200, { ok: true, accounts: accountManager.selectAccount(body.id) });
      if (act === 'remove') return json(res, 200, { ok: true, accounts: accountManager.removeAccount(body.id) });
      if (act === 'check') return json(res, 200, accountManager.checkConnection(body.id));
      if (act === 'login') return json(res, 200, accountManager.openLoginTerminal(body.id));
      return json(res, 400, { error: '알 수 없는 계정 작업임.' });
    }

    // 13. 프로젝트 관리 (전환, 추가, 수정, 삭제)
    if (p === '/api/projects' && req.method === 'POST') {
      const body = await readBody(req);
      const act = body.action;
      if (act === 'create') {
        const proj = company._createProject({ name: body.name, refPath: body.refPath });
        return json(res, 200, { ok: true, project: proj, state: company.getSnapshot() });
      }
      if (act === 'select') {
        const proj = company.selectProject(body.id);
        return json(res, 200, { ok: true, project: proj, state: company.getSnapshot() });
      }
      if (act === 'update') {
        const proj = company.updateProject(body.id, { name: body.name, refPath: body.refPath });
        return json(res, 200, { ok: true, project: proj, state: company.getSnapshot() });
      }
      if (act === 'delete') {
        const resDel = company.deleteProject(body.id);
        return json(res, 200, { ok: true, ...resDel, state: company.getSnapshot() });
      }
      return json(res, 400, { error: '알 수 없는 프로젝트 작업임.' });
    }

    // 14. 채팅 파일 첨부 업로드 (한 번에 최대 10개, 파일당 최대 50MB)
    if (p === '/api/upload' && req.method === 'POST') {
      const body = await readBody(req, 520 * 1024 * 1024);
      const items = Array.isArray(body.files) ? body.files : [];
      if (items.length === 0) return json(res, 400, { error: '업로드할 파일이 없음.' });
      if (items.length > 10) return json(res, 400, { error: '한 번에 최대 10개까지만 첨부할 수 있음.' });

      const dateFolder = company._todayKey();
      const targetDir = path.join(ROOT, 'shared', 'uploads', dateFolder);
      fs.mkdirSync(targetDir, { recursive: true });

      const saved = [];
      for (const item of items) {
        const origName = path.basename(String(item.name || 'file.bin')).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
        const b64 = String(item.data || '').replace(/^data:[^;]+;base64,/, '');
        const buf = Buffer.from(b64, 'base64');
        if (buf.length > 50 * 1024 * 1024) {
          throw new Error(`파일 크기 초과 (최대 50MB): ${origName}`);
        }
        const uniqueName = `${Date.now().toString(36)}_${origName}`;
        const absPath = path.join(targetDir, uniqueName);
        fs.writeFileSync(absPath, buf);
        const relPath = `shared/uploads/${dateFolder}/${uniqueName}`;
        saved.push({
          name: origName,
          size: buf.length,
          path: relPath,
          url: `/${relPath}`
        });
      }
      return json(res, 200, { ok: true, files: saved });
    }

    // 15. RSI (재귀적 자가 개선 / 자가 개발 모드) 제어 API
    if (p === '/api/rsi' && req.method === 'GET') {
      return json(res, 200, company.rsi.getPublicState());
    }
    if (p === '/api/rsi/config' && req.method === 'POST') {
      const body = await readBody(req);
      return json(res, 200, { ok: true, rsi: company.rsi.updateConfig(body) });
    }
    if (p === '/api/rsi/start' && req.method === 'POST') {
      const body = await readBody(req);
      return json(res, 200, { ok: true, rsi: company.rsi.startLoop(body) });
    }
    if (p === '/api/rsi/once' && req.method === 'POST') {
      const body = await readBody(req);
      const rsi = await company.rsi.runSingleCycle(body);
      return json(res, 200, { ok: true, rsi });
    }
    if (p === '/api/rsi/stop' && req.method === 'POST') {
      const out = company.rsi.stopLoop('대표님 수동 중지');
      return json(res, 200, out);
    }
    if (p === '/api/rsi/approve' && req.method === 'POST') {
      const body = await readBody(req);
      const rsi = await company.rsi.approveCurrentCycle(body.comment || '');
      return json(res, 200, { ok: true, rsi });
    }
    if (p === '/api/rsi/reject' && req.method === 'POST') {
      const body = await readBody(req);
      const rsi = company.rsi.rejectCurrentCycle(body.reason || '');
      return json(res, 200, { ok: true, rsi });
    }
    if (p === '/api/rsi/rollback' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body.cycleId) return json(res, 400, { error: '롤백할 세대 ID(cycleId)가 필요함.' });
      const out = company.rsi.rollbackSnapshot(body.cycleId, body.reason || '대표님 수동 롤백');
      return json(res, 200, { ...out, rsi: company.rsi.getPublicState() });
    }
    if (p === '/api/rsi/restart' && req.method === 'POST') {
      json(res, 200, { ok: true, message: '서버 핫 재시작을 수행합니다.' });
      setTimeout(() => {
        const isSupervised = process.env.MADA_SUPERVISED === '1';
        try {
          for (const c of sseClients) {
            try { c.end(); } catch {}
          }
          sseClients.clear();
          server.close(() => {
            if (isSupervised) {
              process.exit(75);
            }
            const args = [path.join(ROOT, 'server', 'index.js')];
            if (company.mode === 'mock') args.push('--mock');
            const child = spawn(process.execPath, args, {
              cwd: ROOT,
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
              env: { ...process.env, AGENT_COMPANY_MODE: company.mode }
            });
            child.unref();
            process.exit(0);
          });
          setTimeout(() => process.exit(isSupervised ? 75 : 0), 1200).unref();
        } catch {
          process.exit(isSupervised ? 75 : 0);
        }
      }, 150);
      return;
    }

    // 16. 정적 파일 제공 (/assets/*, /shared/*, /web/*)
    if (p === '/favicon.ico' || p === '/logo.svg') {
      return serveStaticFile(res, path.join(ROOT, 'web'), '/logo.svg');
    }
    if (p.startsWith('/assets/')) {
      return serveStaticFile(res, path.join(ROOT, 'assets'), p.slice('/assets'.length));
    }
    if (p.startsWith('/shared/')) {
      const download = u.searchParams.get('download') === '1';
      return serveStaticFile(res, path.join(ROOT, 'shared'), p.slice('/shared'.length), download);
    }

    const webPath = p === '/' ? '/index.html' : p;
    return serveStaticFile(res, path.join(ROOT, 'web'), webPath);
  } catch (err) {
    return json(res, 400, { error: err.message || '요청 처리 중 오류가 발생했음.' });
  }
});

const PORT = Number(company.config.port || 7777);
server.listen(PORT, () => {
  const msg = `[Mada AI Agent Company v${APP_VERSION}] ${company.mode.toUpperCase()} 서버 시작됨: http://localhost:${PORT} (호환 번호: ${SERVER_VERSION})`;
  console.log(msg);
  try {
    fs.writeFileSync(path.join(ROOT, '.server.pid'), String(process.pid), 'utf8');
    fs.appendFileSync(path.join(ROOT, '.server.log'), msg + '\n', 'utf8');
  } catch {}
});
