'use strict';
// 회사 서버: 정적 화면 + HTTP API + SSE(서버→화면 실시간 이벤트).
// 실행: node server/index.js [--mock] [--port N]

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const { ROOT, ROLE_IDS, loadConfig, paths: makePaths, readJson } = require('./config');
const { Store, today } = require('./store');
const { ClaudeRunner, MockRunner, baseEnv } = require('./runner');
const { Agents } = require('./agents');
const { Company } = require('./company');
const { setupRoles } = require('./setup');
const { saveLocal, listDirs } = require('./settings');
const { Staff, cleanRolesPatch, PALETTE } = require('./staff');
const { Accounts, publicList } = require('./accounts');
const fun = require('./fun');

// 앱 버전: package.json의 version이 원본 (릴리스 태그 v<버전>과 맞출 것)
const APP_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch { return '0.0.0'; }
})();
// 화면-서버 호환 번호: 화면 파일과 서버 파일이 같은 시점 것인지 확인용. web/app.js의 CLIENT_VERSION과 맞출 것
const SERVER_VERSION = 6;

const MAX_UPLOAD = 50 * 1024 * 1024;
// 직원이 만든 HTML·SVG(디자인 시안 등)는 격리해서 연다: 스크립트·외부 요청 없이, 이 앱과 다른 출처로.
// 그래야 시안 안의 코드가 이 앱의 API(승인·설정 등)를 부르지 못한다.
const ISOLATE = /\.(html?|svg|xml)$/i;
const ISOLATE_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon', '.pdf': 'application/pdf',
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};

function createServer({ root = ROOT, mock = false, runner } = {}) {
  const mode = mock ? 'mock' : 'live';
  let config = loadConfig(root);
  const paths = makePaths(root, mode);
  setupRoles(root, config);
  fs.mkdirSync(paths.shared, { recursive: true });
  const store = new Store(paths.data);
  const accounts = new Accounts({ root, getConfig: () => config, save: (patch) => applySettings(patch), mock });
  // MOCK_DELAY_MS: 화면 확인용으로 MOCK 직원의 단계 속도를 늦출 때 (기본 300ms)
  runner ||= mock ? new MockRunner({ delayMs: Number(process.env.MOCK_DELAY_MS) || 300 })
    : new ClaudeRunner({ claudeBin: config.claudeBin, envFn: () => accounts.env(), pidFile: path.join(paths.data, 'children.json') });
  // 지난 서버가 강제로 꺼지며 남긴 직원 프로세스 정리
  const orphans = runner.children ? runner.children.cleanup() : [];
  if (orphans.length) store.appendEvent({ type: 'orphans_killed', list: orphans });
  const agents = new Agents({ config, store, runner, paths, mode });
  const company = new Company({ config, store, agents, paths, mode });
  const staff = new Staff({
    getConfig: () => config, saveRoles: (roles) => applySettings({ roles }), store, agents, company,
    defaults: () => (readJson(path.join(root, 'config.json'), {}).roles || {}),
  });

  let claudeVersion = null; // 정보 페이지용 (설정이 바뀌면 다시 확인)
  const clients = new Set();
  // 끊긴 화면 연결에 쓰다가 오류가 나도 서버가 멈추지 않게, 쓸 수 없는 연결은 목록에서 뺀다
  const send = (res, data) => {
    if (res.destroyed || res.writableEnded) return clients.delete(res);
    try {
      res.write(data);
    } catch {
      clients.delete(res);
    }
  };
  const broadcast = (ev) => {
    const data = `data: ${JSON.stringify(ev)}\n\n`;
    for (const res of [...clients]) send(res, data);
  };
  agents.on('event', broadcast);
  company.on('event', broadcast);

  // 설정 화면에서 온 직원 설정은 값 검사를 거치고 재직 여부는 바꾸지 못한다 (채용·해고로만)
  function saveFromScreen(patch) {
    const p = { ...patch };
    delete p.accounts;
    delete p.activeAccount;
    if (p.roles) p.roles = cleanRolesPatch(config, p.roles);
    applySettings(p);
  }

  // 화면용 설정: API 키는 가린다
  function publicSettings() {
    const { accounts: _a, ...rest } = config;
    return { ...rest, accounts: publicList(config), palette: PALETTE, projectRootStatus: company.projectRootStatus() };
  }

  function applySettings(patch) {
    saveLocal(root, patch);
    config = loadConfig(root);
    agents.setConfig(config);
    company.setConfig(config);
    if (runner.claudeBin !== undefined) runner.claudeBin = config.claudeBin;
    claudeVersion = null;
    setupRoles(root, config);
    broadcast({ type: 'settings', at: new Date().toISOString() });
  }

  function json(res, code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  function readBody(req, limit = 1 << 20) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) {
          reject(Object.assign(new Error('요청이 너무 큼'), { code: 413 }));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
        } catch {
          reject(Object.assign(new Error('JSON 형식 오류'), { code: 400 }));
        }
      });
    });
  }

  // 첨부 업로드: 본문 그대로 받아 shared/uploads/<날짜>/<8자리>-<이름> 에 저장
  function receiveUpload(req, name) {
    return new Promise((resolve, reject) => {
      const declared = Number(req.headers['content-length'] || 0);
      if (declared > MAX_UPLOAD) {
        req.resume();
        return reject(Object.assign(new Error('파일당 50MB까지'), { code: 413 }));
      }
      const safe = path.basename(String(name || 'file')).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120) || 'file';
      const dir = company.uploadsDir();
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${crypto.randomBytes(4).toString('hex')}-${safe}`);
      const out = fs.createWriteStream(file);
      let size = 0;
      let failed = false;
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_UPLOAD && !failed) {
          failed = true;
          out.destroy();
          fs.rmSync(file, { force: true });
          req.destroy();
          reject(Object.assign(new Error('파일당 50MB까지'), { code: 413 }));
        }
      });
      req.pipe(out);
      out.on('finish', () => {
        if (failed) return;
        const rel = path.relative(paths.shared, file).split(path.sep).join('/');
        resolve({ name: safe, rel, size, url: `/api/file?path=${encodeURIComponent(rel)}` });
      });
      out.on('error', (e) => !failed && reject(e));
    });
  }

  function serveFile(res, file, { download = false } = {}) {
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return json(res, 404, { error: 'not found' });
      const name = path.basename(file).replace(/^[0-9a-f]{8}-/, '');
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size,
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...(ISOLATE.test(file) ? { 'Content-Security-Policy': ISOLATE_CSP } : {}),
      });
      fs.createReadStream(file).pipe(res);
    });
  }

  function serveStatic(req, res, p) {
    const rel = p === '/' ? 'index.html' : decodeURIComponent(p).replace(/^\/+/, '');
    const file = path.resolve(paths.web, rel);
    if (!file.startsWith(paths.web + path.sep)) return json(res, 403, { error: 'forbidden' });
    fs.readFile(file, (err, data) => {
      if (err) return json(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  }

  const routes = [];
  const route = (method, re, fn) => routes.push({ method, re, fn });

  route('GET', /^\/api\/health$/, () => ({ ok: true, mode, pid: process.pid, app: APP_VERSION, version: SERVER_VERSION }));
  route('GET', /^\/api\/version$/, () => ({ version: SERVER_VERSION, app: APP_VERSION }));
  route('GET', /^\/api\/state$/, () => ({
    mode, app: APP_VERSION, version: SERVER_VERSION, companyName: config.companyName, ceoName: config.ceoName,
    funLLM: config.funLLM !== false, ui: config.ui || {}, dailyLimit: config.dailyLimit || {}, maxContextK: config.maxContextK || 150, account: (publicList(config).find((a) => a.active) || {}).name || null,
    staff: agents.snapshot(), formerStaff: company.formerStaff(), usageToday: store.state.usage[today()] || null,
    messages: store.state.messages.slice(-200), ...company.snapshot(),
  }));

  // 사무실 놀이: AI 대사, 복사기 최근 파일, 직원별 활동 기록
  route('POST', /^\/api\/fun$/, async (req) => {
    const body = await readBody(req);
    if (config.funLLM === false || company.overBudget()) return { lines: null, off: true };
    const role = (id) => ({ id, ...config.roles[id] });
    if (body.kind === 'book' && ROLE_IDS.includes(body.role)) {
      const res = await agents.oneShot(fun.bookPrompt(role(body.role)), { mockReply: () => '(MOCK) 이번 주엔 「아몬드」 어때요?' });
      const text = (res.text || '').trim().split('\n')[0].replace(/^["“]|["”]$/g, '').slice(0, 60);
      return { lines: res.ok && text ? [{ role: body.role, text }] : null, model: res.model };
    }
    if (body.kind === 'smalltalk' && Array.isArray(body.roles) && body.roles.length === 2 && body.roles.every((r) => ROLE_IDS.includes(r))) {
      const [a, b] = body.roles.map(role);
      const { topic, prompt } = fun.smalltalkPrompt(a, b);
      const res = await agents.oneShot(prompt, {
        mockReply: () => Array.from({ length: 6 }, (_, i) => `${(i % 2 ? b : a).name}: (MOCK) ${topic} 얘기 ${i + 1}`).join('\n'),
      });
      return { lines: res.ok ? fun.parseSmalltalk(res.text, a, b) : null, topic, model: res.model };
    }
    throw Object.assign(new Error('kind 또는 roles 형식 오류'), { code: 400 });
  });
  route('GET', /^\/api\/recent-files$/, () => ({ files: fun.recentFiles(paths.shared) }));
  route('GET', /^\/api\/agents\/([a-z]+)\/activity$/, (req, url, res, [id]) => {
    if (!ROLE_IDS.includes(id)) throw Object.assign(new Error(`없는 역할: ${id}`), { code: 404 });
    const types = new Set(['activity', 'run_done', 'guard_block', 'memory_reset', 'note_error', 'session_reset']);
    return store.recentEvents((e) => e.role === id && types.has(e.type), Number(url.searchParams.get('limit')) || 100);
  });

  // 채팅 지시
  route('POST', /^\/api\/chat$/, async (req) => company.chat(await readBody(req)));
  route('POST', /^\/api\/upload$/, (req, url) => receiveUpload(req, url.searchParams.get('name')));
  route('GET', /^\/api\/file$/, (req, url, res) => {
    const file = path.resolve(paths.shared, url.searchParams.get('path') || '');
    if (!file.startsWith(paths.shared + path.sep)) return json(res, 403, { error: 'forbidden' });
    serveFile(res, file, { download: url.searchParams.get('download') === '1' });
    return undefined;
  });
  route('GET', /^\/api\/messages$/, (req, url) => company.messages({
    date: url.searchParams.get('date') || undefined,
    scope: url.searchParams.get('scope') || 'all',
    tags: (url.searchParams.get('tags') || '').split(',').filter(Boolean),
  }));

  // 프로젝트
  route('GET', /^\/api\/projects$/, () => ({ projects: store.state.projects, activeProjectId: store.state.activeProjectId }));
  route('POST', /^\/api\/projects$/, async (req) => company.createProject(await readBody(req)));
  route('PUT', /^\/api\/projects\/(P-\d+)$/, async (req, url, res, [id]) => company.updateProject(id, await readBody(req)));
  route('DELETE', /^\/api\/projects\/(P-\d+)$/, (req, url, res, [id]) => company.deleteProject(id));
  route('GET', /^\/api\/projects\/(P-\d+)\/files$/, (req, url, res, [id]) => company.projectFiles(id));
  route('GET', /^\/api\/projects\/(P-\d+)\/open-tasks$/, (req, url, res, [id]) => ({ count: company.openTaskCount(id) }));
  route('POST', /^\/api\/projects\/(P-\d+)\/select$/, (req, url, res, [id]) => company.selectProject(id));

  // 업무
  route('GET', /^\/api\/tasks$/, () => store.state.tasks.map((t) => company.taskSummary(t)));
  route('GET', /^\/api\/tasks\/(T-\d+)$/, (req, url, res, [id]) => company.taskDetail(id));
  route('POST', /^\/api\/tasks\/(T-\d+)\/approve$/, async (req, url, res, [id]) => company.approve(id, (await readBody(req)).comment));
  route('POST', /^\/api\/tasks\/(T-\d+)\/reject$/, async (req, url, res, [id]) => company.reject(id, (await readBody(req)).reason));
  route('POST', /^\/api\/tasks\/(T-\d+)\/resume$/, (req, url, res, [id]) => company.resume(id));
  route('POST', /^\/api\/tasks\/(T-\d+)\/complete$/, (req, url, res, [id]) => company.complete(id));
  route('POST', /^\/api\/tasks\/(T-\d+)\/cancel$/, (req, url, res, [id]) => company.cancel(id));
  route('POST', /^\/api\/tasks\/(T-\d+)\/report-seen$/, (req, url, res, [id]) => company.markReportSeen(id));
  route('POST', /^\/api\/tasks\/(T-\d+)\/undo$/, (req, url, res, [id]) => company.undoChanges(id));
  route('GET', /^\/api\/tasks\/(T-\d+)\/replay$/, (req, url, res, [id]) => company.replay(id));

  // 직원 (검증용 직접 지시 포함)
  route('POST', /^\/api\/agents\/([a-z]+)\/(ask|stop|reset-memory)$/, async (req, url, res, [id, action]) => {
    if (!ROLE_IDS.includes(id)) throw Object.assign(new Error(`없는 역할: ${id}`), { code: 404 });
    if (action === 'stop') return { stopped: agents.stop(id) };
    if (action === 'reset-memory') {
      if (!agents.resetMemory(id)) throw Object.assign(new Error('작업 중이라 초기화할 수 없음'), { code: 409 });
      return { ok: true };
    }
    const body = await readBody(req);
    if (!body.text) throw Object.assign(new Error('text 필요'), { code: 400 });
    if (agents.isBusy(id)) throw Object.assign(new Error(`${id} 는 이미 작업 중`), { code: 409 });
    return agents.ask(id, body.text, { chat: !!body.chat, quick: !!body.quick, refPath: body.refPath, sessionKey: 'direct' });
  });
  route('POST', /^\/api\/memory\/reset-all$/, () => agents.resetAllMemory());

  // 직원 관리: 채용·해고·휴가 (SPEC §3.3)
  route('POST', /^\/api\/staff\/([a-z]+)\/(hire|fire|vacation|return)$/, async (req, url, res, [id, action]) => {
    if (action === 'hire') return staff.hire(id, await readBody(req));
    if (action === 'fire') return staff.fire(id);
    if (action === 'vacation') return staff.leave(id);
    return staff.comeBack(id);
  });

  // AI 계정 (SPEC §11.4)
  route('GET', /^\/api\/accounts$/, () => accounts.list());
  route('POST', /^\/api\/accounts$/, async (req) => accounts.add(await readBody(req)));
  route('DELETE', /^\/api\/accounts\/([\w-]+)$/, (req, url, res, [id]) => accounts.remove(id));
  route('POST', /^\/api\/accounts\/([\w-]+)\/(use|check|login)$/, (req, url, res, [id, action]) => {
    if (action === 'use') return accounts.use(id);
    if (action === 'check') return accounts.check(id);
    return accounts.openLogin(id);
  });

  // 정보 페이지
  route('GET', /^\/api\/info$/, () => {
    if (claudeVersion === null && !mock) {
      const r = spawnSync(config.claudeBin, ['--version'], { encoding: 'utf8', timeout: 8000, env: baseEnv(), shell: process.platform === 'win32' });
      claudeVersion = r.status === 0 ? r.stdout.trim() : '';
    }
    return {
      product: '포켓 컴퍼니 (Pocket Company)', app: APP_VERSION, version: SERVER_VERSION, mode, maker: 'ciny',
      os: `${os.type()} ${os.release()} (${process.platform}/${process.arch})`, node: process.version,
      claude: mock ? '(MOCK 모드)' : claudeVersion || '확인 실패',
    };
  });

  // 설정 (설정 창 6페이지, 페이지마다 저장)
  route('GET', /^\/api\/settings$/, () => publicSettings());
  route('PUT', /^\/api\/settings$/, async (req) => {
    saveFromScreen(await readBody(req));
    return publicSettings();
  });
  route('GET', /^\/api\/fs\/list$/, (req, url) => listDirs(url.searchParams.get('path') || config.projectRoot || ''));
  route('POST', /^\/api\/reset$/, async (req) => company.resetData(await readBody(req)));

  route('POST', /^\/api\/shutdown$/, (req, url, res) => {
    json(res, 200, { ok: true });
    shutdown();
    return undefined;
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    try {
      if (req.method === 'GET' && p === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ type: 'hello', mode, version: SERVER_VERSION, app: APP_VERSION })}\n\n`);
        clients.add(res);
        const ping = setInterval(() => send(res, ': ping\n\n'), 15000);
        const drop = () => {
          clearInterval(ping);
          clients.delete(res);
        };
        req.on('close', drop);
        res.on('close', drop);
        res.on('error', drop);
        return;
      }
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = p.match(r.re);
        if (!m) continue;
        const out = await r.fn(req, url, res, m.slice(1));
        if (out !== undefined) json(res, 200, out);
        return;
      }
      if (req.method === 'GET' && !p.startsWith('/api/')) return serveStatic(req, res, p);
      return json(res, 404, { error: 'not found' });
    } catch (e) {
      const code = e.code >= 400 && e.code < 600 ? e.code : 500;
      if (!res.headersSent) json(res, code, { error: e.message, ...(e.needsSetup ? { needsSetup: true } : {}) });
    }
  });

  let closing = false;
  function shutdown() {
    if (closing) return;
    closing = true;
    agents.stopAll();
    for (const c of clients) {
      try { c.end(); } catch {}
    }
    server.close();
    try { fs.unlinkSync(path.join(root, 'logs', 'server.json')); } catch {}
    setTimeout(() => process.exit(0), 500).unref();
  }

  return { server, agents, company, staff, accounts, store, clients, get config() { return config; }, mode, shutdown, paths };
}

if (require.main === module) {
  const mock = process.argv.includes('--mock');
  const pi = process.argv.indexOf('--port');
  const app = createServer({ mock });
  const port = pi !== -1 ? Number(process.argv[pi + 1]) : app.config.port;
  app.server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `포트 ${port} 사용 중. stop 후 다시 실행할 것.` : e.message);
    process.exit(1);
  });
  app.server.listen(port, '127.0.0.1', () => {
    fs.mkdirSync(path.join(ROOT, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'logs', 'server.json'), JSON.stringify({ pid: process.pid, port, mode: app.mode }));
    console.log(`[${new Date().toISOString()}] ${app.config.companyName} v${APP_VERSION} (${app.mode}) http://localhost:${port}`);
  });
  process.on('SIGTERM', app.shutdown);
  process.on('SIGINT', app.shutdown);
}

module.exports = { createServer, APP_VERSION, SERVER_VERSION };
