'use strict';

/**
 * 프론트엔드 메인 컨트롤러 (web/app.js)
 * - SERVER_VERSION / CLIENT_VERSION = 12 호환성 체크
 * - 좌측 패널(대시보드 / 사내 메신저), 우측 캐릭터 상세 패널, 헤더 프로젝트 전환/수정/삭제
 * - @역할(업무/빠른 작업) 및 @이름(사적 대화) 자동완성, 파일 첨부(클릭/드래그앤드롭/붙여넣기)
 * - 6페이지 설정 모달(기본 설정, 직원 설정, 모델 설정, Claude 계정, UI 설정, 정보)
 */

(function () {
  const CLIENT_VERSION = 13;
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const S = {
    version: CLIENT_VERSION,
    appVersion: '0.7.0',
    mode: 'mock',
    os: '',
    node: '',
    config: {},
    activeProjectId: 'P-0001',
    projects: [],
    liveProjects: [],
    activeTask: null,
    tasks: [],
    pendingApproval: null,
    rsi: null,
    staff: [],
    messages: [],
    availableDates: [],
    usage: { totalTokens: 0, costUsd: 0, runs: 0, byRole: {} },
    selectedStaffId: null,
    activeSideTab: localStorage.getItem('mada_side_tab') || 'dashboard',
    sideCollapsed: localStorage.getItem('mada_side_collapsed') === '1',
    officeHidden: false,
    newTaskMode: false,
    attachedFiles: [],
    msgFilter: {
      date: '',
      scope: 'all',
      tags: []
    },
    settingsPage: 'basic',
    accounts: [],
    confirmTimers: {}
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n}B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
    return `${(n / (1024 * 1024)).toFixed(1)}MB`;
  }

  function timeAgo(ts) {
    if (!ts) return '-';
    const ms = Date.now() - (typeof ts === 'number' ? ts : new Date(ts).getTime());
    const sec = Math.max(0, Math.floor(ms / 1000));
    if (sec < 60) return `${sec}초 전`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}분 전`;
    const hr = Math.floor(min / 60);
    return `${hr}시간 전`;
  }

  function toast(msg) {
    const box = $('#toastContainer');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3200);
  }

  async function api(url, method = 'GET', body = null) {
    const opts = { method, headers: {} };
    if (body !== null) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    const data = await res.json();
    if (!res.ok || data.error) {
      throw new Error(data.error || `요청 실패 (${res.status})`);
    }
    return data;
  }

  // 도트 사무실 렌더러 초기화
  let office = null;
  function initOffice() {
    const canvas = $('#officeCanvas');
    office = new window.OfficeRenderer(canvas, {
      onSelectStaff: (roleId) => {
        openDetailPanel(roleId);
      },
      onInteractObject: async ({ objectId, x, y }) => {
        try {
          await api('/api/interact', 'POST', { objectId, x, y });
        } catch {}
      },
      onHoverObject: (info) => {
        const tip = $('#objTooltip');
        if (!info) {
          tip.classList.add('hidden');
          return;
        }
        tip.textContent = info.label;
        tip.style.left = `${info.x + 14}px`;
        tip.style.top = `${Math.max(8, info.y - 28)}px`;
        tip.classList.remove('hidden');
      }
    });
  }

  function applyState(snap) {
    if (!snap) return;
    if (snap.mode) S.mode = snap.mode;
    if (snap.config) S.config = snap.config;
    if (snap.activeProjectId) S.activeProjectId = snap.activeProjectId;
    if (snap.projects) S.projects = snap.projects;
    if (snap.liveProjects) S.liveProjects = snap.liveProjects;
    S.activeTask = snap.activeTask || null;
    if (snap.tasks) S.tasks = snap.tasks;
    S.pendingApproval = snap.pendingApproval || null;
    if (snap.staff) S.staff = snap.staff;
    if (snap.messages) S.messages = snap.messages;
    if (snap.availableDates) S.availableDates = snap.availableDates;
    if (snap.usage) S.usage = snap.usage;
    if (snap.rsi) S.rsi = snap.rsi;

    if (office) {
      office.setConfig(S.config);
      office.setStaff(S.staff);
      office.setRsiState(S.rsi);
    }

    renderHeader();
    renderApprovalBanner();
    renderDashboard();
    renderMessengerFilters();
    renderMessengerList();
    renderRsiPane();
    if (S.selectedStaffId) {
      renderDetailPanel(S.selectedStaffId);
    }
  }

  function renderHeader() {
    const companyName = S.config.companyName || 'Mada AI Agent Company';
    const ceoTitle = `${S.config.ceoName || '조이'}님`;
    document.title = companyName;
    $('#companyNameLabel').textContent = companyName;
    $('#appVersionBadge').textContent = `v${S.appVersion || '0.6.0'}`;
    $('#ceoBadge').textContent = `대표: ${ceoTitle}`;

    const modeBadge = $('#modeBadge');
    modeBadge.textContent = S.mode === 'live' ? 'LIVE' : 'MOCK';
    modeBadge.classList.toggle('live', S.mode === 'live');

    // 프로젝트 스위치 표시
    const curProj = (S.liveProjects || []).find((p) => p.id === S.activeProjectId) || S.liveProjects[0];
    if (curProj) {
      $('#projBtnId').textContent = curProj.id;
      $('#projBtnName').textContent = curProj.name;
    }

    // 업무 요약 칩 표시
    const dot = $('#taskChipStatus');
    const txt = $('#taskChipText');
    dot.className = 'status-dot';
    if (S.activeTask) {
      if (S.activeTask.status === 'waiting_approval') {
        dot.classList.add('approval');
        txt.textContent = `[${S.activeTask.id}] 승인 대기: ${S.activeTask.title}`;
      } else {
        dot.classList.add('running');
        txt.textContent = `[${S.activeTask.id}] 진행 중: ${S.activeTask.title}`;
      }
    } else {
      dot.classList.add('idle');
      const totalCount = (S.tasks || []).length;
      txt.textContent = totalCount > 0 ? `진행 중 업무 없음 (전체 ${totalCount}건 보기)` : '진행 중 업무 없음 (업무 목록)';
    }

    // 오늘 토큰 & 비용 표시
    $('#usageTokens').textContent = Number(S.usage.totalTokens || 0).toLocaleString();
    $('#usageCost').textContent = `$${Number(S.usage.costUsd || 0).toFixed(4)}`;

    // RSI 헤더 버튼 및 탭 세대 배지 갱신
    const rsi = S.rsi || { generation: 0, running: false, loopEnabled: false, stage: 'idle', stageLabel: '대기 중' };
    const gen = rsi.generation || 0;
    const rsiBtn = $('#rsiHeaderBtn');
    const rsiDot = $('#rsiHeaderDot');
    const rsiTxt = $('#rsiHeaderText');
    const rsiGenBadge = $('#rsiGenBadge');
    if (rsiGenBadge) rsiGenBadge.textContent = `Gen ${gen}`;
    if (rsiBtn && rsiDot && rsiTxt) {
      rsiBtn.className = 'rsi-chip';
      rsiDot.className = 'status-dot';
      if (rsi.stage === 'waiting_approval') {
        rsiBtn.classList.add('approval');
        rsiDot.classList.add('approval');
        rsiTxt.textContent = `🧬 RSI 승인 대기 (Gen ${gen + 1})`;
      } else if (rsi.running || rsi.loopEnabled) {
        rsiBtn.classList.add('active');
        rsiDot.classList.add('running');
        rsiTxt.textContent = `🧬 Gen ${gen + 1} · ${rsi.stageLabel || '자가 개발 중'}`;
      } else {
        rsiDot.classList.add('idle');
        rsiTxt.textContent = `🧬 RSI Gen ${gen}`;
      }
    }

    // 채팅 입력창 placeholder에 현재 직원 이름 자동 반영 (예: "@기획 / @나갑돌")
    const analyst = (S.staff || []).find((s) => s.id === 'analyst') || S.staff[1] || { roleName: '기획', name: '나갑돌' };
    $('#chatInput').placeholder = `업무 지시 입력... (@${analyst.roleName} 빠른 작업, @${analyst.name} 사적 대화)`;
  }

  // 프로젝트 드롭다운 메뉴 렌더링 (수정/삭제 버튼 포함)
  function renderProjectMenu() {
    const m = $('#projMenu');
    const live = S.liveProjects || [];
    m.innerHTML = '<div class="menu-h">프로젝트 전환</div>'
      + live.map((p) => `<div class="proj-item ${p.id === S.activeProjectId ? 'on' : ''}">
          <button class="proj-pick" data-pick="${p.id}"><span class="task-id">${p.id}</span> <span class="proj-item-name">${esc(p.name)}</span></button>
          <button class="proj-act" data-edit="${p.id}">수정</button>
          <button class="proj-act danger" data-del="${p.id}">삭제</button>
        </div>`).join('')
      + '<hr><button class="proj-add" data-act="add">+ 프로젝트 추가</button>';

    m.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.onclick = async () => {
        m.classList.add('hidden');
        const id = btn.getAttribute('data-pick');
        const res = await api('/api/projects', 'POST', { action: 'select', id });
        applyState(res.state);
        toast(`프로젝트 전환: ${id}`);
      };
    });

    m.querySelectorAll('[data-edit]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        m.classList.add('hidden');
        openProjectModal('edit', btn.getAttribute('data-edit'));
      };
    });

    m.querySelectorAll('[data-del]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        m.classList.add('hidden');
        openProjectModal('delete', btn.getAttribute('data-del'));
      };
    });

    const addBtn = m.querySelector('[data-act="add"]');
    if (addBtn) {
      addBtn.onclick = () => {
        m.classList.add('hidden');
        openProjectModal('create');
      };
    }
  }

  function openProjectModal(mode, projectId = null) {
    const modal = $('#projModal');
    const title = $('#projModalTitle');
    const body = $('#projModalBody');
    const proj = (S.liveProjects || []).find((p) => p.id === projectId);

    if (mode === 'delete' && proj) {
      const runningInProj = (S.tasks || []).filter(
        (t) => t.projectId === proj.id && ['running', 'waiting_approval', 'meeting'].includes(t.status)
      ).length;
      title.textContent = `프로젝트 삭제 확인 (${proj.id})`;
      body.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:12px;">
          <p><strong>${esc(proj.name)} (${proj.id})</strong> 프로젝트를 목록에서 삭제하시겠습니까?</p>
          <ul style="padding-left:18px;font-size:13px;color:var(--text-sub);line-height:1.6;">
            <li>산출물 폴더(<code>shared/${proj.id}/</code>)와 참고 경로의 원본 코드는 지워지지 않고 그대로 남습니다.</li>
            <li>업무 목록에는 <code>(삭제됨)</code> 표시로 기록이 유지됩니다.</li>
            <li>현재 진행 중인 업무 <strong>${runningInProj}건</strong>은 즉시 취소됩니다.</li>
          </ul>
          <div class="save-bar">
            <button id="projCancelBtn" class="ghost-btn">취소</button>
            <button id="projConfirmDelBtn" class="urgent-btn">삭제 실행</button>
          </div>
        </div>
      `;
      modal.classList.remove('hidden');
      $('#projCancelBtn').onclick = () => modal.classList.add('hidden');
      $('#projConfirmDelBtn').onclick = async () => {
        const res = await api('/api/projects', 'POST', { action: 'delete', id: proj.id });
        modal.classList.add('hidden');
        applyState(res.state);
        toast(`${proj.id} 프로젝트가 목록에서 삭제되었습니다.`);
      };
      return;
    }

    const isEdit = mode === 'edit' && proj;
    title.textContent = isEdit ? `프로젝트 설정 수정 (${proj.id})` : '새 프로젝트 추가';
    body.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div class="form-group">
          <label>프로젝트 이름</label>
          <input id="projNameInput" class="form-input" value="${esc(isEdit ? proj.name : '')}" placeholder="예: kbbk 이중화 분석">
        </div>
        <div class="form-group">
          <label>참고 경로 (실제 코드/문서 폴더)</label>
          <div class="form-row">
            <input id="projRefInput" class="form-input" value="${esc(isEdit ? (proj.refPath || '') : (S.config.projectPath || ''))}" placeholder="비워두면 코드 확인 없이 shared/에만 작성함">
            <button id="projCheckPathBtn" class="ghost-btn">경로 확인</button>
          </div>
          <div id="projPathCheckResult" class="form-hint">산출물은 항상 <code>shared/${isEdit ? proj.id : 'P-xxxx'}/</code>에 저장됩니다.</div>
        </div>
        <div class="save-bar">
          <button id="projCancelBtn" class="ghost-btn">취소</button>
          <button id="projSaveBtn" class="send-btn">${isEdit ? '저장' : '추가'}</button>
        </div>
      </div>
    `;
    modal.classList.remove('hidden');

    $('#projCancelBtn').onclick = () => modal.classList.add('hidden');
    $('#projCheckPathBtn').onclick = async () => {
      const pVal = $('#projRefInput').value.trim();
      const res = await api('/api/check-path', 'POST', { path: pVal });
      const infoEl = $('#projPathCheckResult');
      if (res.ok) {
        const dirs = (res.entries || []).filter((e) => e.isDir).map((e) => e.name).slice(0, 8);
        infoEl.textContent = `확인됨 (${res.path}) · 하위 폴더: ${dirs.length ? dirs.join(', ') : '없음'}`;
        infoEl.style.color = 'var(--accent)';
      } else {
        infoEl.textContent = res.message;
        infoEl.style.color = 'var(--warn)';
      }
    };

    $('#projSaveBtn').onclick = async () => {
      const name = $('#projNameInput').value.trim();
      const refPath = $('#projRefInput').value.trim();
      if (!name) return toast('프로젝트 이름을 입력해 주세요.');
      const res = await api('/api/projects', 'POST', {
        action: isEdit ? 'update' : 'create',
        id: isEdit ? proj.id : undefined,
        name,
        refPath
      });
      modal.classList.add('hidden');
      applyState(res.state);
      toast(isEdit ? '프로젝트 설정이 수정되었습니다.' : `새 프로젝트(${res.project.id})가 추가되었습니다.`);
    };
  }

  function renderApprovalBanner() {
    const banner = $('#approvalBanner');
    const ap = S.pendingApproval;
    if (ap) {
      banner.dataset.kind = 'task';
      banner.classList.remove('hidden');
      $('#approvalTitle').textContent = `[${ap.taskId}] ${ap.title}`;
      $('#approvalSummary').textContent = ap.summary || '';
      $('#approvalScope').textContent = ap.scope || '';
      $('#approveBtn').textContent = '승인 (개발 진행)';
      return;
    }

    const rsi = S.rsi;
    if (rsi && rsi.stage === 'waiting_approval' && rsi.currentCycle) {
      const c = rsi.currentCycle;
      banner.dataset.kind = 'rsi';
      banner.classList.remove('hidden');
      $('#approvalTitle').textContent = `🧬 [RSI Gen ${c.targetGeneration} 자가 개선] ${c.title}`;
      $('#approvalSummary').textContent = (c.proposal || '').replace(/^#.*$/gm, '').trim().slice(0, 220);
      $('#approvalScope').textContent = `검토 완료 (${c.id}) · 상세 내용은 좌측 [🧬 RSI] 탭에서 확인 가능합니다.`;
      $('#approveBtn').textContent = '승인 (자가 구현 실행)';
      return;
    }

    banner.classList.add('hidden');
  }

  // 대시보드 탭 렌더링
  function renderDashboard() {
    const staff = S.staff || [];
    const workingCount = staff.filter((s) => ['working', 'meeting'].includes(s.status)).length;
    const thinkingCount = staff.filter((s) => s.status === 'thinking').length;
    const errorCount = staff.filter((s) => s.status === 'error').length;
    const idleCount = staff.filter((s) => !['working', 'meeting', 'thinking', 'error'].includes(s.status)).length;
    const activeTotal = workingCount + thinkingCount;

    $('#sumWorking').textContent = workingCount;
    $('#sumThinking').textContent = thinkingCount;
    $('#sumIdle').textContent = idleCount;
    $('#sumError').textContent = errorCount;

    $('#dashTokens').textContent = Number(S.usage.totalTokens || 0).toLocaleString();
    $('#dashCost').textContent = `$${Number(S.usage.costUsd || 0).toFixed(4)}`;
    $('#dashRuns').textContent = Number(S.usage.runs || 0);

    // 대시보드 탭 옆 일하는 인원 수 초록 배지
    const wBadge = $('#workingCountBadge');
    if (activeTotal > 0) {
      wBadge.textContent = activeTotal;
      wBadge.classList.remove('hidden');
    } else {
      wBadge.classList.add('hidden');
    }
    $('#railCountBadge').textContent = activeTotal > 0 ? activeTotal : (S.messages || []).length;

    // 진행 중 업무 섹션
    const taskBox = $('#dashActiveTask');
    const t = S.activeTask;
    if (!t) {
      taskBox.innerHTML = `<div style="color:var(--text-sub);font-size:12px;">현재 진행 중인 업무가 없습니다. (클릭하여 이전 업무 목록 보기)</div>`;
      taskBox.onclick = showTasks;
    } else {
      const workingNames = staff
        .filter((s) => s.taskId === t.id || ['working', 'thinking', 'meeting'].includes(s.status))
        .map((s) => `${s.roleName} ${s.name}`)
        .join(', ');
      const statusBadges = [];
      if (t.status === 'meeting') statusBadges.push('<span class="msg-type-badge quick">회의 중</span>');
      if (t.status === 'waiting_approval') statusBadges.push('<span class="msg-type-badge approve">승인 필요</span>');
      if (t.retries > 0) statusBadges.push(`<span class="msg-type-badge" style="color:var(--danger);">테스트 재시도 ${t.retries}회</span>`);

      taskBox.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
          <div><span class="task-id">${t.id}</span> <strong>${esc(t.title)}</strong></div>
          <div style="display:flex;gap:4px;">${statusBadges.join('')}</div>
        </div>
        <div style="font-size:12px;color:var(--text-sub);">
          시작: ${timeAgo(t.createdAt)} · 참여 직원: ${esc(workingNames || '대기 중')}
        </div>
      `;
      taskBox.onclick = showTasks;
    }

    // 직원 카드 리스트
    const listEl = $('#dashStaffList');
    listEl.innerHTML = staff.map((s) => {
      const isWorking = ['working', 'thinking', 'meeting'].includes(s.status);
      const bgStyle = isWorking ? `background: linear-gradient(135deg, ${s.color}22, var(--bg-card)); border-color: ${s.color};` : '';
      const toolsHtml = (s.recentTools || []).slice(0, 3).map((tl) => {
        return `<div>• ${timeAgo(tl.createdAt)} ${esc(tl.summary)}</div>`;
      }).join('');

      const statusLabelMap = {
        working: '작업 중',
        thinking: '생각 중',
        meeting: '회의 중',
        waiting_approval: '승인 대기',
        chatting: '잡담 중',
        vacation: '휴가',
        error: '오류',
        idle: '대기'
      };

      return `
        <div class="staff-card ${S.selectedStaffId === s.id ? 'selected' : ''}" data-staff="${s.id}" style="${bgStyle}">
          <div class="sc-top">
            <div class="sc-ident">
              <span class="sc-tag" style="background:${s.color};">${esc(s.roleName)} ${esc(s.name)}</span>
              <span style="font-size:11px;color:var(--text-sub);">${esc(s.roomName || '메인 사무실')}</span>
            </div>
            <span class="sc-status ${s.status}">${statusLabelMap[s.status] || '대기'}</span>
          </div>
          <div class="sc-desc">${esc(s.statusText || '대기 중')}</div>
          ${toolsHtml ? `<div class="sc-tools">${toolsHtml}</div>` : ''}
          <div class="sc-foot">
            <span>업무: ${s.taskId || '-'}</span>
            <span>대기 쪽지: ${s.queuedCount || 0}건</span>
            <span>모델: ${esc(s.model || 'sonnet')}</span>
            <span>오늘 토큰: ${Number(s.todayTokens || 0).toLocaleString()}</span>
            <span>활동: ${timeAgo(s.lastActiveAt)}</span>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.staff-card').forEach((card) => {
      card.onclick = () => {
        openDetailPanel(card.getAttribute('data-staff'));
      };
    });
  }

  // 사내 메신저 필터 및 목록 렌더링
  function renderMessengerFilters() {
    const dateSel = $('#msgDateSelect');
    const curDate = S.msgFilter.date || (S.availableDates && S.availableDates[0]) || '';
    const dates = S.availableDates && S.availableDates.length ? S.availableDates : [curDate];
    dateSel.innerHTML = `<option value="">전체 날짜</option>` + dates.map((d) => `<option value="${d}" ${d === S.msgFilter.date ? 'selected' : ''}>${d}</option>`).join('');

    const scopeSel = $('#msgScopeSelect');
    const curScope = S.msgFilter.scope || 'all';
    const projOpts = (S.projects || []).map(
      (p) => `<option value="${p.id}" ${curScope === p.id ? 'selected' : ''}>${p.id} · ${esc(p.name)}${p.deleted ? ' (삭제됨)' : ''}</option>`
    ).join('');
    scopeSel.innerHTML = `
      <option value="all" ${curScope === 'all' ? 'selected' : ''}>전체 범위</option>
      <option value="chat" ${curScope === 'chat' ? 'selected' : ''}>잡담 (사적 대화)</option>
      ${projOpts}
    `;
  }

  function staffDisplayName(id) {
    if (id === 'user') return `${S.config.ceoName || '조이'}님`;
    const st = (S.staff || []).find((s) => s.id === id);
    return st ? `${st.roleName} ${st.name}` : id;
  }

  function renderMessengerList(scrollToBottom = false) {
    const listEl = $('#msgList');
    const { date, scope, tags } = S.msgFilter;
    const filtered = (S.messages || []).filter((m) => {
      if (date && m.date && m.date !== date) return false;
      if (scope === 'chat') {
        if (m.type !== 'chat') return false;
      } else if (scope && scope !== 'all') {
        let pId = m.projectId;
        if (!pId && m.task) {
          const t = (S.tasks || []).find((x) => x.id === m.task);
          if (t) pId = t.projectId;
        }
        if (pId !== scope) return false;
      }
      if (tags.length > 0 && !tags.includes(m.type)) return false;
      return true;
    });

    $('#msgCountBadge').textContent = filtered.length;

    const typeNameMap = {
      request: '요청',
      report: '보고',
      memo: '메모',
      chat: '잡담',
      quick: '빠른 작업',
      approve: '승인'
    };

    listEl.innerHTML = filtered.length === 0
      ? `<div style="color:var(--text-sub);text-align:center;padding:24px 8px;">조건에 맞는 대화 기록이 없습니다.</div>`
      : filtered.map((m) => {
          const filesHtml = Array.isArray(m.files) && m.files.length
            ? `<div class="msg-files">${m.files.map((f) => `<a class="msg-file-link" href="${esc(f.url || ('/' + f.path))}" target="_blank">📎 ${esc(f.name)} (${formatBytes(f.size)})</a>`).join('')}</div>`
            : '';
          const badgeProj = m.projectId ? `<span class="task-id">${esc(m.projectId)}</span>` : '';
          const badgeTask = m.task ? `<span class="task-id">${esc(m.task)}</span>` : '';
          const timeStr = m.createdAt ? new Date(m.createdAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';

          return `
            <div class="msg-card">
              <div class="msg-head">
                <div class="msg-route">
                  <span>${esc(staffDisplayName(m.from))}</span>
                  <span style="color:var(--text-muted);">→</span>
                  <span>${esc(staffDisplayName(m.to))}</span>
                  ${badgeProj} ${badgeTask}
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="msg-type-badge ${m.type}">${typeNameMap[m.type] || m.type}</span>
                  <span style="color:var(--text-muted);font-size:11px;">${timeStr}</span>
                </div>
              </div>
              <div class="msg-body">${esc(m.text)}</div>
              ${filesHtml}
            </div>
          `;
        }).join('');

    if (scrollToBottom) {
      listEl.scrollTop = listEl.scrollHeight;
    }
  }

  // 우측 캐릭터 상세 패널 열기 및 렌더링
  function openDetailPanel(roleId) {
    S.selectedStaffId = roleId;
    if (office) office.setSelectedStaff(roleId);
    $('#detailPanel').classList.remove('hidden');
    renderDetailPanel(roleId);
    renderDashboard();
  }

  function renderDetailPanel(roleId) {
    const st = (S.staff || []).find((s) => s.id === roleId);
    if (!st) return;

    $('#detailColorDot').style.background = st.color || '#22c55e';
    $('#detailTitle').textContent = `${st.roleName} ${st.name}`;
    $('#detailStatusBadge').textContent = st.statusText || '대기 중';
    $('#detailHabit').textContent = st.habit || '';
    $('#detailInfoLine').textContent = `위치: ${st.roomName || '메인 사무실'} · 모델: ${st.model || 'sonnet'} · 오늘 토큰: ${Number(st.todayTokens || 0).toLocaleString()}`;

    // 아바타 캔버스 미리보기
    const av = $('#detailAvatarCanvas');
    const actx = av.getContext('2d');
    actx.clearRect(0, 0, 64, 64);
    const img = office && office.sprites[st.sprite || 'char_01'];
    if (img && img.complete && img.naturalWidth > 0) {
      actx.imageSmoothingEnabled = false;
      actx.drawImage(img, 0, 0, 32, 48, 12, 4, 40, 56);
    }

    // 대화 내역
    const myMsgs = (S.messages || []).filter((m) => m.from === roleId || m.to === roleId).slice(-40).reverse();
    $('#detailChatPane').innerHTML = myMsgs.length === 0
      ? `<div style="color:var(--text-sub);font-size:12px;">아직 주고받은 쪽지가 없습니다.</div>`
      : myMsgs.map((m) => `
          <div class="msg-card">
            <div class="msg-head">
              <strong>${esc(staffDisplayName(m.from))} → ${esc(staffDisplayName(m.to))}</strong>
              <span style="font-size:11px;color:var(--text-muted);">${timeAgo(m.createdAt)}</span>
            </div>
            <div class="msg-body">${esc(m.text)}</div>
          </div>
        `).join('');

    // 활동 기록 (실행 명령, 읽은 파일, 오류 문구 등)
    const acts = st.activities || [];
    $('#detailActPane').innerHTML = acts.length === 0
      ? `<div style="color:var(--text-sub);font-size:12px;">아직 기록된 도구/명령 활동이 없습니다.</div>`
      : acts.map((a) => `
          <div class="msg-card">
            <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px;">${timeAgo(a.createdAt)}</div>
            <div style="font-size:12px;font-weight:700;">${esc(a.summary)}</div>
            ${a.detail ? `<div style="font-size:11px;color:var(--warn);margin-top:3px;">${esc(a.detail)}</div>` : ''}
          </div>
        `).join('');
  }

  // 업무 목록 모달 (헤더의 #taskChip 또는 대시보드 진행 중 업무 클릭 시)
  function showTasks() {
    const modal = $('#tasksModal');
    const body = $('#tasksModalBody');
    const tasks = S.tasks || [];

    body.innerHTML = tasks.length === 0
      ? `<div style="color:var(--text-sub);text-align:center;padding:30px;">등록된 업무 이력이 없습니다.</div>`
      : `<div style="display:flex;flex-direction:column;gap:12px;">
          ${tasks.map((t) => `
            <div class="staff-card" style="cursor:default;">
              <div class="sc-top">
                <div>
                  <span class="task-id">${esc(t.id)}</span>
                  <span class="task-id">${esc(t.projectId || 'P-0001')}</span>
                  ${t.projectDeleted ? `<span class="msg-type-badge" style="color:var(--danger);">(삭제됨)</span>` : ''}
                  <strong style="margin-left:6px;">${esc(t.title)}</strong>
                </div>
                <span class="sc-status ${t.status}">${esc(t.status)}</span>
              </div>
              <div style="font-size:12px;color:var(--text-sub);margin-top:6px;">
                산출물 경로: <code>${esc(t.outputDir || `shared/${t.projectId}/${t.id}`)}</code> · 생성: ${timeAgo(t.createdAt)}
              </div>
              ${t.finalReport ? `<pre style="margin-top:8px;padding:10px;background:var(--bg-input);border-radius:8px;white-space:pre-wrap;font-size:12px;color:var(--text-main);">${esc(t.finalReport)}</pre>` : ''}
            </div>
          `).join('')}
        </div>`;
    modal.classList.remove('hidden');
  }

  // 파일 첨부 업로드 처리 (최대 10개, 파일당 50MB)
  async function handleFileSelect(fileList) {
    const arr = Array.from(fileList || []);
    if (!arr.length) return;
    if (S.attachedFiles.length + arr.length > 10) {
      return toast('한 번에 최대 10개까지만 첨부할 수 있습니다.');
    }

    const payloadFiles = [];
    for (const f of arr) {
      if (f.size > 50 * 1024 * 1024) {
        toast(`파일 크기 초과 (최대 50MB): ${f.name}`);
        continue;
      }
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(f);
      });
      payloadFiles.push({ name: f.name, size: f.size, data: b64 });
    }

    if (!payloadFiles.length) return;
    try {
      const res = await api('/api/upload', 'POST', { files: payloadFiles });
      S.attachedFiles.push(...(res.files || []));
      renderAttachedChips();
      toast(`파일 ${res.files.length}개 첨부됨`);
    } catch (e) {
      toast(e.message);
    }
  }

  function renderAttachedChips() {
    const box = $('#attachList');
    if (S.attachedFiles.length === 0) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = S.attachedFiles.map((f, idx) => `
      <span class="attach-chip">
        📎 ${esc(f.name)} (${formatBytes(f.size)})
        <button data-rm="${idx}" title="첨부 취소">×</button>
      </span>
    `).join('');
    box.querySelectorAll('[data-rm]').forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.getAttribute('data-rm'));
        S.attachedFiles.splice(i, 1);
        renderAttachedChips();
      };
    });
  }

  // @멘션 자동완성 팝업 (역할=업무 지시, 이름=사적 대화 동시 표시)
  function updateMentionPopup() {
    const input = $('#chatInput');
    const pop = $('#mentionPopup');
    const val = input.value;
    const m = val.match(/(?:^|\s)@([^\s]*)$/);
    if (!m) {
      pop.classList.add('hidden');
      return;
    }
    const q = m[1].toLowerCase();
    const items = [];
    for (const s of S.staff || []) {
      if (s.active === false) continue;
      const roleDesc = s.id === 'pm' ? '업무 지시 (총괄 워크플로우)' : '빠른 작업 (검토 없이 바로 결과)';
      items.push({ token: `@${s.roleName}`, label: `@${s.roleName}`, desc: `${s.name} · ${roleDesc}`, color: s.color });
      items.push({ token: `@${s.name}`, label: `@${s.name}`, desc: `${s.roleName} · 사적 대화 (잡담 전용)`, color: s.color });
    }

    const matched = items.filter((it) => it.label.toLowerCase().includes(q) || it.desc.toLowerCase().includes(q));
    if (matched.length === 0) {
      pop.classList.add('hidden');
      return;
    }

    pop.classList.remove('hidden');
    pop.innerHTML = matched.map((it) => `
      <div class="mention-item" data-token="${esc(it.token)}">
        <div>
          <strong style="color:${it.color};">${esc(it.label)}</strong>
          <span style="margin-left:8px;color:var(--text-sub);font-size:12px;">${esc(it.desc)}</span>
        </div>
        <span style="font-size:11px;color:var(--text-muted);">클릭/ 선택</span>
      </div>
    `).join('');

    pop.querySelectorAll('.mention-item').forEach((el) => {
      el.onclick = () => {
        const tk = el.getAttribute('data-token');
        input.value = val.replace(/@([^\s]*)$/, `${tk} `);
        pop.classList.add('hidden');
        input.focus();
      };
    });
  }

  async function sendChat(urgent = false) {
    const input = $('#chatInput');
    const text = input.value.trim();
    const files = [...S.attachedFiles];
    if (!text && files.length === 0) return;

    input.value = '';
    S.attachedFiles = [];
    renderAttachedChips();
    $('#mentionPopup').classList.add('hidden');

    const newTask = S.newTaskMode;
    S.newTaskMode = false;
    $('#newTaskToggle').classList.remove('on');

    try {
      await api('/api/chat', 'POST', { text, files, urgent, newTask });
      if (urgent) toast('긴급 지시를 전달했습니다 (진행 중 작업은 뒤에 이어서 처리됩니다).');
    } catch (e) {
      toast(e.message);
    }
  }

  // 6페이지 설정 모달 렌더링 (기본 설정, 직원 설정, 모델 설정, Claude 계정, UI 설정, 정보)
  async function openSettingsModal(page = 'basic') {
    S.settingsPage = page;
    $$('.s-nav-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-spage') === page));
    $('#settingsModal').classList.remove('hidden');

    if (page === 'accounts') {
      try {
        const res = await api('/api/accounts');
        S.accounts = res.accounts || [];
      } catch {}
    }
    renderSettingsPage();
  }

  function renderSettingsPage() {
    const box = $('#settingsContent');
    const p = S.settingsPage;
    const cfg = S.config || {};

    if (p === 'basic') {
      box.innerHTML = `
        <h4>기본 설정</h4>
        <div class="form-group">
          <label>회사 이름</label>
          <input id="setCompanyName" class="form-input" value="${esc(cfg.companyName || 'Mada AI Agent Company')}">
        </div>
        <div class="form-group">
          <label>대표 이름 (화면과 직원 호칭에 "이름+님"으로 표시됨)</label>
          <input id="setCeoName" class="form-input" value="${esc(cfg.ceoName || '조이')}">
        </div>
        <div class="form-group">
          <label>기본 참고 프로젝트 경로</label>
          <div class="form-row">
            <input id="setProjPath" class="form-input" value="${esc(cfg.projectPath || '')}" placeholder="예: C:\\Users\\master\\Desktop\\Project\\kbbank">
            <button id="btnCheckProjPath" class="ghost-btn">경로 확인</button>
          </div>
          <div id="checkProjPathMsg" class="form-hint">비워두면 참고 경로 확인 없이 <code>shared/</code>에만 산출물을 작성합니다.</div>
        </div>
        <div class="form-group">
          <label>Claude 실행 파일 경로 (claudeBin)</label>
          <div class="form-row">
            <input id="setClaudeBin" class="form-input" value="${esc(cfg.claudeBin || 'claude')}" placeholder="claude 또는 전체 경로">
            <button id="btnCheckClaude" class="ghost-btn">실행 확인</button>
          </div>
          <div id="checkClaudeMsg" class="form-hint">터미널에서 <code>where claude</code>로 전체 경로를 확인할 수 있습니다.</div>
        </div>
        <div class="save-bar">
          <button id="saveBasicBtn" class="send-btn">기본 설정 저장</button>
        </div>

        <hr style="border:none;border-top:1px solid var(--border);margin:10px 0;">
        <h4>데이터 초기화 (히스토리 전체 초기화)</h4>
        <div class="form-hint">설정한 항목의 기록을 삭제합니다. 설정, 직원 설정, Claude 계정은 지워지지 않습니다.</div>
        <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;background:var(--bg-card);padding:12px;border-radius:10px;">
          <label><input type="checkbox" id="chkResetTasks" checked> 업무 기록 (업무 목록, 메신저, 활동 기록)</label>
          <label><input type="checkbox" id="chkResetMemory" checked> 직원 기억 (업무 대화와 사적 대화 기억)</label>
          <label><input type="checkbox" id="chkResetOutputs" checked> 업무 산출물 (shared/, roles/*/outputs/)</label>
          <label><input type="checkbox" id="chkResetUsage" checked> 사용량 (토큰 사용량 기록)</label>
        </div>
        <div>
          <button id="btnResetAllData" class="urgent-btn">히스토리 전체 초기화</button>
          <span id="resetDataConfirmHint" class="form-hint" style="margin-left:8px;">실수 방지를 위해 4초 안에 두 번 눌러야 실행됩니다.</span>
        </div>
      `;

      $('#btnCheckProjPath').onclick = async () => {
        const res = await api('/api/check-path', 'POST', { path: $('#setProjPath').value.trim() });
        const el = $('#checkProjPathMsg');
        if (res.ok) {
          const names = (res.entries || []).map((e) => (e.isDir ? `[${e.name}]` : e.name)).slice(0, 10);
          el.textContent = `확인됨: ${res.path} (${names.join(', ') || '빈 폴더'})`;
          el.style.color = 'var(--accent)';
        } else {
          el.textContent = res.message;
          el.style.color = 'var(--warn)';
        }
      };

      $('#btnCheckClaude').onclick = async () => {
        await api('/api/settings', 'POST', { claudeBin: $('#setClaudeBin').value.trim() });
        const res = await api('/api/accounts', 'POST', { action: 'check' });
        const el = $('#checkClaudeMsg');
        el.textContent = res.message;
        el.style.color = res.ok ? 'var(--accent)' : 'var(--danger)';
      };

      $('#saveBasicBtn').onclick = async () => {
        const patch = {
          companyName: $('#setCompanyName').value.trim() || 'Mada AI Agent Company',
          ceoName: $('#setCeoName').value.trim() || '조이',
          projectPath: $('#setProjPath').value.trim(),
          claudeBin: $('#setClaudeBin').value.trim() || 'claude'
        };
        const res = await api('/api/settings', 'POST', patch);
        S.config = res.config;
        renderHeader();
        toast('기본 설정이 저장되었습니다.');
      };

      let resetArmed = false;
      $('#btnResetAllData').onclick = async () => {
        const btn = $('#btnResetAllData');
        if (!resetArmed) {
          resetArmed = true;
          btn.textContent = '정말 초기화할까요? (4초 내 한 번 더 클릭)';
          setTimeout(() => {
            resetArmed = false;
            if ($('#btnResetAllData')) $('#btnResetAllData').textContent = '히스토리 전체 초기화';
          }, 4000);
          return;
        }
        resetArmed = false;
        const res = await api('/api/reset-data', 'POST', {
          tasks: $('#chkResetTasks').checked,
          memory: $('#chkResetMemory').checked,
          outputs: $('#chkResetOutputs').checked,
          usage: $('#chkResetUsage').checked
        });
        toast(`초기화 완료: ${(res.cleared || []).join(', ')}`);
        $('#settingsModal').classList.add('hidden');
      };
      return;
    }

    if (p === 'staff') {
      const colors = (cfg.palettes && cfg.palettes.colors) || [];
      const sprites = (cfg.palettes && cfg.palettes.sprites) || [];
      const draftStaff = JSON.parse(JSON.stringify(S.staff || []));
      const hasDesigner = draftStaff.some((s) => s.id === 'designer');

      const renderStaffCards = () => {
        box.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <h4>직원 설정 (이름, 성별, 캐릭터 12종, 이름표 색상 10색, 말투 메모)</h4>
            ${!hasDesigner ? `<button id="btnHireDesigner" class="btn-sm primary">+ 디자인 담당 채용</button>` : ''}
          </div>
          <div id="staffEditContainer" style="display:flex;flex-direction:column;gap:12px;">
            ${draftStaff.map((st, idx) => `
              <div class="staff-edit-card" data-sidx="${idx}">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <div style="display:flex;align-items:center;gap:8px;">
                    <span id="previewTag_${idx}" class="sc-tag" style="background:${st.color};">${esc(st.roleName)} ${esc(st.name)}</span>
                    <span style="font-size:12px;color:var(--text-sub);">역할 ID: <code>${st.id}</code></span>
                  </div>
                  <div style="display:flex;gap:8px;align-items:center;">
                    <label style="font-size:12px;"><input type="checkbox" class="st-vac" data-idx="${idx}" ${st.vacation ? 'checked' : ''}> 휴가 중</label>
                    ${st.id === 'designer' ? `<button class="proj-act danger st-fire" data-idx="${idx}">해고</button>` : ''}
                  </div>
                </div>
                <div class="form-row">
                  <input class="form-input st-name" data-idx="${idx}" value="${esc(st.name)}" placeholder="직원 이름">
                  <select class="form-select st-gender" data-idx="${idx}" style="max-width:90px;">
                    <option value="여" ${st.gender === '여' ? 'selected' : ''}>여</option>
                    <option value="남" ${st.gender === '남' ? 'selected' : ''}>남</option>
                  </select>
                  <select class="form-select st-sprite" data-idx="${idx}">
                    ${sprites.map((sp) => `<option value="${sp.id}" ${st.sprite === sp.id ? 'selected' : ''}>${esc(sp.label)}</option>`).join('')}
                  </select>
                </div>
                <div class="color-palette">
                  ${colors.map((c) => `
                    <button type="button" class="color-swatch ${st.color.toLowerCase() === c.hex.toLowerCase() ? 'selected' : ''}" data-idx="${idx}" data-hex="${c.hex}" style="background:${c.hex};">
                      ${esc(c.name)}
                    </button>
                  `).join('')}
                </div>
                <input class="form-input st-habit" data-idx="${idx}" value="${esc(st.habit || '')}" placeholder="말투 및 성격 메모 (PERSONA.md에 자동 반영됨)">
              </div>
            `).join('')}
          </div>
          <div class="save-bar" style="justify-content:space-between;align-items:center;">
            <div>
              <button id="btnResetAllMemory" class="urgent-btn">전체 기억 초기화</button>
              <span class="form-hint" style="margin-left:6px;">실수 방지를 위해 두 번 눌러야 실행됨 (작업 중인 직원은 건너뜀)</span>
            </div>
            <button id="saveStaffBtn" class="send-btn">직원 설정 저장</button>
          </div>
        `;

        box.querySelectorAll('.st-name').forEach((inp) => {
          inp.oninput = () => {
            const i = Number(inp.getAttribute('data-idx'));
            draftStaff[i].name = inp.value;
            $(`#previewTag_${i}`).textContent = `${draftStaff[i].roleName} ${draftStaff[i].name}`;
          };
        });
        box.querySelectorAll('.st-gender').forEach((sel) => {
          sel.onchange = () => {
            draftStaff[Number(sel.getAttribute('data-idx'))].gender = sel.value;
          };
        });
        box.querySelectorAll('.st-sprite').forEach((sel) => {
          sel.onchange = () => {
            draftStaff[Number(sel.getAttribute('data-idx'))].sprite = sel.value;
          };
        });
        box.querySelectorAll('.st-habit').forEach((inp) => {
          inp.oninput = () => {
            draftStaff[Number(inp.getAttribute('data-idx'))].habit = inp.value;
          };
        });
        box.querySelectorAll('.st-vac').forEach((chk) => {
          chk.onchange = () => {
            draftStaff[Number(chk.getAttribute('data-idx'))].vacation = chk.checked;
          };
        });
        box.querySelectorAll('.color-swatch').forEach((sw) => {
          sw.onclick = () => {
            const i = Number(sw.getAttribute('data-idx'));
            const hex = sw.getAttribute('data-hex');
            draftStaff[i].color = hex;
            $(`#previewTag_${i}`).style.background = hex;
            sw.parentElement.querySelectorAll('.color-swatch').forEach((b) => b.classList.remove('selected'));
            sw.classList.add('selected');
          };
        });

        const hireBtn = $('#btnHireDesigner');
        if (hireBtn) {
          hireBtn.onclick = () => {
            draftStaff.push({
              id: 'designer',
              roleName: '디자인',
              name: '한소희',
              gender: '여',
              sprite: 'char_04',
              color: '#D46A92',
              habit: '감각적이고 디테일에 강함. "핏이 딱 사는데요?"라는 표현을 씀.',
              active: true,
              vacation: false
            });
            renderStaffCards();
          };
        }

        box.querySelectorAll('.st-fire').forEach((btn) => {
          btn.onclick = () => {
            const i = Number(btn.getAttribute('data-idx'));
            draftStaff.splice(i, 1);
            renderStaffCards();
          };
        });

        let memArmed = false;
        $('#btnResetAllMemory').onclick = async () => {
          const b = $('#btnResetAllMemory');
          if (!memArmed) {
            memArmed = true;
            b.textContent = '한 번 더 누르면 전체 기억 초기화 실행';
            setTimeout(() => {
              memArmed = false;
              if ($('#btnResetAllMemory')) $('#btnResetAllMemory').textContent = '전체 기억 초기화';
            }, 4000);
            return;
          }
          memArmed = false;
          const res = await api('/api/reset-memory', 'POST', {});
          const skipMsg = res.skipped && res.skipped.length ? ` (작업 중 제외: ${res.skipped.join(', ')})` : '';
          toast(`기억 초기화 완료: ${(res.reset || []).join(', ')}${skipMsg}`);
        };

        $('#saveStaffBtn').onclick = async () => {
          try {
            const res = await api('/api/staff', 'POST', { staff: draftStaff });
            S.staff = res.staff;
            toast('직원 설정이 저장되어 사무실에 바로 반영되었습니다.');
          } catch (e) {
            toast(e.message);
          }
        };
      };

      renderStaffCards();
      return;
    }

    if (p === 'models') {
      const models = cfg.models || {};
      const opts = ['sonnet', 'opus', 'haiku'];
      box.innerHTML = `
        <h4>모델 및 실행 한도 설정</h4>
        <div class="form-hint">기본 모델을 전부 sonnet으로 두면 속도가 빠르고 토큰 소모가 적습니다. 사적 대화와 놀이 대사는 haiku를 권장합니다.</div>
        ${(S.staff || []).map((s) => `
          <div class="form-row">
            <label style="width:140px;font-weight:700;">${esc(s.roleName)} (${esc(s.name)})</label>
            <select class="form-select role-model-sel" data-role="${s.id}">
              ${opts.map((m) => `<option value="${m}" ${(models[s.id] || 'sonnet') === m ? 'selected' : ''}>${m}</option>`).join('')}
            </select>
          </div>
        `).join('')}
        <div class="form-row">
          <label style="width:140px;font-weight:700;">사적 대화·놀이 대사</label>
          <select id="setChatModel" class="form-select">
            ${opts.map((m) => `<option value="${m}" ${(cfg.chatModel || 'haiku') === m ? 'selected' : ''}>${m}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <label><input type="checkbox" id="setFunLLM" ${cfg.funLLM !== false ? 'checked' : ''}> AI 놀이 대사 켜기 (끄면 준비된 대사만 사용하여 토큰 절약)</label>
        </div>
        <div class="form-row">
          <label style="width:200px;">한 번 실행 최대 단계 수 (업무 / 빠른 작업)</label>
          <input id="setMaxSteps" type="number" class="form-input" value="${Number(cfg.maxSteps || 30)}" min="5" max="100">
          <input id="setQuickSteps" type="number" class="form-input" value="${Number(cfg.quickMaxSteps || 15)}" min="3" max="50">
        </div>
        <div class="form-row">
          <label style="width:200px;">테스트 실패 시 자동 되돌림 횟수</label>
          <input id="setMaxRetries" type="number" class="form-input" value="${Number(cfg.maxRetries ?? 3)}" min="0" max="10">
        </div>
        <div class="save-bar">
          <button id="saveModelsBtn" class="send-btn">모델 설정 저장</button>
        </div>
      `;

      $('#saveModelsBtn').onclick = async () => {
        const nextModels = {};
        box.querySelectorAll('.role-model-sel').forEach((sel) => {
          nextModels[sel.getAttribute('data-role')] = sel.value;
        });
        await api('/api/settings', 'POST', {
          models: nextModels,
          chatModel: $('#setChatModel').value,
          funLLM: $('#setFunLLM').checked,
          maxSteps: Number($('#setMaxSteps').value || 30),
          quickMaxSteps: Number($('#setQuickSteps').value || 15),
          maxRetries: Number($('#setMaxRetries').value ?? 3)
        });
        toast('모델 설정이 저장되었습니다.');
      };
      return;
    }

    if (p === 'accounts') {
      box.innerHTML = `
        <h4>Claude 계정 연동</h4>
        <div class="form-hint">구독 로그인 계정(전용 폴더 분리)과 API 키 계정을 추가하고 사용할 계정을 선택할 수 있습니다.</div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${(S.accounts || []).map((a) => `
            <div class="staff-edit-card" style="flex-direction:row;justify-content:space-between;align-items:center;">
              <div>
                <strong>${esc(a.name)}</strong>
                <span class="msg-type-badge" style="margin-left:6px;">${a.type === 'apiKey' ? 'API 키' : '구독 로그인'}</span>
                ${a.active ? `<span class="ver-badge" style="margin-left:6px;">사용 중</span>` : ''}
                ${a.maskedKey ? `<div class="form-hint">${esc(a.maskedKey)}</div>` : ''}
              </div>
              <div style="display:flex;gap:6px;">
                ${!a.active ? `<button class="btn-sm primary acc-use" data-id="${a.id}">사용</button>` : ''}
                <button class="btn-sm acc-check" data-id="${a.id}">연결 확인</button>
                ${a.type === 'subscription' ? `<button class="btn-sm acc-login" data-id="${a.id}">로그인 창 열기</button>` : ''}
                ${!a.isDefault ? `<button class="proj-act danger acc-del" data-id="${a.id}">삭제</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
        <hr style="border:none;border-top:1px solid var(--border);margin:8px 0;">
        <h4>새 계정 추가</h4>
        <div class="form-row">
          <input id="newAccName" class="form-input" placeholder="계정 별칭 (예: 부계정 구독, 팀 API 키)">
          <select id="newAccType" class="form-select" style="max-width:150px;">
            <option value="subscription">구독 로그인</option>
            <option value="apiKey">API 키</option>
          </select>
        </div>
        <div class="form-row">
          <input id="newAccKey" class="form-input" placeholder="API 키 선택 시 sk-ant-... 입력">
          <button id="btnAddAcc" class="send-btn">계정 추가</button>
        </div>
      `;

      box.querySelectorAll('.acc-use').forEach((btn) => {
        btn.onclick = async () => {
          const res = await api('/api/accounts', 'POST', { action: 'select', id: btn.getAttribute('data-id') });
          S.accounts = res.accounts;
          renderSettingsPage();
          toast('사용할 Claude 계정이 변경되었습니다.');
        };
      });
      box.querySelectorAll('.acc-check').forEach((btn) => {
        btn.onclick = async () => {
          const res = await api('/api/accounts', 'POST', { action: 'check', id: btn.getAttribute('data-id') });
          toast(res.message);
        };
      });
      box.querySelectorAll('.acc-login').forEach((btn) => {
        btn.onclick = async () => {
          const res = await api('/api/accounts', 'POST', { action: 'login', id: btn.getAttribute('data-id') });
          toast(res.message);
        };
      });
      box.querySelectorAll('.acc-del').forEach((btn) => {
        btn.onclick = async () => {
          const res = await api('/api/accounts', 'POST', { action: 'remove', id: btn.getAttribute('data-id') });
          S.accounts = res.accounts;
          renderSettingsPage();
          toast('계정이 삭제되었습니다.');
        };
      });
      $('#btnAddAcc').onclick = async () => {
        try {
          const res = await api('/api/accounts', 'POST', {
            action: 'add',
            name: $('#newAccName').value.trim(),
            type: $('#newAccType').value,
            apiKey: $('#newAccKey').value.trim()
          });
          S.accounts = res.accounts;
          renderSettingsPage();
          toast('새 계정이 추가되었습니다.');
        } catch (e) {
          toast(e.message);
        }
      };
      return;
    }

    if (p === 'ui') {
      box.innerHTML = `
        <h4>UI 및 화면 동작 설정</h4>
        <div class="form-row">
          <label><input type="checkbox" id="setMsgCollapsed" ${cfg.messengerCollapsed ? 'checked' : ''}> 시작할 때 좌측 패널을 접힌 채로 시작</label>
        </div>
        <div class="form-group">
          <label>말풍선 넘김 속도 (3줄 초과 시 롤링 속도)</label>
          <select id="setBubbleSpeed" class="form-select">
            <option value="slow" ${cfg.bubbleSpeed === 'slow' ? 'selected' : ''}>느리게</option>
            <option value="normal" ${(!cfg.bubbleSpeed || cfg.bubbleSpeed === 'normal') ? 'selected' : ''}>보통 (권장)</option>
            <option value="fast" ${cfg.bubbleSpeed === 'fast' ? 'selected' : ''}>빠르게</option>
          </select>
        </div>
        <div class="form-group">
          <label>자유 이동 전환까지 걸리는 대기 시간 (초)</label>
          <input id="setIdleSec" type="number" class="form-input" value="${Number(cfg.idleToBreakSec ?? 25)}" min="5" max="300">
        </div>
        <div class="form-group">
          <label>기본 확대 배율 (0.7 ~ 3.0)</label>
          <input id="setDefaultZoom" type="number" step="0.1" class="form-input" value="${Number(cfg.defaultZoom || 1)}" min="0.7" max="3.0">
        </div>
        <div class="save-bar">
          <button id="saveUiBtn" class="send-btn">UI 설정 저장</button>
        </div>
      `;

      $('#saveUiBtn').onclick = async () => {
        const patch = {
          messengerCollapsed: $('#setMsgCollapsed').checked,
          bubbleSpeed: $('#setBubbleSpeed').value,
          idleToBreakSec: Number($('#setIdleSec').value || 25),
          defaultZoom: Number($('#setDefaultZoom').value || 1)
        };
        const res = await api('/api/settings', 'POST', patch);
        S.config = res.config;
        if (office) office.setConfig(S.config);
        toast('UI 설정이 저장되었습니다.');
      };
      return;
    }

    if (p === 'about') {
      box.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;gap:14px;padding:24px 12px;text-align:center;">
          <img src="/logo.svg" alt="logo" style="width:72px;height:72px;">
          <h3>${esc(cfg.companyName || 'Mada AI Agent Company')}</h3>
          <div class="ver-badge" style="font-size:14px;padding:4px 14px;">버전 v${esc(S.appVersion || '0.6.0')} (화면-서버 호환 번호: ${CLIENT_VERSION})</div>
          <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:10px;padding:14px 22px;width:min(420px,100%);text-align:left;font-size:13px;line-height:1.8;">
            <div>• <strong>실행 모드</strong>: ${S.mode.toUpperCase()}</div>
            <div>• <strong>실행 중인 OS</strong>: ${esc(S.os || navigator.platform)}</div>
            <div>• <strong>Node.js 버전</strong>: ${esc(S.node || '-')}</div>
            <div>• <strong>제작자</strong>: Mada</div>
          </div>
          <div style="margin-top:8px;font-weight:800;color:var(--accent);font-size:15px;">Made by Mada</div>
        </div>
      `;
    }
  }

  // RSI 설정 폼 값 수집
  function collectRsiConfigFromInputs() {
    return {
      autonomy: $('#rsiAutonomySelect').value,
      focus: $('#rsiFocusSelect').value,
      customPrompt: $('#rsiCustomPromptInput').value.trim(),
      allowedScopes: {
        roles: $('#rsiScopeRoles').checked,
        web: $('#rsiScopeWeb').checked,
        server: $('#rsiScopeServer').checked
      },
      maxCyclesPerRun: Number($('#rsiMaxCyclesInput').value || 5),
      cooldownSec: Number($('#rsiCooldownInput').value || 20),
      maxDailyCostUsd: Number($('#rsiMaxCostInput').value || 5),
      autoReloadWeb: $('#rsiAutoReloadChk').checked
    };
  }

  // RSI (자가 개발 모드) 탭 렌더링
  function renderRsiPane() {
    const r = S.rsi;
    if (!r || !$('#rsiPane')) return;
    const cfg = r.config || {};
    const gen = r.generation || 0;

    $('#rsiHeroGen').textContent = `Gen ${gen}`;
    $('#rsiStageSub').textContent = r.running || r.loopEnabled || r.stage === 'waiting_approval'
      ? `${r.stageLabel || '자가 개발 중'} · 자율 수준: ${cfg.autonomy === 'full' ? '완전자율' : '반자동(승인)'}`
      : '대기 중 · 회사가 스스로 시스템 코드와 지침을 진단·구현·검증하여 진화합니다';

    // 6단계 파이프라인 스테퍼 표시
    const stageOrder = ['observe', 'review', 'waiting_approval', 'implement', 'verify', 'reflect'];
    const curIdx = stageOrder.indexOf(r.stage);
    $$('#rsiStepper .rsi-step').forEach((el) => {
      const sKey = el.getAttribute('data-rstep');
      const idx = stageOrder.indexOf(sKey);
      el.classList.remove('done', 'current');
      if (curIdx >= 0) {
        if (idx < curIdx) el.classList.add('done');
        else if (idx === curIdx) el.classList.add('current');
      }
    });

    // 현재 실행 중 사이클 안내 박스
    const activeInfo = $('#rsiActiveCycleInfo');
    if (r.currentCycle && (r.running || r.stage === 'cooldown')) {
      activeInfo.classList.remove('hidden');
      activeInfo.innerHTML = `<div><strong>[${esc(r.currentCycle.id)} · 목표 Gen ${r.currentCycle.targetGeneration}]</strong> ${esc(r.currentCycle.title)}</div>`;
    } else if (r.loopEnabled && r.stage === 'cooldown') {
      activeInfo.classList.remove('hidden');
      activeInfo.innerHTML = `<div>⏳ 다음 세대 자가 진화를 준비하며 휴식 중입니다... (${cfg.cooldownSec || 20}초 간격)</div>`;
    } else {
      activeInfo.classList.add('hidden');
    }

    // 제어 버튼 활성화 상태
    const isBusy = !!(r.running || r.loopEnabled);
    $('#rsiStartLoopBtn').classList.toggle('hidden', isBusy);
    $('#rsiStopBtn').classList.toggle('hidden', !isBusy && r.stage !== 'waiting_approval');
    $('#rsiRunOnceBtn').disabled = !!(r.running || r.stage === 'waiting_approval');

    $('#rsiSessionRuns').textContent = `${r.cyclesRunInSession || 0}/${cfg.maxCyclesPerRun || 5}`;
    $('#rsiTodayCost').textContent = `$${Number(r.todayRsiCostUsd || 0).toFixed(4)} / $${Number(cfg.maxDailyCostUsd || 5).toFixed(2)}`;

    const needsRestart = (r.history || []).some((h) => h.status === 'done' && h.needsServerRestart);
    $('#rsiRestartServerBtn').classList.toggle('highlight', needsRestart);

    // 승인 대기 카드 렌더링
    const apBox = $('#rsiApprovalBox');
    if (r.stage === 'waiting_approval' && r.currentCycle) {
      const c = r.currentCycle;
      apBox.classList.remove('hidden');
      apBox.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="color:#fde68a;font-size:13px;">🔔 [${esc(c.id)}] Gen ${c.targetGeneration} 구현 승인 요청</strong>
          <div style="display:flex;gap:8px;font-size:11px;">
            <a href="/shared/RSI/${esc(c.id)}/proposal.md" target="_blank" class="rsi-doc-link">기획안</a>
            <a href="/shared/RSI/${esc(c.id)}/review.md" target="_blank" class="rsi-doc-link">검토서</a>
          </div>
        </div>
        <div style="font-size:12.5px;font-weight:700;color:#fff;">${esc(c.title)}</div>
        <div style="font-size:11.5px;color:#cbd5e1;max-height:92px;overflow-y:auto;background:rgba(15,23,42,0.7);padding:7px 9px;border-radius:6px;white-space:pre-wrap;">${esc((c.proposal || '').slice(0, 420))}</div>
        <input id="rsiApproveComment" type="text" class="form-input" style="padding:6px 8px;font-size:12px;" placeholder="추가 지시 또는 반려 사유 (선택 입력)">
        <div style="display:flex;gap:6px;">
          <button id="rsiApproveExecBtn" class="btn-approve" style="flex:1;">✅ 승인 후 자가 구현</button>
          <button id="rsiRejectExecBtn" class="btn-reject">반려(건너뛰기)</button>
        </div>
      `;
      $('#rsiApproveExecBtn').onclick = async () => {
        try {
          const comment = $('#rsiApproveComment').value.trim();
          await api('/api/rsi/approve', 'POST', { comment });
          toast('🧬 자가 개선안 승인 완료! 백업 스냅샷 생성 후 코드 구현을 시작합니다.');
        } catch (e) {
          toast(e.message);
        }
      };
      $('#rsiRejectExecBtn').onclick = async () => {
        try {
          const reason = $('#rsiApproveComment').value.trim();
          await api('/api/rsi/reject', 'POST', { reason });
          toast('해당 RSI 제안을 반려(건너뛰기)했습니다.');
        } catch (e) {
          toast(e.message);
        }
      };
    } else {
      apBox.classList.add('hidden');
      apBox.innerHTML = '';
    }

    // 입력 포커스 중이 아닐 때만 설정 폼 동기화
    const activeEl = document.activeElement;
    const rsiConfigEl = $('#rsiConfigDetails');
    if (!rsiConfigEl || !rsiConfigEl.contains(activeEl)) {
      if (cfg.autonomy) $('#rsiAutonomySelect').value = cfg.autonomy;
      if (cfg.focus) $('#rsiFocusSelect').value = cfg.focus;
      $('#rsiCustomPromptInput').value = cfg.customPrompt || '';
      const sc = cfg.allowedScopes || { roles: true, web: true, server: true };
      $('#rsiScopeRoles').checked = sc.roles !== false;
      $('#rsiScopeWeb').checked = sc.web !== false;
      $('#rsiScopeServer').checked = sc.server !== false;
      $('#rsiMaxCyclesInput').value = cfg.maxCyclesPerRun ?? 5;
      $('#rsiCooldownInput').value = cfg.cooldownSec ?? 20;
      $('#rsiMaxCostInput').value = cfg.maxDailyCostUsd ?? 5;
      $('#rsiAutoReloadChk').checked = cfg.autoReloadWeb !== false;
    }

    // 진화 계보 히스토리 렌더링
    const histBox = $('#rsiHistoryList');
    const hist = r.history || [];
    if (hist.length === 0) {
      histBox.innerHTML = `
        <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:10px;padding:14px;font-size:12px;color:var(--text-sub);line-height:1.6;">
          아직 기록된 자가 진화 세대가 없습니다.<br>
          위의 <strong>[⚡ 1세대 즉시 진화]</strong> 또는 <strong>[▶️ 연속 자가 발전 시작]</strong>을 누르면 직원들이 우리 회사의 코드와 프롬프트를 스스로 진단·개선·검증합니다.<br>
          <span style="color:#67e8f9;">• 문법/무결성 오류 시 SHA-256 스냅샷으로 100% 자동 롤백됩니다.</span>
        </div>
      `;
    } else {
      histBox.innerHTML = hist.map((c) => {
        const stBadge = c.status === 'done'
          ? `<span class="sc-status working">Gen ${c.targetGeneration} 완료</span>`
          : c.status === 'rolled_back'
          ? `<span class="sc-status error">롤백됨</span>`
          : `<span class="sc-status">반려/중단</span>`;
        const filesHtml = (c.changedFiles && c.changedFiles.length)
          ? `<div>${c.changedFiles.map((f) => `<span class="rsi-file-tag">${esc(f)}</span>`).join('')}</div>`
          : '';
        const errHtml = c.error
          ? `<div style="font-size:11px;color:#fca5a5;">사유: ${esc(c.error)}</div>`
          : '';
        const docLinks = `
          <div style="display:flex;gap:8px;align-items:center;justify-content:space-between;margin-top:2px;">
            <div style="display:flex;gap:7px;font-size:11px;">
              <a href="/shared/RSI/${esc(c.id)}/proposal.md" target="_blank" class="rsi-doc-link">기획</a>
              <a href="/shared/RSI/${esc(c.id)}/review.md" target="_blank" class="rsi-doc-link">검토</a>
              <a href="/shared/RSI/${esc(c.id)}/changes.md" target="_blank" class="rsi-doc-link">변경내역</a>
            </div>
            ${c.status === 'done' ? `<button class="proj-act danger" data-rollback="${esc(c.id)}">⏪ 롤백</button>` : ''}
          </div>
        `;
        return `
          <div class="rsi-hist-card ${esc(c.status)}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
              <span class="task-id">${esc(c.id)}</span>
              <div style="display:flex;align-items:center;gap:6px;">
                <span style="font-size:11px;color:var(--text-muted);">${timeAgo(c.completedAt || c.startedAt)}</span>
                ${stBadge}
              </div>
            </div>
            <div style="font-size:12.5px;font-weight:700;color:var(--text-main);">${esc(c.title || c.id)}</div>
            ${filesHtml}
            ${errHtml}
            ${docLinks}
          </div>
        `;
      }).join('');

      histBox.querySelectorAll('[data-rollback]').forEach((btn) => {
        btn.onclick = async () => {
          const cid = btn.getAttribute('data-rollback');
          const key = `rollback_${cid}`;
          if (!S.confirmTimers[key]) {
            S.confirmTimers[key] = setTimeout(() => {
              delete S.confirmTimers[key];
              btn.textContent = '⏪ 롤백';
            }, 4000);
            btn.textContent = '한 번 더 누르면 복원!';
            return;
          }
          clearTimeout(S.confirmTimers[key]);
          delete S.confirmTimers[key];
          try {
            await api('/api/rsi/rollback', 'POST', { cycleId: cid });
            toast(`⏪ ${cid} 이전 스냅샷으로 시스템 파일을 복원했습니다.`);
          } catch (e) {
            toast(e.message);
          }
        };
      });
    }
  }

  // 좌측 패널 탭 전환 및 접기/펼치기
  function switchSideTab(tab) {
    S.activeSideTab = tab;
    localStorage.setItem('mada_side_tab', tab);
    $('#tabDashboardBtn').classList.toggle('active', tab === 'dashboard');
    $('#tabMessengerBtn').classList.toggle('active', tab === 'messenger');
    if ($('#tabRsiBtn')) $('#tabRsiBtn').classList.toggle('active', tab === 'rsi');
    $('#dashboardPane').classList.toggle('hidden', tab !== 'dashboard');
    $('#messengerPane').classList.toggle('hidden', tab !== 'messenger');
    if ($('#rsiPane')) $('#rsiPane').classList.toggle('hidden', tab !== 'rsi');
    if (tab === 'messenger') {
      renderMessengerList(true);
    } else if (tab === 'rsi') {
      renderRsiPane();
    }
  }

  function setSidebarCollapsed(collapsed) {
    S.sideCollapsed = collapsed;
    localStorage.setItem('mada_side_collapsed', collapsed ? '1' : '0');
    $('#leftSidebar').classList.toggle('hidden', collapsed);
    $('#leftRail').classList.toggle('hidden', !collapsed);
    if (office) setTimeout(() => office._resize(), 50);
  }

  function bindUiEvents() {
    // 헤더 프로젝트 전환 드롭다운
    $('#projBtn').onclick = (e) => {
      e.stopPropagation();
      const m = $('#projMenu');
      const willOpen = m.classList.contains('hidden');
      if (willOpen) renderProjectMenu();
      m.classList.toggle('hidden');
    };
    window.addEventListener('click', (e) => {
      if (!e.target.closest('.proj-switch')) {
        $('#projMenu').classList.add('hidden');
      }
    });

    // 헤더 업무 요약 클릭 -> 업무 목록 팝업
    $('#taskChip').onclick = showTasks;
    $('#tasksModalClose').onclick = () => $('#tasksModal').classList.add('hidden');
    $('#projModalClose').onclick = () => $('#projModal').classList.add('hidden');

    // 사무실 숨김/보기 토글
    $('#officeToggle').onclick = () => {
      S.officeHidden = !S.officeHidden;
      $('#officeCanvasWrap').classList.toggle('hidden', S.officeHidden);
      $('#officeToggle').textContent = S.officeHidden ? '사무실 보기' : '사무실 숨김';
    };

    // 설정 모달
    $('#settingsBtn').onclick = () => openSettingsModal('basic');
    $('#settingsModalClose').onclick = () => $('#settingsModal').classList.add('hidden');
    $$('.s-nav-btn').forEach((btn) => {
      btn.onclick = () => openSettingsModal(btn.getAttribute('data-spage'));
    });

    // 좌측 패널 탭 및 접기/펼치기
    $('#tabDashboardBtn').onclick = () => switchSideTab('dashboard');
    $('#tabMessengerBtn').onclick = () => switchSideTab('messenger');
    if ($('#tabRsiBtn')) $('#tabRsiBtn').onclick = () => switchSideTab('rsi');
    if ($('#rsiHeaderBtn')) {
      $('#rsiHeaderBtn').onclick = () => {
        if (S.sideCollapsed) setSidebarCollapsed(false);
        switchSideTab('rsi');
      };
    }
    $('#sidebarCollapseBtn').onclick = () => setSidebarCollapsed(true);
    $('#leftRail').onclick = () => setSidebarCollapsed(false);

    // RSI 제어 이벤트 바인딩
    if ($('#rsiStartLoopBtn')) {
      $('#rsiStartLoopBtn').onclick = async () => {
        try {
          const cfg = collectRsiConfigFromInputs();
          const res = await api('/api/rsi/start', 'POST', cfg);
          S.rsi = res.rsi;
          renderHeader();
          renderRsiPane();
          toast('🧬 연속 자가 발전 루프를 시작했습니다!');
        } catch (e) {
          toast(e.message);
        }
      };
      $('#rsiRunOnceBtn').onclick = async () => {
        try {
          const cfg = collectRsiConfigFromInputs();
          const res = await api('/api/rsi/once', 'POST', cfg);
          S.rsi = res.rsi;
          renderHeader();
          renderRsiPane();
          toast('⚡ 1세대 자가 개발 사이클을 시작했습니다!');
        } catch (e) {
          toast(e.message);
        }
      };
      $('#rsiStopBtn').onclick = async () => {
        try {
          const res = await api('/api/rsi/stop', 'POST', {});
          S.rsi = res.state;
          renderHeader();
          renderApprovalBanner();
          renderRsiPane();
          toast('⏹ RSI 자가 발전을 정지했습니다.');
        } catch (e) {
          toast(e.message);
        }
      };
      $('#rsiSaveConfigBtn').onclick = async () => {
        try {
          const cfg = collectRsiConfigFromInputs();
          const res = await api('/api/rsi/config', 'POST', cfg);
          S.rsi = res.rsi;
          renderRsiPane();
          toast('⚙️ RSI 전략 및 안전 한도 설정이 적용되었습니다.');
        } catch (e) {
          toast(e.message);
        }
      };
      $('#rsiRestartServerBtn').onclick = async () => {
        try {
          await api('/api/rsi/restart', 'POST', {});
          toast('🔄 서버 핫 재시작 중... 새 백엔드 코드로 다시 연결합니다.');
          setTimeout(() => {
            const checkUp = setInterval(async () => {
              try {
                const v = await fetch('/api/version', { cache: 'no-store' });
                if (v.ok) {
                  clearInterval(checkUp);
                  window.location.reload();
                }
              } catch {}
            }, 500);
          }, 600);
        } catch (e) {
          toast(e.message);
        }
      };
    }

    // 사내 메신저 필터
    $('#msgDateSelect').onchange = (e) => {
      S.msgFilter.date = e.target.value;
      renderMessengerList();
    };
    $('#msgScopeSelect').onchange = (e) => {
      S.msgFilter.scope = e.target.value;
      renderMessengerList();
    };
    $$('#msgTagChips .tag-chip').forEach((chip) => {
      chip.onclick = () => {
        const tag = chip.getAttribute('data-tag');
        chip.classList.toggle('on');
        const idx = S.msgFilter.tags.indexOf(tag);
        if (idx >= 0) S.msgFilter.tags.splice(idx, 1);
        else S.msgFilter.tags.push(tag);
        renderMessengerList();
      };
    });

    // 우측 캐릭터 상세 패널
    $('#detailCloseBtn').onclick = () => {
      S.selectedStaffId = null;
      if (office) office.setSelectedStaff(null);
      $('#detailPanel').classList.add('hidden');
      renderDashboard();
    };
    $('#detailWorkBtn').onclick = () => {
      const st = (S.staff || []).find((s) => s.id === S.selectedStaffId);
      if (!st) return;
      const inp = $('#chatInput');
      inp.value = `@${st.roleName} `;
      inp.focus();
    };
    $('#detailTalkBtn').onclick = () => {
      const st = (S.staff || []).find((s) => s.id === S.selectedStaffId);
      if (!st) return;
      const inp = $('#chatInput');
      inp.value = `@${st.name} `;
      inp.focus();
    };
    $('#detailResetMemBtn').onclick = async () => {
      if (!S.selectedStaffId) return;
      await api('/api/reset-memory', 'POST', { roleId: S.selectedStaffId });
      toast('해당 직원의 대화 기억이 초기화되었습니다.');
    };
    $$('.detail-tab').forEach((tab) => {
      tab.onclick = () => {
        const dtab = tab.getAttribute('data-dtab');
        $$('.detail-tab').forEach((t) => t.classList.toggle('active', t === tab));
        $('#detailChatPane').classList.toggle('hidden', dtab !== 'chat');
        $('#detailActPane').classList.toggle('hidden', dtab !== 'act');
      };
    });

    // 확대/축소 버튼
    $('#zoomInBtn').onclick = () => office && office.zoomBy(0.2);
    $('#zoomOutBtn').onclick = () => office && office.zoomBy(-0.2);
    $('#zoomFitBtn').onclick = () => office && office.resetView();

    // 승인 / 반려 (일반 업무 및 RSI 공용)
    $('#approveBtn').onclick = async () => {
      try {
        if ($('#approvalBanner').dataset.kind === 'rsi') {
          await api('/api/rsi/approve', 'POST', { comment: $('#rejectReasonInput').value.trim() });
          $('#rejectReasonInput').value = '';
          toast('🧬 RSI 승인 완료! 스냅샷 백업 후 자가 구현을 시작합니다.');
          return;
        }
        await api('/api/approve', 'POST', { taskId: S.pendingApproval?.taskId });
        toast('승인 완료! 개발 담당이 작업을 이어갑니다.');
      } catch (e) {
        toast(e.message);
      }
    };
    $('#rejectBtn').onclick = async () => {
      try {
        const reason = $('#rejectReasonInput').value.trim();
        if ($('#approvalBanner').dataset.kind === 'rsi') {
          await api('/api/rsi/reject', 'POST', { reason });
          $('#rejectReasonInput').value = '';
          toast('RSI 개선 제안을 반려(건너뛰기)했습니다.');
          return;
        }
        await api('/api/reject', 'POST', { taskId: S.pendingApproval?.taskId, reason });
        $('#rejectReasonInput').value = '';
        toast(reason ? '수정 지시를 전달했습니다.' : '업무를 반려(취소)했습니다.');
      } catch (e) {
        toast(e.message);
      }
    };

    // 채팅 입력 및 파일 첨부
    $('#newTaskToggle').onclick = () => {
      S.newTaskMode = !S.newTaskMode;
      $('#newTaskToggle').classList.toggle('on', S.newTaskMode);
    };
    $('#attachBtn').onclick = () => $('#fileInput').click();
    $('#fileInput').onchange = (e) => {
      handleFileSelect(e.target.files);
      e.target.value = '';
    };
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        handleFileSelect(e.dataTransfer.files);
      }
    });
    $('#chatInput').addEventListener('paste', (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      const files = [];
      for (const it of items) {
        if (it.kind === 'file') {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) handleFileSelect(files);
    });

    $('#chatInput').addEventListener('input', updateMentionPopup);
    $('#chatInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendChat(false);
      }
    });
    $('#sendBtn').onclick = () => sendChat(false);
    $('#urgentBtn').onclick = () => sendChat(true);

    $('#gitBannerClose').onclick = () => $('#gitBanner').classList.add('hidden');
  }

  // SSE 연결 및 초기 상태 로드
  async function connectServer() {
    try {
      const ver = await api('/api/version');
      S.appVersion = ver.app || '0.6.0';
      S.mode = ver.mode || 'mock';
      S.os = ver.os || '';
      S.node = ver.node || '';
      if (Number(ver.version) !== CLIENT_VERSION) {
        $('#versionBanner').classList.remove('hidden');
      }

      const initSnap = await api('/api/state');
      if (window.innerWidth < 1900 && localStorage.getItem('mada_side_collapsed') === null) {
        // 기본 설정 반영
        if (initSnap.config && initSnap.config.messengerCollapsed) {
          setSidebarCollapsed(true);
        }
      }
      applyState(initSnap);
    } catch (e) {
      console.error('초기 상태 로드 오류:', e);
    }

    const es = new EventSource('/api/events');
    es.addEventListener('hello', (e) => {
      try {
        const d = JSON.parse(e.data);
        if (Number(d.version) !== CLIENT_VERSION) {
          $('#versionBanner').classList.remove('hidden');
        } else {
          $('#versionBanner').classList.add('hidden');
        }
      } catch {}
    });
    es.addEventListener('state', (e) => {
      try {
        applyState(JSON.parse(e.data));
      } catch {}
    });
    es.addEventListener('message', (e) => {
      try {
        const m = JSON.parse(e.data);
        if (!S.messages.some((x) => x.id === m.id)) {
          S.messages.push(m);
        }
        renderMessengerList(S.activeSideTab === 'messenger');
        if (S.selectedStaffId) renderDetailPanel(S.selectedStaffId);
      } catch {}
    });
    es.addEventListener('usage', (e) => {
      try {
        S.usage = JSON.parse(e.data);
        renderHeader();
        renderDashboard();
      } catch {}
    });
    es.addEventListener('interact', (e) => {
      try {
        if (office) office.notifyInteraction(JSON.parse(e.data));
      } catch {}
    });
    es.addEventListener('clock', (e) => {
      try {
        const d = JSON.parse(e.data);
        const pop = $('#clockPopup');
        pop.textContent = `🕒 ${d.text}`;
        pop.classList.remove('hidden');
        setTimeout(() => pop.classList.add('hidden'), 3000);
      } catch {}
    });
    es.addEventListener('git-blocked', (e) => {
      try {
        const w = JSON.parse(e.data);
        $('#gitBannerText').textContent = `⚠️ Git 쓰기 차단됨 (${w.roleName} ${w.name}): "${w.command}" — ${w.reason}`;
        $('#gitBanner').classList.remove('hidden');
      } catch {}
    });
    es.addEventListener('rsi', (e) => {
      try {
        S.rsi = JSON.parse(e.data);
        if (office) office.setRsiState(S.rsi);
        renderHeader();
        renderApprovalBanner();
        renderRsiPane();
      } catch {}
    });
    es.addEventListener('rsi-approval', (e) => {
      try {
        const c = JSON.parse(e.data);
        toast(`🧬 [RSI ${c.id}] 자가 개선안 준비 완료! 승인해 주세요.`);
        renderApprovalBanner();
        renderRsiPane();
      } catch {}
    });
    es.addEventListener('rsi-reload', () => {
      toast('🧬 프론트엔드 자가 진화가 반영되어 최신 화면으로 새로고침합니다...');
      setTimeout(() => window.location.reload(), 1200);
    });
  }

  window.addEventListener('DOMContentLoaded', () => {
    initOffice();
    bindUiEvents();
    switchSideTab(S.activeSideTab || 'dashboard');
    setSidebarCollapsed(S.sideCollapsed);
    connectServer();
  });
})();
