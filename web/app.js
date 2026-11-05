'use strict';
// 화면 전체: 상태·실시간 이벤트, 헤더(프로젝트·업무·승인·사용량), 대시보드, 사내 메신저, 채팅 입력, 승인 카드,
// 업무 목록, 직원 상세 패널, 설정 창(6페이지).

const CLIENT_VERSION = 6; // server/index.js의 SERVER_VERSION과 맞출 것
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const TAGS = ['요청', '보고', '메모', '잡담', '빠른 작업', '승인'];
const STATUS_KO = { idle: '대기', thinking: '생각 중', working: '작업 중', chatting: '잡담 중', error: '오류' };
const TASK_KO = { queued: '대기', running: '진행 중', paused: '일시 정지', waiting_approval: '승인 대기', needs_decision: '판단 필요', interrupted: '중단됨', vacation_wait: '휴가 대기', limit_wait: '한도 대기', done: '완료', cancelled: '취소됨' };
const STAGE_KO = { plan: '계획', approval: '승인', report: '보고', review: '검토', test: '테스트', skip: '건너뜀' };
const EMP_KO = { employed: '재직', vacation: '휴가', vacant: '공석' };
const ACT_KO = { read: '파일 읽기', edit: '코드 수정', command: '명령 실행', tool: '도구', blocked: '차단' };
const TOOL_KINDS = new Set(Object.keys(ACT_KO));
const OPEN_TASK = new Set(['queued', 'running', 'paused', 'waiting_approval', 'needs_decision', 'interrupted', 'vacation_wait', 'limit_wait']);
const MAX_FILES = 10;
const MAX_SIZE = 50 * 1024 * 1024;

const S = {
  state: null, staff: {}, tasks: [], projects: [], activeProjectId: null, messages: [],
  filters: { date: '', scope: 'all', tags: new Set() }, attachments: [], newTask: false, urgent: false,
  detail: null, detailTab: 'chat', unread: 0,
};
let office;

async function api(method, path, body) {
  const res = await fetch(path, { method, body: body === undefined ? undefined : (body instanceof Blob ? body : JSON.stringify(body)) });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) throw Object.assign(new Error((data && data.error) || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'err' ? 6000 : 3500);
}

// ------------------------------------------------------------------ 알림 (승인 요청·판단 필요·한도 대기·완료)
// 소리는 Web Audio로 직접 만든다(파일 없음). 브라우저 알림은 다른 창을 보고 있을 때만 띄운다.
// 소리·알림 권한은 사용자가 화면을 한 번 누른 뒤에야 쓸 수 있어서 첫 클릭 때 준비한다.
const NOTIFY = {
  waiting_approval: { title: '승인 요청', tone: [660, 880] },
  needs_decision: { title: '판단 필요', tone: [520, 390] },
  limit_wait: { title: '사용 한도 대기', tone: [520, 390] },
  done: { title: '완료 보고', tone: [523, 659, 784] },
};
let audioCtx = null;
document.addEventListener('pointerdown', () => {
  const u = (S.state && S.state.ui) || {};
  try { audioCtx ||= new AudioContext(); } catch {}
  if (u.notifyDesktop !== false && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}, { once: true });

function beep(tones) {
  if (!audioCtx) return;
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  const t0 = audioCtx.currentTime;
  tones.forEach((f, i) => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    const at = t0 + i * 0.13;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.18, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    o.connect(g).connect(audioCtx.destination);
    o.start(at);
    o.stop(at + 0.25);
  });
}

function notifyTask(t) {
  const n = NOTIFY[t.status];
  if (!n) return;
  const u = S.state.ui || {};
  if (u.notifySound !== false) beep(n.tone);
  if (u.notifyDesktop === false || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (!document.hidden && document.hasFocus()) return;
  const body = t.status === 'done' ? `${t.id} ${t.title}` : `${t.id} ${t.title}${t.decision ? `\n${t.decision.reason}` : ''}`;
  try {
    const note = new Notification(`${S.state.companyName} · ${n.title}`, { body: body.slice(0, 180), tag: `${t.id}:${t.status}`, icon: 'logo.svg' });
    note.onclick = () => {
      window.focus();
      openTask(t.id);
      note.close();
    };
  } catch {}
}

// 대표가 볼 일이 남은 업무 수 (탭 제목 앞에 표시)
const attentionCount = () => S.tasks.filter((t) => ['waiting_approval', 'needs_decision', 'limit_wait'].includes(t.status)
  || (t.status === 'done' && t.reportSeen === false)).length;

// sid: 쪽지에 남은 재직 기록 ID. 해고된 직원이면 그때 이름과 "(퇴사)"로 보여준다
function who(id, sid) {
  if (id === 'ceo') return { label: `${S.state.ceoName}님`, color: '#22C55E' };
  const gone = sid && S.state.formerStaff && S.state.formerStaff[sid];
  if (gone) return { label: `${(S.staff[id] || {}).title || id} ${gone.name} (퇴사)`, color: gone.color || '#8b90a0', former: true };
  const s = S.staff[id];
  return s ? { label: `${s.title} ${s.name}`, color: s.color } : { label: id, color: '#8b90a0' };
}
const fmtTokens = (n) => (n >= 10000 ? `${(n / 10000).toFixed(1)}만` : String(n || 0));
const hhmm = (iso) => (iso ? new Date(iso).toTimeString().slice(0, 5) : '');
function elapsed(from, to) {
  if (!from) return '';
  const s = Math.max(0, Math.round(((to ? new Date(to) : new Date()) - new Date(from)) / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분` : s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`;
}
const project = (id) => S.projects.find((p) => p.id === id);

// ------------------------------------------------------------------ 상태
async function loadState({ quiet = false } = {}) {
  const st = await api('GET', '/api/state');
  S.state = st;
  S.staff = Object.fromEntries(st.staff.map((s) => [s.id, s]));
  S.tasks = st.tasks;
  S.projects = st.projects;
  S.activeProjectId = st.activeProjectId;
  S.messages = st.messages;
  if (office) {
    office.setUi(st.ui, st.funLLM);
    if (!replay) {
      office.setStaff(st.staff);
      office.setTasks(S.tasks);
    }
  }
  setupVoice();
  renderHeader();
  renderBanners();
  renderScope();
  renderApproval();
  renderReportCard();
  renderDashboard();
  placeholder();
  if (S.detail && !S.staff[S.detail]) closeDetail();
  else if (S.detail && !quiet) renderDetail();
}

let stateTimer = null;
function scheduleState() {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => loadState().catch(() => {}), 250);
}

// ------------------------------------------------------------------ 헤더
function renderHeader() {
  const st = S.state;
  $('#company').textContent = st.companyName;
  const att = attentionCount();
  document.title = att ? `(${att}) ${st.companyName}` : st.companyName;
  $('#ver').textContent = `v${st.app}`;
  $('#mode').textContent = st.mode === 'mock' ? 'MOCK 모드' : '';
  const p = project(S.activeProjectId);
  $('#projId').textContent = p ? p.id : '';
  $('#projName').textContent = p ? p.name : '프로젝트 없음';
  const n = (f) => S.tasks.filter(f).length;
  const running = n((t) => ['running', 'queued', 'paused'].includes(t.status));
  const decide = n((t) => ['needs_decision', 'interrupted'].includes(t.status));
  const vac = n((t) => ['vacation_wait', 'limit_wait'].includes(t.status));
  const waiting = S.tasks.filter((t) => t.status === 'waiting_approval');
  $('#taskChip').textContent = `업무 진행 ${running}${decide ? ` · 판단 필요 ${decide}` : ''}${vac ? ` · 대기 ${vac}` : ''} · 전체 ${S.tasks.length}`;
  $('#approvalBadge').classList.toggle('hidden', !waiting.length);
  $('#approvalBadge').textContent = `승인 대기 ${waiting.length}`;
  const u = st.usageToday;
  $('#usage').textContent = u ? `오늘 ${fmtTokens(u.tokens)} 토큰 · $${u.costUsd.toFixed(2)} · ${u.runs}회` : '오늘 사용 없음';
  // 하루 사용 상한: 80%부터 표시
  const dl = st.dailyLimit || {};
  const ratio = Math.max(dl.tokens ? (u ? u.tokens : 0) / dl.tokens : 0, dl.costUsd ? (u ? u.costUsd : 0) / dl.costUsd : 0);
  const capText = ratio >= 1 ? ' · 하루 상한 도달' : ratio >= 0.8 ? ` · 하루 상한 ${Math.round(ratio * 100)}%` : '';
  $('#usage').textContent += capText;
  // 사용 한도: Claude Code가 경고·초과일 때만 사용률을 알려준다 (정상일 때는 남은 양을 알 수 없음)
  const rl = st.rateLimit;
  const RL_KO = { five_hour: '5시간', seven_day: '주간', seven_day_opus: '주간(Opus)', seven_day_sonnet: '주간(Sonnet)', overage: '추가 사용' };
  const rlName = rl ? `${RL_KO[rl.rateLimitType] || rl.rateLimitType || ''} 한도` : '';
  const rlReset = rl && rl.resetsAt ? ` · ${new Date(rl.resetsAt * (rl.resetsAt < 1e12 ? 1000 : 1)).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} 초기화` : '';
  const rlText = !rl ? '' : rl.status === 'rejected' ? ` · ${rlName} 초과` : rl.status === 'allowed_warning' ? ` · ${rlName}${rl.utilization ? ` ${Math.round(rl.utilization * 100)}%` : ' 경고'}` : '';
  $('#usage').textContent += rlText;
  $('#usage').classList.toggle('warn', !!(rlText || capText));
  $('#usage').title = `오늘 사용량 · AI 계정: ${st.account || '-'}${rl ? `\n${rlName}: ${rl.status === 'allowed' ? '정상' : rl.status === 'allowed_warning' ? '경고' : '초과'}${rlReset}` : ''}`
    + '\n(남은 양은 경고·초과일 때만 Claude Code가 알려줌)';
}

function renderBanners() {
  const b = [];
  if (S.linkDown) b.push('<div class="banner red">서버와 실시간 연결이 끊겼어요. 다시 연결하는 중… 서버를 껐다면 start.sh / start.bat으로 켜세요. 연결되면 화면을 새 상태로 맞춰요.</div>');
  if (S.versionMismatch) b.push(`<div class="banner red">화면과 서버 버전이 달라요 (화면 ${CLIENT_VERSION} / 서버 ${S.versionMismatch}). 서버를 다시 실행(start.sh / start.bat)한 뒤 새로고침하세요.</div>`);
  const pr = S.state.projectRoot;
  const lim = S.state.limit;
  if (lim) b.push(`<div class="banner warn">사용 한도에 걸려 ${hhmm(lim.until)}까지 기다려요. 그때 ${esc(lim.taskId)}을(를) 멈춘 단계부터 자동으로 이어서 진행하고, 그동안 새 단계는 시작하지 않아요. <button class="ghost-btn" data-limit-retry>지금 다시 시도</button></div>`);
  if (pr && !pr.ok) b.push(`<div class="banner warn">${esc(pr.reason)} 경로를 지정하기 전까지 업무는 진행되지 않아요. <button class="ghost-btn" data-open-settings>설정 열기</button></div>`);
  $('#banners').innerHTML = b.join('');
  const btn = $('#banners [data-open-settings]');
  if (btn) btn.onclick = () => openSettings('basic');
  const retry = $('#banners [data-limit-retry]');
  if (retry) retry.onclick = () => api('POST', `/api/tasks/${lim.taskId}/resume`).then(() => toast('다시 시도함')).catch((e) => toast(e.message, 'err'));
}

// ------------------------------------------------------------------ 프로젝트
function renderProjMenu() {
  const live = S.projects.filter((p) => !p.deleted);
  const open = (id) => S.tasks.filter((t) => t.projectId === id && !['done', 'cancelled'].includes(t.status)).length;
  $('#projMenu').innerHTML = '<div class="menu-h">프로젝트 전환</div>'
    + (live.length ? live.map((p) => `
      <div class="proj-item ${p.id === S.activeProjectId ? 'on' : ''}">
        <button class="proj-pick" data-pick="${p.id}"><span class="task-id">${p.id}</span> ${esc(p.name)} ${open(p.id) ? `<span class="badge">진행 ${open(p.id)}</span>` : ''}
          <small>${p.refPath ? esc(p.refPath) : '참고 경로 없음'}</small></button>
        <button class="proj-act" data-files="${p.id}">결과물</button>
        <button class="proj-act" data-edit="${p.id}">수정</button>
        <button class="proj-act danger" data-del="${p.id}">삭제</button>
      </div>`).join('') : '<div class="empty">프로젝트가 없어요. 지시를 보내면 기본 프로젝트가 생겨요.</div>')
    + '<button class="proj-add" data-add>+ 프로젝트 추가</button>';
}

$('#projBtn').onclick = (e) => {
  e.stopPropagation();
  renderProjMenu();
  $('#projMenu').classList.toggle('hidden');
};
document.addEventListener('click', (e) => {
  if (!e.target.closest('#projMenu')) $('#projMenu').classList.add('hidden');
});
$('#projMenu').onclick = async (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  $('#projMenu').classList.add('hidden');
  try {
    if (t.dataset.pick) {
      await api('POST', `/api/projects/${t.dataset.pick}/select`);
      toast(`${project(t.dataset.pick).name}(으)로 전환`);
    } else if (t.dataset.files) openFiles(t.dataset.files);
    else if (t.dataset.edit) openProjectForm(project(t.dataset.edit));
    else if (t.dataset.del) openProjectDelete(project(t.dataset.del));
    else if (t.dataset.add !== undefined) openProjectForm(null);
  } catch (err) {
    toast(err.message, 'err');
  }
};

function modal(html) {
  $('#modalBox').className = 'modal-box';
  $('#modalBox').innerHTML = html;
  $('#modal').classList.remove('hidden');
  return $('#modalBox');
}
function closeModal() {
  $('#modal').classList.add('hidden');
}
$('#modal').onclick = (e) => {
  if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal();
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});

// 경로 고르기: 기준 폴더의 하위 폴더 목록
async function pathPicker(box, input) {
  const list = box.querySelector('.dirs');
  const base = input.value.trim() || (S.state.projectRoot && S.state.projectRoot.path) || '';
  try {
    const r = await api('GET', `/api/fs/list?path=${encodeURIComponent(base)}`);
    input.value = r.path;
    list.innerHTML = `<button data-up>.. 위로</button>` + r.dirs.map((d) => `<button data-d="${esc(d)}">${esc(d)}</button>`).join('');
    list.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const sep = r.path.includes('\\') ? '\\' : '/';
      input.value = b.dataset.up !== undefined ? r.path.replace(/[\\/][^\\/]+$/, '') || sep : `${r.path.replace(/[\\/]$/, '')}${sep}${b.dataset.d}`;
      pathPicker(box, input);
    };
  } catch (err) {
    list.innerHTML = `<span class="dim">${esc(err.message)}</span>`;
  }
}

function openProjectForm(p) {
  const box = modal(`
    <h3>${p ? `프로젝트 설정 <span class="task-id">${p.id}</span>` : '프로젝트 추가'}</h3>
    <div class="row"><label>이름</label><input id="pfName" value="${esc(p ? p.name : '')}" placeholder="예: kbbk 이중화"></div>
    <div class="row"><label>참고 경로</label><input id="pfRef" value="${esc(p ? p.refPath : '')}" placeholder="실제 코드·문서를 읽을 폴더 (비워도 됨)"><button class="ghost-btn" id="pfPick">경로 확인</button></div>
    <div class="dirs"></div>
    <div class="row"><label>산출물 폴더</label><span class="dim">shared/${p ? p.id : '새 프로젝트 번호'}/ (항상 여기에 저장)</span></div>
    <div class="row top"><label>프로젝트 소개</label><textarea id="pfIntro" rows="3" maxlength="1000" placeholder="무엇을 만드는 프로젝트인지, 꼭 지킬 것 (직원 지시문마다 들어가요)">${esc(p ? p.intro || '' : '')}</textarea></div>
    <div class="row top"><label>프로젝트 메모</label><textarea id="pfMemo" rows="6" maxlength="3000" placeholder="업무가 끝날 때 총괄이 '알아둘 것'을 덧붙여요. 직접 고치거나 지워도 돼요">${esc(p ? p.memo || '' : '')}</textarea></div>
    <div class="row"><label></label><span class="dim">소개 1000자, 메모 3000자까지. 메모가 넘치면 오래된 줄부터 지워요.</span></div>
    <div class="foot"><button class="ghost-btn" data-close>취소</button><button class="primary" id="pfSave">저장</button></div>`);
  box.querySelector('#pfPick').onclick = () => pathPicker(box, box.querySelector('#pfRef'));
  box.querySelector('#pfSave').onclick = async () => {
    const body = {
      name: box.querySelector('#pfName').value, refPath: box.querySelector('#pfRef').value.trim(),
      intro: box.querySelector('#pfIntro').value, memo: box.querySelector('#pfMemo').value,
    };
    try {
      if (p) await api('PUT', `/api/projects/${p.id}`, body);
      else {
        const np = await api('POST', '/api/projects', body);
        await api('POST', `/api/projects/${np.id}/select`);
      }
      closeModal();
      toast(p ? '프로젝트 저장함' : '프로젝트 추가함');
    } catch (err) {
      toast(err.message, 'err');
    }
  };
}

// 결과물 보관함: 프로젝트 산출물 폴더(shared/P-xxxx)의 파일을 업무별로 묶어 보고, 글자 파일은 바로 열어 본다
const TEXT_EXT = /\.(md|txt|json|patch|diff|js|ts|css|html|csv|log|ya?ml|sh|py)$/i;
const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`);
// 직원이 만든 HTML·SVG는 격리된 화면에서 미리 본다: iframe sandbox(스크립트·같은 출처 없음) + 서버의 CSP sandbox
const PREVIEW_EXT = /\.(html?|svg)$/i;

async function openFiles(pid, focus, openRel) {
  let r;
  try { r = await api('GET', `/api/projects/${pid}/files`); } catch (e) { return toast(e.message, 'err'); }
  const groups = [];
  for (const f of r.files) {
    let g = groups.find((x) => x.key === f.group);
    if (!g) groups.push((g = { key: f.group, files: [] }));
    g.files.push(f);
  }
  const label = (k) => (!k ? '프로젝트 폴더' : k === 'quick' ? '빠른 작업' : k === 'uploads' ? '첨부' : `${k} ${r.titles[k] || ''}`);
  const box = modal(`<h3>결과물 <span class="task-id">${esc(r.project.id)}</span> ${esc(r.project.name)}</h3>
    <p class="dim">shared/${esc(r.project.id)}/ · 파일 ${r.total}개${r.total > r.files.length ? ` (최근 ${r.files.length}개만)` : ''} · 읽기 전용</p>
    ${groups.length ? `<div class="of-list">${groups.map((g) => `<div class="f-group ${g.key === focus ? 'focus' : ''}" data-g="${esc(g.key)}"><div class="f-h">${esc(label(g.key))}</div>
      ${g.files.map((f) => `<div class="f-row" data-rel="${esc(f.rel)}"><span class="f-name">${esc(f.name)}</span><span class="dim">${fmtSize(f.size)}</span><span class="dim">${new Date(f.mtime).getMonth() + 1}/${new Date(f.mtime).getDate()} ${hhmm(f.mtime)}</span></div>`).join('')}</div>`).join('')}</div>`
      : '<div class="empty">아직 결과물이 없어요</div>'}
    <div class="viewer hidden"><div class="v-h"><button class="ghost-btn" id="fBack">← 목록</button> <span id="fName"></span> <button class="ghost-btn hidden" id="fMode"></button> <a id="fRaw" target="_blank">새 창</a></div><pre id="fText"></pre><iframe id="fPrev" class="preview hidden" sandbox="" referrerpolicy="no-referrer" title="시안 미리보기"></iframe></div>
    <div class="foot"><button class="ghost-btn" data-close>닫기</button></div>`);
  const list = box.querySelector('.of-list');
  const viewer = box.querySelector('.viewer');
  box.querySelector('#fBack').onclick = () => { viewer.classList.add('hidden'); if (list) list.classList.remove('hidden'); };
  const pre = box.querySelector('#fText');
  const frame = box.querySelector('#fPrev');
  const modeBtn = box.querySelector('#fMode');
  const setMode = (preview) => {
    pre.classList.toggle('hidden', preview);
    frame.classList.toggle('hidden', !preview);
    modeBtn.textContent = preview ? '코드 보기' : '미리보기';
    modeBtn.dataset.preview = preview ? '1' : '';
  };
  modeBtn.onclick = () => setMode(!modeBtn.dataset.preview);
  const show = async (rel) => {
    const url = `/api/file?path=${encodeURIComponent(rel)}`;
    const canPreview = PREVIEW_EXT.test(rel);
    if (!TEXT_EXT.test(rel) && !canPreview) return window.open(url, '_blank');
    const text = await (await fetch(url)).text();
    box.querySelector('#fName').textContent = rel;
    box.querySelector('#fRaw').href = url;
    pre.textContent = text.length > 200000 ? `${text.slice(0, 200000)}\n… (이하 생략, 새 창에서 전체 보기)` : text;
    modeBtn.classList.toggle('hidden', !canPreview);
    frame.src = canPreview ? url : 'about:blank';
    setMode(canPreview);
    if (list) list.classList.add('hidden');
    viewer.classList.remove('hidden');
  };
  box.querySelectorAll('.f-row').forEach((row) => (row.onclick = () => show(row.dataset.rel)));
  if (openRel) return show(openRel);
  const f = focus && box.querySelector(`.f-group[data-g="${CSS.escape(focus)}"]`);
  if (f) f.scrollIntoView({ block: 'start' });
}

async function openProjectDelete(p) {
  let count = 0;
  try { count = (await api('GET', `/api/projects/${p.id}/open-tasks`)).count; } catch {}
  const box = modal(`
    <h3>프로젝트 삭제: ${esc(p.name)}</h3>
    <p>목록에서만 빠져요. <b>shared/${p.id}/ 산출물</b>과 참고 경로의 코드·문서는 그대로 남고, 업무 기록은 "(삭제됨)"으로 남아요.</p>
    ${count ? `<p style="color:var(--orange)">진행 중인 업무 ${count}건이 취소돼요.</p>` : ''}
    <div class="foot"><button class="ghost-btn" data-close>취소</button><button class="danger" id="pdOk">삭제</button></div>`);
  box.querySelector('#pdOk').onclick = async () => {
    try {
      const r = await api('DELETE', `/api/projects/${p.id}`);
      closeModal();
      toast(`삭제함${r.cancelled ? ` (업무 ${r.cancelled}건 취소)` : ''}`);
    } catch (err) {
      toast(err.message, 'err');
    }
  };
}

// ------------------------------------------------------------------ 설정 창 (SPEC §11): 6페이지, 페이지마다 저장
const SETTING_PAGES = [['basic', '기본 설정'], ['staff', '직원 설정'], ['models', '모델 설정'], ['accounts', 'AI 계정'], ['ui', 'UI 설정'], ['info', '정보']];
const COLOR_NAMES = { '#D9706A': '코랄', '#CF7A50': '피치', '#A8862A': '머스타드', '#579970': '세이지', '#3A9A90': '민트', '#4F94D4': '스카이', '#8A7BD6': '라벤더', '#B06FC4': '라일락', '#D46A92': '로즈', '#6F86A6': '슬레이트' };
const MODEL_CHOICES = ['sonnet', 'opus', 'haiku'];
let settingsPage = 'basic';

// 실수 방지: 4초 안에 한 번 더 눌러야 실행
function confirmTwice(btn, fn, prompt = '4초 안에 한 번 더 누르면 실행') {
  btn.onclick = async () => {
    if (!btn.dataset.armed) {
      btn.dataset.armed = '1';
      btn.dataset.label = btn.textContent;
      btn.textContent = prompt;
      btn.classList.add('armed');
      btn._t = setTimeout(() => {
        delete btn.dataset.armed;
        btn.textContent = btn.dataset.label;
        btn.classList.remove('armed');
      }, 4000);
      return;
    }
    clearTimeout(btn._t);
    delete btn.dataset.armed;
    btn.textContent = btn.dataset.label;
    btn.classList.remove('armed');
    try { await fn(); } catch (e) { toast(e.message, 'err'); }
  };
}

async function setVacation(id, on) {
  try {
    const r = await api('POST', `/api/staff/${id}/${on ? 'vacation' : 'return'}`);
    toast(!on ? `${who(id).label} 복귀` : r.state === 'leaving' ? `${who(id).label} 하던 일을 마치고 휴가를 떠나요` : `${who(id).label} 휴가 보냄`);
  } catch (e) {
    toast(e.message, 'err');
  }
}

function portrait(cv, idx, scale = 2) {
  const c = cv.getContext('2d');
  c.imageSmoothingEnabled = false;
  c.clearRect(0, 0, cv.width, cv.height);
  c.drawImage(Sprites.character(idx || 0, 'down', 'stand'), 0, 0, 16 * scale, 24 * scale);
}

async function openSettings(page) {
  if (typeof page === 'string') settingsPage = page;
  const box = modal(`<div class="settings"><nav>${SETTING_PAGES.map(([k, l]) => `<button data-page="${k}" class="${k === settingsPage ? 'on' : ''}">${l}</button>`).join('')}</nav>
    <section id="setBody"><div class="dim">불러오는 중…</div></section></div>`);
  box.classList.add('wide');
  box.querySelector('nav').onclick = (e) => {
    const b = e.target.closest('[data-page]');
    if (b) openSettings(b.dataset.page);
  };
  const body = box.querySelector('#setBody');
  try {
    const st = await api('GET', '/api/settings');
    await SETTINGS_RENDER[settingsPage](body, st);
  } catch (e) {
    body.innerHTML = `<div class="act err">${esc(e.message)}</div>`;
  }
}

async function saveSettings(patch, msg = '저장함') {
  const r = await api('PUT', '/api/settings', patch);
  toast(msg);
  return r;
}

const SETTINGS_RENDER = {
  basic(body, st) {
    body.innerHTML = `<h3>기본 설정</h3>
      <div class="row"><label>회사 이름</label><input id="sCo" value="${esc(st.companyName)}"></div>
      <div class="row"><label>대표 이름</label><input id="sCeo" value="${esc(st.ceoName)}"><span class="dim" id="sCeoHint">직원들이 "${esc(st.ceoName)}님"으로 불러요</span></div>
      <div class="row"><label>프로젝트 경로</label><input id="sRoot" value="${esc(st.projectRoot || '')}" placeholder="작업할 프로젝트들이 있는 폴더"><button class="ghost-btn" id="sPick">경로 확인</button></div>
      <div class="dirs"></div>
      ${st.projectRootStatus.ok ? '' : `<p class="warn-text">${esc(st.projectRootStatus.reason)}</p>`}
      <div class="row"><label>claude 실행 파일</label><input id="sBin" value="${esc(st.claudeBin || 'claude')}"><span class="dim">안 되면 전체 경로 (which claude / where claude)</span></div>
      <p class="dim">설정은 이 PC 전용(config.local.json)으로 저장되고, 다음 작업부터 바로 적용돼요.</p>
      <div class="foot"><button class="primary" id="sSave">저장</button></div>
      <div class="danger-zone"><h4>데이터 초기화</h4>
        <p class="dim">설정, 직원 설정, AI 계정은 지워지지 않아요.${S.state.mode === 'mock' ? ' 지금은 MOCK 모드라 MOCK 기록만 지워져요.' : ''}</p>
        <label><input type="checkbox" data-w="tasks" checked> 업무 기록 <span class="dim">업무 목록, 사내 메신저 기록, 직원 활동 기록</span></label>
        <label><input type="checkbox" data-w="memory" checked> 직원 기억 <span class="dim">업무 대화와 사적 대화 기억</span></label>
        <label><input type="checkbox" data-w="outputs" checked> 업무 산출물 <span class="dim">shared/, roles/*/outputs/ 안의 파일 (첨부 포함)</span></label>
        <label><input type="checkbox" data-w="usage" checked> 사용량 <span class="dim">토큰 사용량 기록</span></label>
        <div class="foot"><button class="danger" id="sReset">히스토리 전체 초기화</button></div></div>`;
    body.querySelector('#sCeo').oninput = (e) => (body.querySelector('#sCeoHint').textContent = `직원들이 "${e.target.value.trim()}님"으로 불러요`);
    body.querySelector('#sPick').onclick = () => pathPicker(body, body.querySelector('#sRoot'));
    body.querySelector('#sSave').onclick = async () => {
      try {
        const r = await api('PUT', '/api/settings', {
          companyName: body.querySelector('#sCo').value, ceoName: body.querySelector('#sCeo').value,
          projectRoot: body.querySelector('#sRoot').value.trim(), claudeBin: body.querySelector('#sBin').value.trim(),
        });
        toast(r.projectRootStatus.ok ? '저장함' : `저장함 · ${r.projectRootStatus.reason}`, r.projectRootStatus.ok ? '' : 'warn');
        openSettings('basic');
      } catch (e) {
        toast(e.message, 'err');
      }
    };
    confirmTwice(body.querySelector('#sReset'), async () => {
      const what = {};
      body.querySelectorAll('[data-w]').forEach((c) => (what[c.dataset.w] = c.checked));
      if (!Object.values(what).some(Boolean)) return toast('지울 항목을 하나 이상 고를 것', 'warn');
      const r = await api('POST', '/api/reset', what);
      try { sessionStorage.setItem('resetDone', JSON.stringify(r)); } catch {}
      location.reload();
    }, '4초 안에 한 번 더 누르면 지워요');
  },

  staff(body, st) {
    const staff = S.state.staff;
    const headcount = staff.filter((x) => x.employment !== 'vacant').length;
    const draft = Object.fromEntries(staff.map((s) => [s.id, { name: s.name, gender: s.gender || '여', character: s.character || 0, color: s.color, toneMemo: s.toneMemo || '' }]));
    const used = (k, id) => staff.filter((x) => x.id !== id && x.employment !== 'vacant').map((x) => draft[x.id][k]);
    for (const s of staff) {
      if (s.employment !== 'vacant') continue;
      // 공석 자리 채용 기본값: 아무도 안 쓰는 캐릭터·색
      const d = draft[s.id];
      d.name = '';
      if (used('character', s.id).includes(d.character)) d.character = [...Array(12).keys()].find((i) => !used('character', s.id).includes(i)) ?? 0;
      if (used('color', s.id).includes(d.color)) d.color = st.palette.find((c) => !used('color', s.id).includes(c)) || d.color;
    }
    const card = (s) => {
      const d = draft[s.id];
      const vacant = s.employment === 'vacant';
      return `<div class="staff-card ${s.employment}" data-id="${s.id}">
        <div class="sc-head"><canvas class="sc-por" width="32" height="48"></canvas>
          <span class="nametag" style="background:${d.color}">${esc(s.title)} ${esc(d.name || '(공석)')}</span>
          <span class="pill ${s.employment}">${EMP_KO[s.employment]}</span><span class="spacer"></span>
          ${vacant ? '' : s.id === 'pm' ? '<span class="dim">총괄은 필수 직원 · 해고·휴가 불가</span>'
            : `<button class="ghost-btn" data-act="vac">${s.employment === 'vacation' ? '복귀' : '휴가 보내기'}</button>${s.id === 'developer' ? '<span class="dim">개발은 필수 직원 · 해고 불가</span>'
              : `<button class="danger" data-act="fire" ${headcount <= 2 ? `disabled title="직원은 최소 2명이 필요해요"` : ''}>해고</button>`}`}</div>
        <div class="row"><label>이름</label><input data-f="name" value="${esc(d.name)}" placeholder="${vacant ? '새 직원 이름' : ''}">
          <select data-f="gender">${['여', '남'].map((g) => `<option ${g === d.gender ? 'selected' : ''}>${g}</option>`).join('')}</select></div>
        <div class="row"><label>캐릭터</label><div class="chars">${[...Array(12).keys()].map((i) => `<canvas width="32" height="48" data-ch="${i}" class="${i === d.character ? 'on' : ''}" title="캐릭터 ${i + 1}"></canvas>`).join('')}</div></div>
        <div class="row"><label>이름표 색</label><div class="swatches">${st.palette.map((c) => `<button data-color="${c}" class="${c === d.color ? 'on' : ''}" style="background:${c}" title="${COLOR_NAMES[c] || c}"></button>`).join('')}</div></div>
        <div class="row"><label>말투 메모</label><input data-f="toneMemo" value="${esc(d.toneMemo)}" placeholder="성격·입버릇"></div>
        ${vacant ? `<div class="foot">${headcount >= 5 ? '<span class="dim">직원은 최대 5명이에요. 한 명을 해고해야 채용할 수 있어요</span>' : ''}<button class="primary" data-act="hire" ${headcount >= 5 ? 'disabled' : ''}>채용</button></div>` : ''}</div>`;
    };
    body.innerHTML = `<h3>직원 설정</h3><p class="dim">저장하면 사무실 캐릭터·이름표·이름이 바로 바뀌고, 역할 폴더의 PERSONA.md가 다시 만들어져요.</p>
      <p class="dim">직원은 2~5명(지금 ${headcount}명). 총괄·개발은 필수예요. 빈 자리와 휴가 중인 자리의 단계는 다른 방법으로 대신하고 보고서에 적어요(개발이 없으면 대표 판단).</p>
      ${headcount > 5 ? `<p class="warn-text">지금 직원이 ${headcount}명이라 최대 5명을 넘어요. 그대로 일할 수는 있지만, 새로 채용하려면 먼저 해고해야 해요.</p>` : ''}
      ${staff.map(card).join('')}
      <div class="foot"><button class="primary" id="stSave">직원 설정 저장</button></div>
      <div class="danger-zone"><h4>전체 기억 초기화</h4><p class="dim">모든 직원의 업무·사적 대화 기억을 지워요. 작업 중인 직원은 건너뛰어요.</p>
        <div class="foot"><button class="danger" id="stForget">전체 기억 초기화</button></div></div>`;
    const paint = (el, id) => {
      const d = draft[id];
      portrait(el.querySelector('.sc-por'), d.character);
      el.querySelector('.nametag').style.background = d.color;
      el.querySelector('.nametag').textContent = `${S.staff[id].title} ${d.name || '(공석)'}`;
      el.querySelectorAll('[data-ch]').forEach((cv) => cv.classList.toggle('on', Number(cv.dataset.ch) === d.character));
      el.querySelectorAll('[data-color]').forEach((b) => b.classList.toggle('on', b.dataset.color === d.color));
    };
    body.querySelectorAll('.staff-card').forEach((el) => {
      const id = el.dataset.id;
      el.querySelectorAll('[data-ch]').forEach((cv) => portrait(cv, Number(cv.dataset.ch)));
      paint(el, id);
      el.oninput = (e) => {
        const f = e.target.dataset.f;
        if (f) draft[id][f] = e.target.value;
        paint(el, id);
      };
      el.onchange = el.oninput;
      el.onclick = async (e) => {
        const ch = e.target.closest('[data-ch]');
        const col = e.target.closest('[data-color]');
        if (ch) draft[id].character = Number(ch.dataset.ch);
        if (col) draft[id].color = col.dataset.color;
        if (ch || col) return paint(el, id);
        const act = e.target.closest('[data-act]');
        if (!act) return;
        if (act.dataset.act === 'vac') {
          await setVacation(id, S.staff[id].employment !== 'vacation');
          await loadState();
          openSettings('staff');
        } else if (act.dataset.act === 'hire') {
          try {
            await api('POST', `/api/staff/${id}/hire`, draft[id]);
            await loadState();
            toast(`${S.staff[id].title} ${draft[id].name} 채용함`);
            openSettings('staff');
          } catch (err) {
            toast(err.message, 'err');
          }
        }
      };
      const fire = el.querySelector('[data-act="fire"]');
      if (fire) confirmTwice(fire, async () => {
        await api('POST', `/api/staff/${id}/fire`);
        await loadState();
        toast(`${S.staff[id].title} ${draft[id].name} 해고함`, 'warn');
        openSettings('staff');
      }, '4초 안에 한 번 더');
    });
    body.querySelector('#stSave').onclick = async () => {
      const roles = {};
      for (const s of staff) if (s.employment !== 'vacant') roles[s.id] = { ...draft[s.id], name: draft[s.id].name.trim() };
      try {
        await saveSettings({ roles });
      } catch (e) {
        toast(e.message, 'err');
      }
    };
    confirmTwice(body.querySelector('#stForget'), async () => {
      const r = await api('POST', '/api/memory/reset-all');
      toast(r.skipped.length ? `기억 초기화함 (작업 중이라 제외: ${r.skipped.map((x) => who(x).label).join(', ')})` : '전체 기억 초기화함', r.skipped.length ? 'warn' : '');
    }, '4초 안에 한 번 더 누르면 지워요');
  },

  models(body, st) {
    const opt = (v) => `<datalist id="modelList">${MODEL_CHOICES.map((m) => `<option value="${m}">`).join('')}</datalist>`;
    body.innerHTML = `<h3>모델 설정</h3>${opt()}
      <p class="dim">sonnet / opus / haiku 또는 전체 모델 이름. 다음 실행부터 바로 적용돼요.</p>
      ${S.state.staff.map((s) => `<div class="row"><label>${esc(s.title)}</label><input list="modelList" data-m="${s.id}" value="${esc(st.models[s.id] || 'sonnet')}"><span class="dim">${esc(s.name || '(공석)')}</span></div>`).join('')}
      <div class="row"><label>사적 대화·놀이</label><input list="modelList" id="mChat" value="${esc(st.chatModel)}"></div>
      <div class="row"><label>AI 놀이 대사</label><label class="check"><input type="checkbox" id="mFun" ${st.funLLM !== false ? 'checked' : ''}> 책장·테이블에서 AI가 대사를 만듦 (끄면 준비된 대사만)</label></div>
      <div class="row"><label>최대 단계 수</label>업무 <input type="number" id="mTask" min="1" max="200" value="${st.maxSteps.task}" class="num"> 빠른 작업 <input type="number" id="mQuick" min="1" max="200" value="${st.maxSteps.quick}" class="num"><span class="dim">한 번 실행에서 넘으면 그 자리에서 멈춤</span></div>
      <div class="row"><label>되돌림 횟수</label><input type="number" id="mRetry" min="0" max="20" value="${st.testRetries}" class="num"><span class="dim">테스트 실패·검토 반려 자동 되돌림 상한</span></div>
      <h4>토큰 절약</h4>
      <div class="row"><label>업무별 대화</label><label class="check"><input type="checkbox" id="mPerTask" ${st.sessionPerTask !== false ? 'checked' : ''}> 업무마다 새 대화로 시작 <span class="dim">(권장. 다른 업무의 긴 대화를 다시 읽지 않음)</span></label></div>
      <div class="row"><label>대화 길이 한도</label><input type="number" id="mCtx" min="20" max="800" step="10" value="${st.maxContextK || 150}" class="num"> k 토큰 <span class="dim">넘으면 새 대화로 이어서 시작</span></div>
      <h4>하루 사용 상한</h4>
      <div class="row"><label>토큰</label><input type="number" id="mDayTok" min="0" step="100000" value="${(st.dailyLimit || {}).tokens || 0}" class="num wide"> <span class="dim">0이면 끔</span></div>
      <div class="row"><label>금액</label>$ <input type="number" id="mDayUsd" min="0" step="0.5" value="${(st.dailyLimit || {}).costUsd || 0}" class="num"> <span class="dim">0이면 끔. Claude Code가 알려주는 API 요금 기준이라 구독 계정은 추정치</span></div>
      <p class="dim">오늘 사용량이 상한에 닿으면 새 단계·빠른 작업을 시작하지 않고 대표 판단을 요청해요. 사적 대화는 그대로 돼요.</p>
      <div class="foot"><button class="primary" id="mSave">저장</button></div>`;
    body.querySelector('#mSave').onclick = async () => {
      const models = {};
      body.querySelectorAll('[data-m]').forEach((i) => (models[i.dataset.m] = i.value.trim()));
      try {
        await saveSettings({
          models, chatModel: body.querySelector('#mChat').value.trim(), funLLM: body.querySelector('#mFun').checked,
          maxSteps: { task: Number(body.querySelector('#mTask').value), quick: Number(body.querySelector('#mQuick').value) },
          testRetries: Number(body.querySelector('#mRetry').value),
          sessionPerTask: body.querySelector('#mPerTask').checked, maxContextK: Number(body.querySelector('#mCtx').value),
          dailyLimit: { tokens: Number(body.querySelector('#mDayTok').value || 0), costUsd: Number(body.querySelector('#mDayUsd').value || 0) },
        });
      } catch (e) {
        toast(e.message, 'err');
      }
    };
  },

  async accounts(body) {
    const list = await api('GET', '/api/accounts');
    body.innerHTML = `<h3>AI 계정</h3>
      <p class="dim">고른 계정(사용 중)으로 업무·사적 대화·놀이 대사를 모두 실행해요. "이 PC 로그인"은 이 PC 터미널에서 로그인한 Claude 그대로이고, 추가한 구독 계정은 계정마다 설정 폴더를 따로 써요. 사용 중인 계정만 빼고 모두 지울 수 있어요.</p>
      ${list.map((a) => `<div class="acct ${a.active ? 'on' : ''}" data-id="${esc(a.id)}">
        <div><b>${esc(a.name)}</b> <span class="dim">${a.type === 'apikey' ? `API 키 ${esc(a.apiKeyHint || '')}` : '구독 로그인'}</span> ${a.active ? '<span class="badge">사용 중</span>' : ''}</div>
        <div class="acct-btns">${a.active ? '' : '<button class="ghost-btn" data-a="use">사용</button>'}<button class="ghost-btn" data-a="check">연결 확인</button>
          ${a.type === 'subscription' ? '<button class="ghost-btn" data-a="login">로그인 창 열기</button>' : ''}
          ${a.active ? '' : '<button class="danger" data-a="del">삭제</button>'}</div>
        <div class="acct-out dim"></div></div>`).join('')}
      <div class="danger-zone"><h4>계정 추가</h4>
        ${list.some((a) => a.id === 'default') ? '' : '<div class="row"><label>이 PC 로그인</label><span class="dim">이 PC 터미널에서 로그인한 Claude 그대로</span><button class="ghost-btn" id="aThisPc">다시 추가</button></div>'}
        <div class="row"><label>구독 계정</label><input id="aName" placeholder="이름 (예: 회사 계정)"><button class="ghost-btn" id="aSub">추가</button></div>
        <div class="row"><label>API 키 계정</label><input id="aKName" placeholder="이름"><input id="aKey" type="password" placeholder="sk-ant-… (이 PC의 config.local.json에만 저장)" autocomplete="off"><button class="ghost-btn" id="aKeyAdd">추가</button></div>
        <p class="dim">구독 계정을 추가한 뒤 '로그인 창 열기'로 그 계정에 로그인하고 '연결 확인'을 눌러요.</p></div>`;
    body.onclick = async (e) => {
      const b = e.target.closest('[data-a]');
      if (!b) return;
      const row = b.closest('.acct');
      const id = row.dataset.id;
      const out = row.querySelector('.acct-out');
      try {
        if (b.dataset.a === 'use') {
          await api('POST', `/api/accounts/${id}/use`);
          toast('계정 바꿈. 다음 실행부터 적용');
          return SETTINGS_RENDER.accounts(body);
        }
        if (b.dataset.a === 'del') {
          await api('DELETE', `/api/accounts/${id}`);
          toast('계정 삭제함');
          return SETTINGS_RENDER.accounts(body);
        }
        if (b.dataset.a === 'check') {
          out.textContent = '확인 중…';
          const r = await api('POST', `/api/accounts/${id}/check`);
          out.innerHTML = r.ok
            ? `<span class="ok-text">연결됨</span> ${esc(r.email || '')} ${esc(r.subscriptionType || r.authMethod || '')}${r.mock ? ' (MOCK)' : ''}`
            : `<span class="warn-text">연결 안 됨</span> ${esc(r.error || '로그인 필요')}`;
        }
        if (b.dataset.a === 'login') {
          const r = await api('POST', `/api/accounts/${id}/login`);
          out.innerHTML = `${r.opened ? '터미널 창을 열었어요. 로그인한 뒤 연결 확인을 누르세요.' : '터미널을 못 열었어요. 아래 명령을 직접 실행하세요.'}<code>${esc(r.command)}</code>`;
        }
      } catch (err) {
        toast(err.message, 'err');
      }
    };
    if (body.querySelector('#aThisPc')) body.querySelector('#aThisPc').onclick = async () => {
      try {
        await api('POST', '/api/accounts', { type: 'thispc' });
        toast('이 PC 로그인 계정 추가함');
        SETTINGS_RENDER.accounts(body);
      } catch (e) {
        toast(e.message, 'err');
      }
    };
    body.querySelector('#aSub').onclick = async () => {
      try {
        await api('POST', '/api/accounts', { type: 'subscription', name: body.querySelector('#aName').value });
        toast('구독 계정 추가함');
        SETTINGS_RENDER.accounts(body);
      } catch (e) {
        toast(e.message, 'err');
      }
    };
    body.querySelector('#aKeyAdd').onclick = async () => {
      try {
        await api('POST', '/api/accounts', { type: 'apikey', name: body.querySelector('#aKName').value, apiKey: body.querySelector('#aKey').value });
        toast('API 키 계정 추가함');
        SETTINGS_RENDER.accounts(body);
      } catch (e) {
        toast(e.message, 'err');
      }
    };
  },

  ui(body, st) {
    const u = st.ui || {};
    body.innerHTML = `<h3>UI 설정</h3>
      <div class="row"><label>메신저</label><label class="check"><input type="checkbox" id="uCol" ${u.messengerCollapsed ? 'checked' : ''}> 좌측 패널을 접힌 채로 시작</label></div>
      <div class="row"><label>말풍선 넘김</label><select id="uSpeed">${[['slow', '느리게'], ['normal', '보통'], ['fast', '빠르게']].map(([v, l]) => `<option value="${v}" ${u.bubbleSpeed === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="row"><label>기본 확대</label><select id="uZoom">${[0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3].map((z) => `<option value="${z}" ${Number(u.defaultZoom || 1) === z ? 'selected' : ''}>${z}배</option>`).join('')}</select><span class="dim">'맞춤' 버튼을 누르면 이 배율로</span></div>
      <div class="row"><label>알림 소리</label><label class="check"><input type="checkbox" id="uSound" ${u.notifySound !== false ? 'checked' : ''}> 승인 요청·판단 필요·완료 때 짧은 소리</label><button class="ghost-btn" id="uTest">들어보기</button></div>
      <div class="row"><label>브라우저 알림</label><label class="check"><input type="checkbox" id="uDesk" ${u.notifyDesktop !== false ? 'checked' : ''}> 다른 창을 보고 있을 때 알림</label><span class="dim" id="uPerm"></span></div>
      <div class="row"><label>음성 입력</label><label class="check"><input type="checkbox" id="uVoice" ${u.voiceInput !== false ? 'checked' : ''}> 입력창에 🎤 버튼</label><span class="dim">${Speech ? '브라우저가 소리를 자기 서버로 보내 글자로 바꿈' : '이 브라우저는 음성 인식을 지원하지 않음'}</span></div>
      <div class="row"><label>자유 시간까지</label><input type="number" id="uIdle" min="5" max="600" value="${u.idleDelaySec || 25}" class="num"> 초 <span class="dim">일이 끝나고 돌아다니기 시작할 때까지</span></div>
      <div class="foot"><button class="primary" id="uSave">저장</button></div>`;
    const perm = body.querySelector('#uPerm');
    perm.textContent = !('Notification' in window) ? '이 브라우저는 알림을 지원하지 않음'
      : Notification.permission === 'denied' ? '브라우저에서 알림이 차단됨 (주소창 왼쪽 사이트 설정에서 허용)' : Notification.permission === 'granted' ? '허용됨' : '저장하면 허용 여부를 물어요';
    body.querySelector('#uTest').onclick = () => {
      try { audioCtx ||= new AudioContext(); } catch {}
      beep(NOTIFY.waiting_approval.tone);
    };
    body.querySelector('#uSave').onclick = async () => {
      try {
        await saveSettings({ ui: {
          messengerCollapsed: body.querySelector('#uCol').checked, bubbleSpeed: body.querySelector('#uSpeed').value,
          defaultZoom: Number(body.querySelector('#uZoom').value), idleDelaySec: Number(body.querySelector('#uIdle').value),
          notifySound: body.querySelector('#uSound').checked, notifyDesktop: body.querySelector('#uDesk').checked,
          voiceInput: body.querySelector('#uVoice').checked,
        } });
        if (body.querySelector('#uDesk').checked && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
      } catch (e) {
        toast(e.message, 'err');
      }
    };
  },

  async info(body) {
    const i = await api('GET', '/api/info');
    body.innerHTML = `<div class="info"><img src="logo.svg" width="72" height="72" alt="">
      <h3>${esc(S.state.companyName)}</h3><div class="ver">v${esc(i.app)}</div>
      <div class="d-sum">
        <span class="k">프로그램</span><span>${esc(i.product)}</span>
        <span class="k">실행 모드</span><span>${i.mode === 'mock' ? 'MOCK' : '실제 Claude'}</span>
        <span class="k">OS</span><span>${esc(i.os)}</span>
        <span class="k">Node</span><span>${esc(i.node)}</span>
        <span class="k">Claude Code</span><span>${esc(i.claude)}</span>
        <span class="k">화면 호환</span><span>화면 ${CLIENT_VERSION} / 서버 ${i.version}</span>
        <span class="k">제작자</span><span>ciny</span>
      </div><p class="made">Made by ciny</p></div>`;
  },
};
$('#settingsBtn').onclick = openSettings;

// ------------------------------------------------------------------ 업무 목록·승인
// 바뀐 파일 목록 (서버가 git으로 확인한 것). short: 완료 보고 카드용 한 줄
const CH_KO = { M: '수정', A: '추가', D: '삭제', T: '형식', C: '복사', R: '이름' };
function changesHtml(t, short = false) {
  const ch = t.changes;
  if (!ch) return '';
  if (!ch.available) return short ? '' : `<p class="dim">변경 기록 없음: ${esc(ch.reason)}</p>`;
  if (ch.error) return `<p class="dim">${esc(ch.error)}</p>`;
  if (short) {
    if (!ch.count) return '<div class="ch-line dim">바뀐 파일 없음</div>';
    const names = ch.files.slice(0, 4).map((f) => f.path.split('/').pop()).join(', ');
    return `<div class="ch-line">바뀐 파일 ${ch.count}개: ${esc(names)}${ch.count > 4 ? ' …' : ''}${ch.undoneAt ? ' <span class="dim">(되돌림)</span>' : ''}</div>`;
  }
  if (!ch.count) return '<p><b>바뀐 파일</b> <span class="dim">없음 (git 기준)</span></p>';
  return `<p><b>바뀐 파일 ${ch.count}개</b> <span class="dim">git 기준</span>${ch.undoneAt ? ` <span class="st cancelled">되돌림 ${hhmm(ch.undoneAt)}</span>` : ''}
    ${ch.patchPath ? ` <a href="/api/file?path=${encodeURIComponent(ch.patchPath)}" target="_blank">패치 파일</a>` : ''}</p>
    <div class="ch-files">${ch.files.map((f) => `<div><span class="ch-st ${esc(f.status[0])}">${CH_KO[f.status[0]] || esc(f.status)}</span> ${esc(f.path)}</div>`).join('')}${ch.count > ch.files.length ? `<div class="dim">외 ${ch.count - ch.files.length}개</div>` : ''}</div>`;
}

function flowChips(t) {
  return `<div class="flow">${t.flow.map((f, i) => {
    const [kind, role, skip] = f.split(':');
    const label = kind === 'work' ? (S.staff[role] || {}).title : STAGE_KO[kind] || kind;
    const cls = skip ? 'skip' : i < t.stageIndex || t.status === 'done' ? 'past' : i === t.stageIndex && !['done', 'cancelled'].includes(t.status) ? 'cur' : '';
    return `<span class="${cls}">${esc(label)}</span>`;
  }).join('')}</div>`;
}

function openTaskList() {
  const rows = [...S.tasks].reverse();
  const box = modal(`<h3>업무 목록</h3>${rows.length ? `
    <table class="tasks"><tr><th>업무</th><th>제목</th><th>프로젝트</th><th>상태</th><th>진행 단계</th><th>경과</th><th>보고서</th></tr>
    ${rows.map((t) => {
      const p = project(t.projectId);
      return `<tr class="click" data-id="${t.id}"><td class="task-id">${t.id}</td><td>${esc(t.title)}</td>
        <td>${esc(p ? p.name : t.projectId)}${t.projectDeleted ? ' <span class="dim">(삭제됨)</span>' : ''}</td>
        <td><span class="st ${t.status}">${TASK_KO[t.status] || t.status}</span></td><td>${flowChips(t)}</td>
        <td class="dim">${elapsed(t.startedAt || t.createdAt, t.finishedAt)}</td><td>${t.reportPath ? '보기' : ''}</td></tr>`;
    }).join('')}</table>` : '<div class="empty">아직 업무가 없어요</div>'}
    <div class="foot"><button class="ghost-btn" data-close>닫기</button></div>`);
  box.querySelectorAll('tr[data-id]').forEach((tr) => (tr.onclick = () => openTask(tr.dataset.id)));
}
$('#taskChip').onclick = openTaskList;

async function openTask(id) {
  const t = await api('GET', `/api/tasks/${id}`);
  const box = modal(`
    <h3><span class="task-id">${t.id}</span> ${esc(t.title)} <span class="st ${t.status}">${TASK_KO[t.status]}</span></h3>
    ${flowChips(t)}
    ${t.decision ? `<p style="color:var(--orange)">${esc(t.decision.reason)}</p>` : ''}
    ${(t.approvals || []).some((a) => a.state) ? `<p><b>승인 기록</b></p>${approvalHistory(t)}` : ''}
    <p><b>원래 지시</b><br>${esc(t.instruction)}</p>
    ${t.instructions.length ? `<p><b>추가 지시</b><br>${t.instructions.map((x) => esc(x.text)).join('<br>')}</p>` : ''}
    ${t.attachments.length ? `<p><b>첨부</b> ${t.attachments.map((a) => `<a href="/api/file?path=${encodeURIComponent(a.rel)}" target="_blank">${esc(a.name)}</a>`).join(' ')}</p>` : ''}
    <p><b>단계별 결과</b></p>${t.outputs.filter((o) => o.kind !== 'plan').map((o) => `<div class="out"><b style="color:${who(o.role).color}">${esc(o.kind === 'skip' ? (S.staff[o.role] || {}).title : who(o.role).label)}</b> · ${STAGE_KO[o.kind] || '작업'}\n${esc(o.text)}</div>`).join('') || '<div class="dim">아직 없음</div>'}
    ${changesHtml(t)}
    ${t.patch ? `<details class="patch"><summary>변경 내용 보기</summary><pre>${esc(t.patch)}</pre></details>` : ''}
    ${t.report ? `<p><b>최종 보고서</b> <span class="dim">shared/${esc(t.reportPath)}</span></p><pre class="report">${esc(t.report)}</pre>` : ''}
    <div class="foot">
      ${t.changes && t.changes.count && !t.changes.undoneAt && !['queued', 'running'].includes(t.status) ? '<button class="danger" id="tUndo" title="이 업무에서 개발이 바꾼 파일을 바꾸기 전으로 되돌립니다">이 업무 되돌리기</button>' : ''}
      ${['done', 'cancelled'].includes(t.status) ? '' : '<button class="danger" id="tCancel" title="업무를 그만둡니다">취소</button><button class="ghost-btn" id="tComplete" title="최종 보고가 오지 않아 멈춘 업무를 직접 끝냅니다">완료 처리</button>'}
      ${['interrupted', 'needs_decision'].includes(t.status) ? '<button class="ghost-btn" id="tResume">그대로 이어서 진행</button>' : ''}
      ${t.status === 'limit_wait' ? '<button class="ghost-btn" id="tResume" title="계정을 바꿨거나 한도가 먼저 풀렸을 때">지금 다시 시도</button>' : ''}
      ${t.status === 'waiting_approval' ? '<input id="tComment" placeholder="코멘트 · 반려 사유 (선택)" maxlength="500" style="flex:1"><button class="danger" id="tReject">반려</button><button class="approve" id="tApprove">승인</button>' : ''}
      ${t.startedAt ? '<button class="ghost-btn" id="tReplay" title="토큰을 쓰지 않고 이 업무의 진행을 사무실에서 다시 봅니다">다시보기</button>' : ''}
      ${t.design ? '<button class="ghost-btn" id="tDesign" title="디자인 담당이 그린 화면 시안 (격리된 화면에서 열림)">시안 미리보기</button>' : ''}
      <button class="ghost-btn" id="tFiles">결과물</button><button class="ghost-btn" id="tBack">목록</button><button class="ghost-btn" data-close>닫기</button></div>`);
  box.querySelector('#tBack').onclick = openTaskList;
  box.querySelector('#tFiles').onclick = () => openFiles(t.projectId, t.id);
  if (t.startedAt) box.querySelector('#tReplay').onclick = () => startReplay(t.id);
  if (t.design) box.querySelector('#tDesign').onclick = () => openFiles(t.projectId, t.id, t.design);
  const act = (sel, fn) => box.querySelector(sel) && (box.querySelector(sel).onclick = async () => { try { await fn(); closeModal(); } catch (e) { toast(e.message, 'err'); } });
  act('#tResume', () => api('POST', `/api/tasks/${id}/resume`));
  const twice = (sel, path, msg) => box.querySelector(sel) && confirmTwice(box.querySelector(sel), async () => {
    await api('POST', `/api/tasks/${id}/${path}`);
    toast(msg);
    closeModal();
  }, '4초 안에 한 번 더');
  twice('#tCancel', 'cancel', `${id} 취소함`);
  twice('#tComplete', 'complete', `${id} 완료 처리함`);
  twice('#tUndo', 'undo', `${id} 변경을 되돌림`);
  if (t.status === 'done' && t.reportSeen === false) api('POST', `/api/tasks/${id}/report-seen`).catch(() => {});
  const cm = () => (box.querySelector('#tComment') || {}).value?.trim() || '';
  act('#tApprove', () => approve(id, cm()));
  act('#tReject', () => reject(id, cm()));
}

const waitingTasks = () => S.tasks.filter((t) => t.status === 'waiting_approval')
  .sort((a, b) => String(a.approval && a.approval.requestedAt).localeCompare(String(b.approval && b.approval.requestedAt)));
const approvalText = (t) => {
  const m = [...S.messages].reverse().find((x) => x.taskId === t.id && x.kind === '승인' && x.from === 'pm');
  return m ? m.text : `승인 요청 ${t.id} "${t.title}"`;
};
async function approve(id, comment = '') {
  await api('POST', `/api/tasks/${id}/approve`, { comment });
  toast(`${id} 승인함${comment ? ' (코멘트 전달)' : ''}`);
}
// 반려: 사유가 있으면 총괄이 사유를 반영해 다시 계획하고, 없으면 업무를 취소한다
async function reject(id, reason = '') {
  if (!reason && !confirm(`${id}: 반려 사유 없이 반려하면 업무가 취소돼요. 취소할까요?\n(사유를 적으면 총괄이 반영해서 다시 계획해요)`)) return false;
  await api('POST', `/api/tasks/${id}/reject`, { reason });
  toast(reason ? `${id} 반려함. 총괄이 사유를 반영해 다시 계획해요` : `${id} 반려하고 취소함`, 'warn');
  return true;
}
const APPROVAL_KO = { approved: '승인', rejected: '반려' };
function approvalHistory(t) {
  const done = (t.approvals || []).filter((a) => a.state);
  if (!done.length) return '';
  return `<div class="ap-hist">${done.map((a) => `<div><span class="st ${a.state === 'approved' ? 'done' : 'needs_decision'}">${APPROVAL_KO[a.state]}</span> <span class="dim">${hhmm(a.decidedAt)}</span> ${a.comment ? esc(a.comment) : '<span class="dim">(코멘트 없음)</span>'}</div>`).join('')}</div>`;
}

function renderApproval() {
  const list = waitingTasks();
  const card = $('#approvalCard');
  card.classList.toggle('hidden', !list.length);
  if (!list.length) {
    card.dataset.key = '';
    return;
  }
  const t = list[0];
  // 5초마다 다시 그려도 입력 중인 코멘트가 지워지지 않게, 보여줄 업무가 바뀔 때만 새로 그린다
  const key = `${t.id}:${t.approvals ? t.approvals.length : 0}:${list.length}`;
  if (card.dataset.key === key) return;
  card.dataset.key = key;
  card.innerHTML = `<div class="body"><b>승인 요청</b> ${esc(approvalText(t).replace(/^승인 요청\s*/, ''))}${list.length > 1 ? ` <button class="more" id="apMore">외 ${list.length - 1}건</button>` : ''}</div>
    <div class="ap-act"><input id="apComment" placeholder="코멘트 · 반려 사유 (선택)" maxlength="500">
    <div class="ap-btns"><button class="danger" id="apReject">반려</button><button class="approve" id="apOk">승인</button></div></div>`;
  const comment = () => $('#apComment').value.trim();
  $('#apOk').onclick = () => approve(t.id, comment()).catch((e) => toast(e.message, 'err'));
  $('#apReject').onclick = () => reject(t.id, comment()).catch((e) => toast(e.message, 'err'));
  if ($('#apMore')) $('#apMore').onclick = openApprovalList;
}

// 완료 보고 카드: 업무가 끝나면 채팅창 위에 보고서가 뜨고, 확인을 누르면 사라진다
const reportCache = {};
async function renderReportCard() {
  const card = $('#reportCard');
  const list = S.tasks.filter((t) => t.status === 'done' && t.reportSeen === false)
    .sort((a, b) => String(b.finishedAt).localeCompare(String(a.finishedAt)));
  card.classList.toggle('hidden', !list.length);
  if (!list.length) {
    card.dataset.key = '';
    return;
  }
  const t = list[0];
  const key = `${t.id}:${list.length}:${t.changes ? `${t.changes.count}:${t.changes.undoneAt}` : ''}`;
  if (card.dataset.key === key) return;
  card.dataset.key = key;
  if (!reportCache[t.id]) {
    try { reportCache[t.id] = (await api('GET', `/api/tasks/${t.id}`)).report || ''; } catch { reportCache[t.id] = ''; }
  }
  const body = reportCache[t.id].replace(/^#.*\n+/, '').trim();
  card.innerHTML = `<div class="body"><b>완료 보고</b> <span class="task-id">${t.id}</span> ${esc(t.title)}${t.manualComplete ? ' <span class="dim">(직접 완료 처리)</span>' : ''}${list.length > 1 ? ` <span class="dim">외 ${list.length - 1}건</span>` : ''}
    <div class="rp-text">${esc(body.slice(0, 800)) || '<span class="dim">(보고서 내용 없음)</span>'}</div>${changesHtml(t, true)}</div>
    <div class="ap-btns"><button class="ghost-btn" id="rpOpen">보고서 보기</button><button class="primary" id="rpOk">확인</button></div>`;
  $('#rpOpen').onclick = () => openTask(t.id);
  $('#rpOk').onclick = () => api('POST', `/api/tasks/${t.id}/report-seen`).catch((e) => toast(e.message, 'err'));
}

function openApprovalList() {
  const list = waitingTasks();
  const decided = S.tasks.flatMap((t) => (t.approvals || []).filter((a) => a.state).map((a) => ({ ...a, t })))
    .sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt))).slice(0, 10);
  const box = modal(`<h3>승인 대기 목록</h3>${list.length ? list.map((t) => `
    <div class="out"><span class="task-id">${t.id}</span> <b>${esc(t.title)}</b> <span class="dim">${esc((project(t.projectId) || {}).name || '')} · ${elapsed(t.approval && t.approval.requestedAt)} 전</span>
    \n${esc(approvalText(t))}\n<div class="foot" style="margin-top:6px"><input data-cm="${t.id}" placeholder="코멘트 · 반려 사유 (선택)" maxlength="500" style="flex:1"><button class="danger" data-rej="${t.id}">반려</button><button class="approve" data-ok="${t.id}">승인</button></div></div>`).join('')
    : '<div class="empty">승인 대기 중인 업무가 없어요</div>'}
    ${decided.length ? `<h4>최근 결정</h4>${decided.map((a) => `<div class="ap-row"><span class="task-id">${a.t.id}</span> ${esc(a.t.title)} <span class="st ${a.state === 'approved' ? 'done' : 'needs_decision'}">${APPROVAL_KO[a.state]}</span> <span class="dim">${hhmm(a.decidedAt)}</span> ${a.comment ? `· ${esc(a.comment)}` : ''}</div>`).join('')}` : ''}
    <div class="foot"><button class="ghost-btn" data-close>닫기</button></div>`);
  box.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b || (!b.dataset.ok && !b.dataset.rej)) return;
    const id = b.dataset.ok || b.dataset.rej;
    const cm = (box.querySelector(`[data-cm="${id}"]`) || {}).value || '';
    try {
      if (b.dataset.ok) await approve(id, cm.trim());
      else if (!(await reject(id, cm.trim()))) return;
      setTimeout(openApprovalList, 300);
    } catch (err) {
      toast(err.message, 'err');
    }
  };
}
$('#approvalBadge').onclick = openApprovalList;

// ------------------------------------------------------------------ 사내 메신저
function renderScope() {
  const opts = [['all', '전체'], ['chat', '잡담'], ...S.projects.map((p) => [p.id, `${p.id} ${p.name}${p.deleted ? ' (삭제됨)' : ''}`])];
  const cur = S.filters.scope;
  $('#fScope').innerHTML = opts.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
}
$('#fTags').innerHTML = TAGS.map((t) => `<button class="tag" data-tag="${t}">${t}</button>`).join('');
$('#fTags').onclick = (e) => {
  const b = e.target.closest('[data-tag]');
  if (!b) return;
  const tg = b.dataset.tag;
  if (S.filters.tags.has(tg)) S.filters.tags.delete(tg);
  else S.filters.tags.add(tg);
  b.classList.toggle('on');
  loadMessages();
};
$('#fScope').onchange = (e) => {
  S.filters.scope = e.target.value;
  loadMessages();
};
$('#fDate').onchange = (e) => {
  S.filters.date = e.target.value;
  loadMessages();
};

function matches(m) {
  const f = S.filters;
  if (f.tags.size && !f.tags.has(m.kind)) return false;
  if (f.scope === 'chat') return m.kind === '잡담';
  if (f.scope !== 'all') {
    const pid = m.projectId || (S.tasks.find((t) => t.id === m.taskId) || {}).projectId;
    if (pid !== f.scope) return false;
  }
  if (f.date && new Date(m.at).toLocaleDateString('sv') !== f.date) return false;
  return true;
}

function msgHtml(m) {
  const a = who(m.from, m.fromSid);
  const b = who(m.to, m.toSid);
  const files = (m.attachments || []).map((x) => `<a href="/api/file?path=${encodeURIComponent(x.rel)}" target="_blank" title="${(x.size / 1024).toFixed(0)}KB">📎 ${esc(x.name)}</a>`).join('');
  return `<div class="msg" style="--c:${a.color}"><div class="meta"><span class="who" style="color:${a.color}">${esc(a.label)}</span>→ ${esc(b.label)}
    <span class="kind k-${esc(m.kind)}">${esc(m.kind)}</span>${m.taskId ? `<span class="task-id">${m.taskId}</span>` : ''}<span>${hhmm(m.at)}</span></div>
    <div class="text">${esc(m.text)}</div>${files ? `<div class="files">${files}</div>` : ''}</div>`;
}

async function loadMessages() {
  const f = S.filters;
  const q = new URLSearchParams({ scope: f.scope, tags: [...f.tags].join(',') });
  if (f.date) q.set('date', f.date);
  try {
    const list = await api('GET', `/api/messages?${q}`);
    $('#msgList').innerHTML = list.length ? list.map(msgHtml).join('') : '<div class="empty">쪽지가 없어요</div>';
    $('#msgList').scrollTop = $('#msgList').scrollHeight;
  } catch (e) {
    toast(e.message, 'err');
  }
}

function appendMessage(m) {
  if (!matches(m)) return;
  const list = $('#msgList');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  const empty = list.querySelector('.empty');
  if (empty) empty.remove();
  list.insertAdjacentHTML('beforeend', msgHtml(m));
  if (atBottom) list.scrollTop = list.scrollHeight;
}

// 좌측 패널: 접기·펼치기·폭 조절 (브라우저가 기억)
function setCollapsed(c) {
  $('#sidebar').classList.toggle('hidden', c);
  $('#sideRail').classList.toggle('hidden', !c);
  store.set('sidebarCollapsed', c);
  if (!c) S.unread = 0;
  $('#railCount').textContent = S.unread ? S.unread : '';
  setTimeout(() => office && office.resize(), 0);
}
$('#sideCollapse').onclick = () => setCollapsed(true);
$('#sideRail').onclick = () => setCollapsed(false);
(() => {
  const w = store.get('sidebarWidth', 340);
  document.documentElement.style.setProperty('--side-w', `${w}px`);
  let drag = null;
  $('#sideResize').onpointerdown = (e) => {
    drag = { x: e.clientX, w: $('#sidebar').getBoundingClientRect().width };
    e.target.setPointerCapture(e.pointerId);
  };
  $('#sideResize').onpointermove = (e) => {
    if (!drag) return;
    const nw = Math.max(260, Math.min(window.innerWidth * 0.45, drag.w + e.clientX - drag.x));
    document.documentElement.style.setProperty('--side-w', `${nw}px`);
    office && office.resize();
  };
  $('#sideResize').onpointerup = () => {
    if (drag) store.set('sidebarWidth', Math.round($('#sidebar').getBoundingClientRect().width));
    drag = null;
  };
})();

// ------------------------------------------------------------------ 채팅 입력
const input = $('#chatInput');
function placeholder() {
  const an = S.staff.analyst;
  input.placeholder = an && an.employment !== 'vacant' ? `총괄에게 업무 지시 · @${an.title} 빠른 작업 · @${an.name} 사적 대화` : '총괄에게 업무 지시';
}
function autosize() {
  input.style.height = 'auto';
  input.style.height = `${Math.min(140, input.scrollHeight)}px`;
  document.documentElement.style.setProperty('--dock-h', `${$('#dock').getBoundingClientRect().height}px`);
}
input.addEventListener('input', () => {
  autosize();
  mentionMenu();
});

let mentionSel = 0;
function mentionOptions(q) {
  const out = [];
  for (const s of Object.values(S.staff)) {
    if (s.employment === 'vacant') continue; // 공석은 자동완성에서 뺀다
    const off = s.employment === 'vacation' ? ' (휴가)' : '';
    out.push({ v: s.title, d: (s.id === 'pm' ? '총괄 업무 지시' : `${s.title} 빠른 작업`) + off });
    out.push({ v: s.name, d: `${s.title} ${s.name} 사적 대화${off}` });
  }
  return out.filter((o) => o.v.startsWith(q));
}
function mentionToken() {
  const before = input.value.slice(0, input.selectionStart);
  const m = before.match(/(^|\s)@(\S*)$/);
  return m && /^(\s*@\S+\s+)*\s*@\S*$/.test(before) ? m[2] : null;
}
function mentionMenu() {
  const q = mentionToken();
  const menu = $('#mention');
  const opts = q === null ? [] : mentionOptions(q);
  menu.classList.toggle('hidden', !opts.length);
  if (!opts.length) return;
  mentionSel = Math.min(mentionSel, opts.length - 1);
  menu.innerHTML = opts.map((o, i) => `<div class="opt ${i === mentionSel ? 'on' : ''}" data-v="${esc(o.v)}">@${esc(o.v)} <small>${esc(o.d)}</small></div>`).join('');
  menu.onmousedown = (e) => {
    const o = e.target.closest('.opt');
    if (o) {
      e.preventDefault();
      pickMention(o.dataset.v);
    }
  };
}
function pickMention(v) {
  const pos = input.selectionStart;
  const before = input.value.slice(0, pos).replace(/@\S*$/, `@${v} `);
  input.value = before + input.value.slice(pos);
  input.selectionStart = input.selectionEnd = before.length;
  $('#mention').classList.add('hidden');
  input.focus();
}
input.addEventListener('keydown', (e) => {
  const menu = $('#mention');
  if (!menu.classList.contains('hidden')) {
    const opts = menu.querySelectorAll('.opt');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      mentionSel = (mentionSel + (e.key === 'ArrowDown' ? 1 : opts.length - 1)) % opts.length;
      return mentionMenu();
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      return pickMention(opts[mentionSel].dataset.v);
    }
    if (e.key === 'Escape') return menu.classList.add('hidden');
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send();
  }
});

$('#newTaskChip').onclick = () => {
  S.newTask = !S.newTask;
  $('#newTaskChip').classList.toggle('on', S.newTask);
};
$('#urgentBtn').onclick = () => {
  S.urgent = !S.urgent;
  $('#urgentBtn').classList.toggle('on', S.urgent);
};
$('#sendBtn').onclick = () => send();

async function send() {
  stopVoice();
  const text = input.value.trim();
  if (S.attachments.some((a) => !a.done)) return toast('첨부 파일을 올리는 중이에요', 'warn');
  if (!text && !S.attachments.length) return;
  const body = { text, urgent: S.urgent, newTask: S.newTask, attachments: S.attachments.map((a) => a.info), projectId: S.activeProjectId || undefined };
  // 응답을 기다리는 동안 이어서 입력한 글이 섞이지 않도록 보내는 즉시 비우고, 실패하면 되돌린다
  const saved = { text: input.value, attachments: S.attachments, urgent: S.urgent, newTask: S.newTask };
  input.value = '';
  S.attachments = [];
  S.urgent = false;
  S.newTask = false;
  $('#urgentBtn').classList.remove('on');
  $('#newTaskChip').classList.remove('on');
  renderChips();
  try {
    const r = await api('POST', '/api/chat', body);
    const parts = [];
    if (r.taskId) parts.push(r.created ? `${r.taskId} 접수` : `${r.taskId}에 추가 지시`);
    if (r.quick.length) parts.push(`${r.quick.map((id) => who(id).label).join(', ')} 빠른 작업`);
    if (r.chat.length) parts.push(`${r.chat.map((id) => who(id).label).join(', ')}에게 말 걸기`);
    if (parts.length) toast(parts.join(' · '));
  } catch (e) {
    if (!input.value) input.value = saved.text;
    S.attachments = saved.attachments;
    S.urgent = saved.urgent;
    S.newTask = saved.newTask;
    $('#urgentBtn').classList.toggle('on', S.urgent);
    $('#newTaskChip').classList.toggle('on', S.newTask);
    renderChips();
    toast(e.message, 'err');
    if (e.data && e.data.needsSetup) openSettings('basic');
  }
}

// 첨부: 클립 버튼, 끌어다 놓기, 이미지 붙여넣기. 한 번에 10개, 파일당 50MB
function renderChips() {
  $('#attachChips').innerHTML = S.attachments.map((a, i) => `<span class="att ${a.done ? '' : 'up'}">${esc(a.name)} <span class="dim">${a.size >= 1048576 ? (a.size / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(a.size / 1024)) + 'KB'}</span><button data-i="${i}" title="빼기">×</button></span>`).join('');
  autosize();
}
$('#attachChips').onclick = (e) => {
  const b = e.target.closest('[data-i]');
  if (!b) return;
  S.attachments.splice(Number(b.dataset.i), 1);
  renderChips();
};
async function addFiles(files) {
  for (const f of files) {
    if (S.attachments.length >= MAX_FILES) {
      toast(`첨부는 한 번에 ${MAX_FILES}개까지`, 'warn');
      break;
    }
    if (f.size > MAX_SIZE) {
      toast(`${f.name}: 파일당 50MB까지`, 'warn');
      continue;
    }
    const a = { name: f.name || 'image.png', size: f.size, done: false };
    S.attachments.push(a);
    renderChips();
    try {
      a.info = await api('POST', `/api/upload?name=${encodeURIComponent(a.name)}`, f);
      a.done = true;
    } catch (e) {
      S.attachments.splice(S.attachments.indexOf(a), 1);
      toast(`${a.name}: ${e.message}`, 'err');
    }
    renderChips();
  }
}
$('#attachBtn').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = (e) => {
  addFiles([...e.target.files]);
  e.target.value = '';
};
input.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData && e.clipboardData.files ? e.clipboardData.files : [])];
  if (files.length) {
    e.preventDefault();
    addFiles(files.map((f, i) => (f.name ? f : new File([f], `붙여넣기-${Date.now()}-${i}.png`, { type: f.type }))));
  }
});
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (![...e.dataTransfer.types].includes('Files')) return;
  dragDepth++;
  $('#drop').classList.remove('hidden');
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) $('#drop').classList.add('hidden');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('#drop').classList.add('hidden');
  if (e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]);
});

// ------------------------------------------------------------------ 직원 상세 패널
function openDetail(id) {
  S.detail = id;
  office.select(id);
  $('#detail').classList.remove('hidden');
  renderDetail();
  setTimeout(() => office.resize(), 0);
}
function closeDetail() {
  S.detail = null;
  office.select(null);
  $('#detail').classList.add('hidden');
  setTimeout(() => office.resize(), 0);
}
async function renderDetail() {
  const id = S.detail;
  const s = S.staff[id];
  if (!s) return;
  const dbg = office.debug().find((x) => x.id === id) || {};
  const cur = S.tasks.find((t) => t.current && t.current.role === id && t.status === 'running');
  const acts = (s.activity || []).filter((a) => TOOL_KINDS.has(a.kind))
    .map((a) => `${elapsed(a.at)} 전 ${ACT_KO[a.kind] || a.kind}: ${a.target || a.reason || ''}`);
  const el = $('#detail');
  el.innerHTML = `
    <div class="d-head"><canvas id="dPortrait" width="48" height="72"></canvas>
      <div style="flex:1"><div class="nm" style="color:${s.color}">${esc(s.title)} ${esc(s.name)}</div>
      <span class="pill ${s.employment === 'employed' ? s.status : s.employment}">${s.employment === 'employed' ? STATUS_KO[s.status] || s.status : EMP_KO[s.employment]}</span> <span class="dim">${esc(s.gender || '')}</span></div>
      <button class="icon-btn" id="dClose" title="닫기">×</button></div>
    <div class="d-sum">
      <span class="k">위치</span><span>${esc(dbg.zone || '-')}</span>
      <span class="k">지금 업무</span><span>${cur ? `${cur.id} ${esc(cur.title)} · ${STAGE_KO[cur.current.kind] || '작업'}` : '-'}</span>
      <span class="k">최근 작업</span><span>${acts.length ? acts.map(esc).join('<br>') : '-'}</span>
      <span class="k">모델</span><span>${esc(s.model)}</span>
      <span class="k">마지막 활동</span><span>${s.lastActiveAt ? hhmm(s.lastActiveAt) : '-'}</span>
    </div>
    <div class="d-actions"><button class="ghost-btn" id="dTalk" ${s.employment !== 'employed' ? 'disabled' : ''}>말 걸기</button><button class="ghost-btn" id="dReset">기억 초기화</button>
      ${s.id === 'pm' ? '' : s.employment === 'vacation' ? '<button class="ghost-btn" id="dLeave">복귀</button>' : '<button class="ghost-btn" id="dLeave">휴가 보내기</button>'}</div>
    <div class="side-head"><div class="tabs"><button class="tab ${S.detailTab === 'chat' ? 'active' : ''}" data-dt="chat">대화</button><button class="tab ${S.detailTab === 'act' ? 'active' : ''}" data-dt="act">활동 기록</button></div></div>
    <div class="d-list" id="dList"></div>`;
  const pc = $('#dPortrait').getContext('2d');
  pc.imageSmoothingEnabled = false;
  pc.drawImage(Sprites.character(s.character || 0, 'down', 'stand'), 0, 0, 48, 72);
  $('#dClose').onclick = closeDetail;
  $('#dTalk').onclick = () => {
    input.value = `@${s.name} `;
    input.focus();
    autosize();
  };
  $('#dReset').onclick = async () => {
    if (!confirm(`${s.title} ${s.name}의 업무·사적 대화 기억을 지울까요?`)) return;
    try {
      await api('POST', `/api/agents/${id}/reset-memory`);
      toast('기억 초기화함');
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  if ($('#dLeave')) $('#dLeave').onclick = () => setVacation(id, s.employment !== 'vacation');
  el.querySelectorAll('[data-dt]').forEach((b) => (b.onclick = () => {
    S.detailTab = b.dataset.dt;
    renderDetail();
  }));
  const list = $('#dList');
  if (S.detailTab === 'chat') {
    const ms = S.messages.filter((m) => m.from === id || m.to === id).slice(-60);
    list.innerHTML = ms.length ? ms.map(msgHtml).join('') : '<div class="empty">주고받은 쪽지가 없어요</div>';
  } else {
    try {
      const evs = await api('GET', `/api/agents/${id}/activity?limit=120`);
      list.innerHTML = evs.length ? evs.map((e) => {
        const t = hhmm(e.at);
        if (e.type === 'guard_block') return `<div class="act blk">${t} 차단: ${esc(e.reason)}</div>`;
        if (e.type === 'note_error') return `<div class="act err">${t} ${esc(e.reason)}</div>`;
        if (e.type === 'memory_reset') return `<div class="act">${t} 기억 초기화</div>`;
        if (e.type === 'session_reset') return `<div class="act">${t} 새 대화로 시작: ${e.reason === 'overflow' ? `대화가 길어짐(약 ${Math.round(e.ctx / 1000)}k 토큰, 한도 ${Math.round(e.limit / 1000)}k)` : '이어갈 대화를 찾지 못함(계정 변경 등)'}</div>`;
        if (e.type === 'run_done') return `<div class="act ${e.error ? 'err' : ''}">${t} 실행 끝 ${esc(e.model || '')} ${fmtTokens(e.tokens)}토큰${e.stopped ? ` (${esc(e.stopped)})` : ''}${e.error ? ` 오류: ${esc(e.error)}` : ''}</div>`;
        return `<div class="act">${t} ${esc(e.kind)} ${esc(e.tool || '')} ${esc(e.target || e.text || '')}</div>`;
      }).join('') : '<div class="empty">활동 기록이 없어요</div>';
    } catch (e) {
      list.innerHTML = `<div class="act err">${esc(e.message)}</div>`;
    }
  }
  list.scrollTop = list.scrollHeight;
}
let detailTimer = null;
function refreshDetailSoon(role) {
  if (!S.detail || (role && role !== S.detail)) return;
  clearTimeout(detailTimer);
  detailTimer = setTimeout(renderDetail, 300);
}

// ------------------------------------------------------------------ 사무실
$('#zIn').onclick = () => office.zoomIn();
$('#zOut').onclick = () => office.zoomOut();
$('#zFit').onclick = () => office.fitView();
$('#officeToggle').onclick = () => {
  const hidden = !$('#office').classList.toggle('hidden');
  $('.zoom').classList.toggle('hidden', !hidden);
  $('#officeWrap').style.justifyContent = hidden ? '' : 'flex-end';
  $('#officeToggle').textContent = hidden ? '사무실 숨김' : '사무실 보기';
  setTimeout(() => office.resize(), 0);
};
function showClock() {
  const d = new Date();
  const pop = $('#clockPop');
  pop.innerHTML = `${d.toTimeString().slice(0, 5)}<small>${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${'일월화수목금토'[d.getDay()]}요일</small>`;
  pop.classList.remove('hidden');
  clearTimeout(showClock.t);
  showClock.t = setTimeout(() => pop.classList.add('hidden'), 3000);
}

// ------------------------------------------------------------------ 대시보드 (SPEC §10.2): 1초마다 갱신
function setTab(tab) {
  for (const b of document.querySelectorAll('#tabs [data-tab]')) b.classList.toggle('active', b.dataset.tab === tab);
  $('#dashboard').classList.toggle('hidden', tab !== 'dashboard');
  $('#messenger').classList.toggle('hidden', tab !== 'messenger');
  store.set('sideTab', tab);
  if (tab === 'messenger') $('#msgList').scrollTop = $('#msgList').scrollHeight;
  else renderDashboard();
}
$('#tabs').onclick = (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) setTab(b.dataset.tab);
};

const busyStatus = (st) => st === 'working' || st === 'thinking';

// 마지막으로 쓴 업무 대화의 길이 / 대화 길이 한도 (넘으면 다음 실행에서 새 대화로 시작)
function ctxGauge(s) {
  if (!s.ctx || !s.ctx.tokens) return '';
  const lim = (S.state.maxContextK || 150) * 1000;
  const pct = Math.min(100, Math.round((s.ctx.tokens / lim) * 100));
  const key = s.ctx.key === 'quick' ? '빠른 작업' : s.ctx.key === 'direct' ? '직접 질문' : s.ctx.key === 'all' ? '전체' : s.ctx.key;
  return `<div class="s-ctx ${pct >= 100 ? 'full' : pct >= 80 ? 'high' : ''}" title="마지막 대화(${esc(key)})가 읽은 길이. 한도 ${Math.round(lim / 1000)}k를 넘으면 다음 실행에서 새 대화로 시작">
    <span>대화 ${Math.round(s.ctx.tokens / 1000)}k / ${Math.round(lim / 1000)}k · ${esc(key)}</span><i style="width:${pct}%"></i></div>`;
}

function renderDashboard() {
  if (!S.state) return;
  const staff = S.state.staff.map((x) => S.staff[x.id] || x);
  const present = staff.filter((x) => x.employment === 'employed');
  const busy = present.filter((x) => busyStatus(x.status)).length;
  $('#dashCount').textContent = busy || '';
  if ($('#dashboard').classList.contains('hidden')) return;
  const cnt = (f) => present.filter(f).length;
  const u = S.state.usageToday || { tokens: 0, costUsd: 0, runs: 0, byRole: {} };
  const dbg = Object.fromEntries((office ? office.debug() : []).map((x) => [x.id, x]));
  const open = S.tasks.filter((t) => OPEN_TASK.has(t.status));
  const flags = (t) => [
    t.current && t.current.kind === 'plan' ? '<span class="flag meet">회의 중</span>' : '',
    t.status === 'waiting_approval' ? '<span class="flag appr">승인 필요</span>' : '',
    t.retries && t.retries.test > 0 ? `<span class="flag fail">테스트 실패 ${t.retries.test}</span>` : '',
    t.status === 'needs_decision' ? '<span class="flag fail">판단 필요</span>' : '',
    t.status === 'vacation_wait' ? `<span class="flag appr">휴가 대기: ${esc(who(t.waitingFor).label)}</span>` : '',
    t.status === 'limit_wait' ? `<span class="flag appr">한도 대기 ~${hhmm(t.waitUntil)}</span>` : '',
  ].join('');
  const nowDoing = (s) => {
    if (s.employment === 'vacation' && s.vacationState === 'leaving') return '휴가 가는 중 (하던 일을 마치면 떠남)';
    if (s.employment === 'vacation') return `휴가 중${s.vacationSince ? ` (${elapsed(s.vacationSince)}째)` : ''}`;
    const cur = S.tasks.find((t) => t.current && t.current.role === s.id && t.status === 'running');
    if (cur) return `${cur.id} ${cur.title} · ${STAGE_KO[cur.current.kind] || '작업'}`;
    if (s.status === 'chatting') return '대표와 잡담 중';
    if (busyStatus(s.status)) return '빠른 작업 중';
    return '할 일 없음';
  };
  const card = (s) => {
    if (s.employment === 'vacant') return `<div class="s-card vacant" data-sid="${s.id}"><b>${esc(s.title)}</b> <span class="dim">공석 · 설정 > 직원 설정에서 채용</span></div>`;
    const cur = S.tasks.find((t) => t.current && t.current.role === s.id && t.status === 'running');
    const acts = busyStatus(s.status) ? (s.activity || []).filter((a) => TOOL_KINDS.has(a.kind)).slice(-3) : [];
    const tok = (u.byRole && u.byRole[s.id]) || { tokens: 0 };
    const away = s.employment === 'vacation' && s.vacationState !== 'leaving';
    const stLabel = away ? '휴가' : s.employment === 'vacation' ? `휴가 가는 중 · ${STATUS_KO[s.status] || s.status}` : STATUS_KO[s.status] || s.status;
    return `<div class="s-card ${away ? 'off' : busyStatus(s.status) ? 'busy' : ''}" style="--c:${s.color}" data-sid="${s.id}">
      <canvas width="32" height="48" data-por="${s.character || 0}"></canvas>
      <div class="s-main">
        <div class="s-top"><b style="color:${s.color}">${esc(s.title)} ${esc(s.name)}</b><span class="pill ${s.employment === 'vacation' ? 'vacation' : s.status}">${stLabel}</span></div>
        <div class="s-now">${esc(nowDoing(s))}</div>
        ${s.status === 'thinking' && s.lastThought ? `<div class="s-think">💭 ${esc(String(s.lastThought).slice(0, 80))}</div>` : ''}
        ${acts.length ? `<ul class="s-acts">${acts.map((a) => `<li>${elapsed(a.at)} 전 ${ACT_KO[a.kind] || a.kind}: ${esc(a.target || a.reason || '')}</li>`).join('')}</ul>` : ''}
        ${ctxGauge(s)}
        <div class="s-meta">
          <span>📍 ${esc((dbg[s.id] || {}).zone || (s.employment === 'vacation' ? '자리 비움' : '-'))}</span>
          ${cur ? `<span>${cur.id} · ${elapsed(cur.current.startedAt)}</span>` : s.startedAt ? `<span>${elapsed(s.startedAt)}째</span>` : ''}
          ${s.inbox ? `<span>쪽지 ${s.inbox}</span>` : ''}
          <span>${esc(s.model)}</span><span>오늘 ${fmtTokens(tok.tokens)} 토큰</span>
          <span>마지막 ${s.lastActiveAt ? hhmm(s.lastActiveAt) : '-'}</span>
        </div>
      </div></div>`;
  };
  const vac = staff.filter((x) => x.employment === 'vacation').length;
  $('#dashboard').innerHTML = `
    <div class="d-kpis">
      <div><b class="g">${cnt((x) => x.status === 'working')}</b><span>작업 중</span></div>
      <div><b class="g">${cnt((x) => x.status === 'thinking')}</b><span>생각 중</span></div>
      <div><b>${cnt((x) => x.status === 'idle' || x.status === 'chatting')}</b><span>대기</span></div>
      <div><b class="${cnt((x) => x.status === 'error') ? 'r' : ''}">${cnt((x) => x.status === 'error')}</b><span>오류</span></div>
      ${vac ? `<div><b class="o">${vac}</b><span>휴가</span></div>` : ''}
    </div>
    <div class="d-usage">오늘 ${fmtTokens(u.tokens)} 토큰 · $${(u.costUsd || 0).toFixed(2)} · ${u.runs || 0}회 실행</div>
    <div class="d-sec">진행 중 업무 <span class="dim">${open.length}</span></div>
    ${open.length ? open.map((t) => `<div class="d-task" data-tid="${t.id}"><div><span class="task-id">${t.id}</span> ${esc(t.title)} <span class="st ${t.status}">${TASK_KO[t.status]}</span></div>
      <div class="dim">${elapsed(t.startedAt || t.createdAt)} 경과 ${flags(t)} ${t.current ? `· ${esc(who(t.current.role).label)}` : ''}</div></div>`).join('')
      : '<div class="empty">진행 중인 업무가 없어요</div>'}
    <div class="d-sec">직원</div>
    ${staff.map(card).join('')}`;
  $('#dashboard').querySelectorAll('canvas[data-por]').forEach((cv) => portrait(cv, Number(cv.dataset.por)));
}
$('#dashboard').onclick = (e) => {
  const c = e.target.closest('[data-sid]');
  if (c) {
    if (c.classList.contains('vacant')) return openSettings('staff');
    return openDetail(c.dataset.sid);
  }
  if (e.target.closest('[data-tid]')) openTaskList();
};
setInterval(renderDashboard, 1000);

// ------------------------------------------------------------------ 실시간 이벤트
// 실시간 연결 끊김 표시: 잠깐 끊겼다 바로 붙는 경우는 띄우지 않는다
let linkTimer = null;
function setLink(ok) {
  clearTimeout(linkTimer);
  if (ok) {
    if (S.linkDown) {
      S.linkDown = false;
      toast('서버와 다시 연결됨');
      if (S.state) renderBanners();
    }
    return;
  }
  linkTimer = setTimeout(() => {
    S.linkDown = true;
    if (S.state) renderBanners();
  }, 1500);
}

function connect() {
  const es = new EventSource('/api/events');
  let first = true;
  es.onerror = () => {
    setLink(false);
    // 브라우저가 다시 연결을 포기한 경우(서버가 오류 응답 등) 직접 다시 연결한다
    if (es.readyState === EventSource.CLOSED) {
      es.close();
      setTimeout(connect, 3000);
    }
  };
  es.onmessage = (m) => {
    const ev = JSON.parse(m.data);
    switch (ev.type) {
      case 'hello': {
        S.versionMismatch = ev.version !== CLIENT_VERSION ? ev.version : null;
        // 다시 연결됨: 끊긴 동안 놓친 이벤트가 있으니 상태·메신저를 새로 받는다
        const reconnected = !first || S.linkDown || S.everConnected;
        S.everConnected = true;
        first = false;
        setLink(true);
        if (reconnected) loadState().then(loadMessages).catch(() => {});
        if (S.state) renderBanners();
        break;
      }
      case 'status':
        if (S.staff[ev.role]) S.staff[ev.role].status = ev.status;
        live()?.setStatus(ev.role, ev.status);
        refreshDetailSoon(ev.role);
        break;
      case 'activity':
      case 'guard_block': {
        const s = S.staff[ev.role];
        if (s && TOOL_KINDS.has(ev.kind)) s.activity = [...(s.activity || []), ev].slice(-3);
        if (s && ev.kind === 'thinking') s.lastThought = ev.text;
        if (s && ev.kind === 'start') s.activity = [];
        live()?.activity(ev.role, ev);
        if (ev.type === 'guard_block') toast(`⛔ ${who(ev.role).label} 차단: ${ev.reason}`, 'warn');
        refreshDetailSoon(ev.role);
        break;
      }
      case 'run_done':
        if (ev.limited) toast(`${who(ev.role).label}: 사용 한도에 걸림${ev.limitResetAt ? ` (${hhmm(new Date(ev.limitResetAt).toISOString())} 이후 풀림)` : ''}`, 'warn');
        else if (ev.error && !ev.stopped && !ev.retrying) toast(`${who(ev.role).label} 실행 오류: ${String(ev.error).slice(0, 160)}`, 'err');
        scheduleState();
        break;
      case 'message':
        S.messages.push(ev);
        if (S.messages.length > 400) S.messages.shift();
        appendMessage(ev);
        live()?.message(ev);
        if ($('#sidebar').classList.contains('hidden')) {
          S.unread++;
          $('#railCount').textContent = S.unread;
        }
        if (ev.kind === '승인') renderApproval();
        refreshDetailSoon(ev.from);
        refreshDetailSoon(ev.to);
        break;
      case 'task': {
        const i = S.tasks.findIndex((t) => t.id === ev.task.id);
        const prev = i === -1 ? null : S.tasks[i].status;
        if (i === -1) S.tasks.push(ev.task);
        else S.tasks[i] = ev.task;
        if (prev !== ev.task.status && (ev.task.status !== 'done' || ev.task.reportSeen === false)) notifyTask(ev.task);
        live()?.setTasks(S.tasks);
        renderHeader();
        renderApproval();
        renderReportCard();
        if (ev.task.status === 'needs_decision') toast(`${ev.task.id} 판단 필요: ${ev.task.decision && ev.task.decision.reason}`, 'warn');
        if (ev.task.status === 'done') toast(`${ev.task.id} 완료`);
        break;
      }
      case 'projects':
        S.projects = ev.projects;
        S.activeProjectId = ev.activeProjectId;
        renderHeader();
        renderScope();
        break;
      case 'limit':
        scheduleState();
        break;
      case 'session_reset':
        if (ev.reason === 'overflow') toast(`${who(ev.role).label}: 대화가 ${Math.round(ev.ctx / 1000)}k로 길어져 새 대화로 시작 (${ev.key})`);
        scheduleState();
        break;
      case 'settings':
      case 'staff':
      case 'reset':
        loadState().then(loadMessages).catch(() => {});
        break;
    }
  };
}

// ------------------------------------------------------------------ 업무 다시보기 (토큰 안 씀)
// 업무 일지(쪽지·업무 상태·직원 활동)를 사무실에 다시 재생한다. 그동안 실시간 이벤트는 사무실에 그리지 않고
// (메신저·대시보드·헤더는 계속 갱신), 끝내면 지금 상태로 돌아온다.
const REPLAY_GAP = [150, 2500]; // 이벤트 사이 기다림 (ms, ×1 기준). 실제 간격이 길어도 최대값까지만
const REPLAY_SPEEDS = [1, 2, 4, 8];
let replay = null;
const live = () => (replay ? null : office);

async function startReplay(id) {
  let r;
  try { r = await api('GET', `/api/tasks/${id}/replay`); } catch (e) { return toast(e.message, 'err'); }
  if (!r.events.length) return toast('다시 볼 기록이 없어요');
  closeModal();
  stopReplay();
  replay = { ...r, i: 0, speed: 2, paused: false, timer: null, caption: '' };
  for (const sid of Object.keys(S.staff)) office.setStatus(sid, 'idle');
  office.setTasks([]);
  renderReplayBar();
  replayStep();
}

function replayStep() {
  if (!replay || replay.paused) return;
  const ev = replay.events[replay.i];
  if (!ev) {
    replay.done = true;
    return renderReplayBar();
  }
  playReplayEvent(ev);
  replay.i++;
  const next = replay.events[replay.i];
  const gap = next ? Math.min(REPLAY_GAP[1], Math.max(REPLAY_GAP[0], Date.parse(next.at) - Date.parse(ev.at))) : 600;
  renderReplayBar();
  replay.timer = setTimeout(replayStep, gap / replay.speed);
}

function playReplayEvent(ev) {
  const name = (id) => who(id).label;
  const at = new Date(ev.at).toTimeString().slice(0, 8);
  switch (ev.type) {
    case 'activity':
      if (ev.kind === 'start') {
        office.setStatus(ev.role, 'thinking');
        replay.caption = `${at} · ${name(ev.role)} 작업 시작`;
      } else if (TOOL_KINDS.has(ev.kind)) {
        office.setStatus(ev.role, 'working');
        replay.caption = `${at} · ${name(ev.role)} ${ACT_KO[ev.kind]} ${String(ev.target || '').split('/').slice(-2).join('/')}`;
      } else if (ev.kind === 'thinking') office.setStatus(ev.role, 'thinking');
      office.activity(ev.role, ev);
      break;
    case 'guard_block':
      office.activity(ev.role, ev);
      replay.caption = `${at} · ⛔ ${name(ev.role)} 차단: ${ev.reason || ''}`;
      break;
    case 'run_done':
      office.setStatus(ev.role, ev.error && !ev.stopped && !ev.retrying && !ev.limited ? 'error' : 'idle');
      break;
    case 'message':
      office.message(ev);
      replay.caption = `${at} · ${name(ev.from)} → ${name(ev.to)} ${ev.kind}`;
      break;
    case 'task_status':
      office.setTasks([{ status: ev.status, current: ev.stage }]);
      replay.caption = `${at} · ${TASK_KO[ev.status] || ev.status}${ev.stage ? ` · ${STAGE_KO[ev.stage.kind] || '작업'} ${name(ev.stage.role)}` : ''}`;
      break;
  }
}

function renderReplayBar() {
  let bar = $('#replayBar');
  if (!replay) return bar && (bar.remove(), office.resize());
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'replayBar';
    bar.className = 'replay-bar';
    $('#dock').prepend(bar); // 채팅창 위 (사무실을 가리지 않게)
    bar.onclick = (e) => {
      const b = e.target.closest('[data-r]');
      if (!b || !replay) return;
      const a = b.dataset.r;
      if (a === 'close') return stopReplay();
      if (a === 'speed') replay.speed = REPLAY_SPEEDS[(REPLAY_SPEEDS.indexOf(replay.speed) + 1) % REPLAY_SPEEDS.length];
      if (a === 'pause') {
        replay.paused = !replay.paused;
        clearTimeout(replay.timer);
        if (!replay.paused) replayStep();
      }
      if (a === 'again') return startReplay(replay.task.id);
      renderReplayBar();
    };
  }
  const n = replay.events.length;
  if (!bar.innerHTML) setTimeout(() => office.resize(), 0);
  bar.innerHTML = `<b>▶ 다시보기</b> <span class="task-id">${esc(replay.task.id)}</span> <span class="r-title">${esc(replay.task.title)}</span>
    <span class="r-cap">${esc(replay.done ? '끝까지 봤어요' : replay.caption || '시작')}</span>
    <div class="r-prog" title="${replay.i}/${n}"><i style="width:${Math.round((replay.i / n) * 100)}%"></i></div>
    ${replay.done ? '<button class="ghost-btn" data-r="again">처음부터</button>' : `<button class="ghost-btn" data-r="pause">${replay.paused ? '계속' : '일시정지'}</button>`}
    <button class="ghost-btn" data-r="speed" title="빠르기">×${replay.speed}</button>
    <button class="ghost-btn" data-r="close">끝내기</button>
    ${replay.precise ? '' : '<span class="dim" title="이 기능 전 기록이라 같은 시간의 다른 작업이 섞일 수 있음">예전 기록</span>'}`;
}

function stopReplay() {
  if (!replay) return;
  clearTimeout(replay.timer);
  replay = null;
  renderReplayBar();
  if (S.state) office.setStaff(S.state.staff.map((s) => ({ ...s, status: (S.staff[s.id] || s).status })));
  office.setTasks(S.tasks);
}

// ------------------------------------------------------------------ 음성 입력 (브라우저 Web Speech API, 한국어)
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
const VOICE_ERR = {
  'not-allowed': '마이크 사용이 허용되지 않음 (주소창 왼쪽 사이트 설정에서 허용)', 'service-not-allowed': '이 브라우저에서 음성 인식을 쓸 수 없음',
  'no-speech': '말소리가 들리지 않았어요', 'audio-capture': '마이크를 찾지 못함', network: '음성 인식 서버에 연결하지 못함',
};
let rec = null;

function setupVoice() {
  $('#micBtn').classList.toggle('hidden', !Speech || (S.state.ui || {}).voiceInput === false);
}

function stopVoice() {
  if (!rec) return;
  const r = rec;
  rec = null;
  r.abort();
}

function startVoice() {
  const btn = $('#micBtn');
  const base = input.value ? input.value.replace(/\s*$/, ' ') : '';
  const r = (rec = new Speech());
  r.lang = 'ko-KR';
  r.interimResults = true;
  r.continuous = true;
  r.onresult = (e) => {
    if (rec !== r) return;
    let text = '';
    for (const x of e.results) text += x[0].transcript;
    input.value = base + text.trim();
    autosize();
  };
  r.onerror = (e) => e.error !== 'aborted' && toast(VOICE_ERR[e.error] || `음성 인식 오류: ${e.error}`, 'err');
  r.onend = () => {
    if (rec === r) rec = null;
    btn.classList.remove('on');
    input.focus();
  };
  r.start();
  btn.classList.add('on');
}

$('#micBtn').onclick = () => {
  if (rec) return rec.stop();
  if (store.get('voiceOk', false)) return startVoice();
  // 처음 한 번: 소리가 브라우저 회사 서버로 간다는 것을 알림
  const box = modal(`<h3>음성 입력</h3>
    <p>말한 내용을 브라우저가 <b>자기 회사 서버</b>(Chrome은 Google, Safari는 Apple)로 보내 글자로 바꿉니다. 이 앱의 서버나 Claude로는 글자만 갑니다.</p>
    <p class="dim">한국어 인식 품질은 브라우저마다 달라요. 보내기 전에 입력창에서 고칠 수 있어요. 설정 > UI 설정에서 버튼을 숨길 수 있어요.</p>
    <div class="foot"><button class="ghost-btn" data-close>취소</button><button class="primary" id="vOk">계속</button></div>`);
  box.querySelector('#vOk').onclick = () => {
    store.set('voiceOk', true);
    closeModal();
    startVoice();
  };
};

// ------------------------------------------------------------------ 시작
(async () => {
  office = new Office($('#office'), {
    onSelect: openDetail,
    onHover: (text, x, y) => {
      const tip = $('#tooltip');
      tip.classList.toggle('hidden', !text);
      if (text) {
        tip.textContent = text;
        tip.style.left = `${x + 14}px`;
        tip.style.top = `${y + 10}px`;
      }
    },
    onClock: showClock,
    fun: (kind, data) => api('POST', '/api/fun', { kind, ...data }).then((r) => r.lines),
    recentFiles: () => api('GET', '/api/recent-files').then((r) => r.files),
  });
  window.addEventListener('resize', () => office.resize());
  new ResizeObserver(() => office.resize()).observe($('#office'));
  // 입력창 높이는 폭이 정해진 뒤에 계산해야 맞다
  new ResizeObserver(() => autosize()).observe($('.chat'));
  await loadState();
  office.fitView();
  placeholder();
  autosize();
  await loadMessages();
  if (store.get('sidebarCollapsed', !!(S.state.ui && S.state.ui.messengerCollapsed))) setCollapsed(true);
  setTab(store.get('sideTab', 'dashboard'));
  try {
    const done = JSON.parse(sessionStorage.getItem('resetDone') || 'null');
    sessionStorage.removeItem('resetDone');
    if (done) toast(`초기화함: ${done.cleared.join(', ')}${done.mode === 'mock' ? ' (MOCK 기록만)' : ''}`);
  } catch {}
  connect();
  setInterval(() => loadState({ quiet: true }).catch(() => {}), 5000); // 사용량 5초마다 갱신
  window.__office = office; // 검증용
})();
