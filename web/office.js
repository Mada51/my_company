'use strict';
// 사무실 화면 엔진: 32x20 타일 맵, 경로 탐색, 직원 상태별 위치·동작, 말풍선·이름표, 확대·이동, 오브젝트 상호작용.
// 월드(512x320px)는 오프스크린 캔버스에 도트로 그리고 확대해 붙인다. 글자(이름표·말풍선)는 화면 좌표로 선명하게 그린다.

(function () {
  const S = window.Sprites;
  const T = S.T;
  const COLS = 32;
  const ROWS = 20;
  const W = COLS * T;
  const H = ROWS * T;

  // L 총괄리더실 · O 메인 사무실 · M 회의실 · P 탕비실 · A 자료실 · # 벽
  const MAP = [
    '################################',
    '#LLLLLLL#OOOOOOOOOOOOOO#MMMMMMM#',
    '#LLLLLLL#OOOOOOOOOOOOOO#MMMMMMM#',
    '#LLLLLLL#OOOOOOOOOOOOOO#MMMMMMM#',
    '#LLLLLLLLOOOOOOOOOOOOOOMMMMMMMM#',
    '#LLLLLLL#OOOOOOOOOOOOOO#MMMMMMM#',
    '#LLLLLLL#OOOOOOOOOOOOOO#MMMMMMM#',
    '#LLLLLLL#OOOOOOOOOOOOOO#MMMMMMM#',
    '#########OOOOOOOOOOOOOO#########',
    '#OOOOOOOOOOOOOOOOOOOOOOOOOOOOOO#',
    '#OOOOOOOOOOOOOOOOOOOOOOOOOOOOOO#',
    '#####P######OOOOOOOO######A#####',
    '#PPPPPPPPPP#OOOOOOOO#AAAAAAAAAA#',
    '#PPPPPPPPPP#OOOOOOOO#AAAAAAAAAA#',
    '#PPPPPPPPPP#OOOOOOOO#AAAAAAAAAA#',
    '#PPPPPPPPPP#OOOOOOOO#AAAAAAAAAA#',
    '#PPPPPPPPPP#OOOOOOOO#AAAAAAAAAA#',
    '#PPPPPPPPPP#OOOOOOOO#AAAAAAAAAA#',
    '#PPPPPPPPPP#OOOOOOOO#AAAAAAAAAA#',
    '################################',
  ];
  const zoneAt = (x, y) => (MAP[y] && MAP[y][x]) || '#';
  const ZONE_NAMES = { L: '총괄리더실', O: '메인 사무실', M: '회의실', P: '탕비실', A: '자료실' };

  // 가구: x,y = 바닥 점유 왼쪽 위 타일, w,h = 점유 크기, block = 지나갈 수 없음, kind = 클릭 상호작용
  // spots = 상호작용할 때 서 있는 타일, top = 그림이 점유 영역 위로 올라가는 높이(px, 클릭 판정용)
  const FURNITURE = [
    // 총괄리더실
    { draw: 'rug', x: 2, y: 4, w: 5, h: 3, flat: true },
    { draw: 'desk', x: 3, y: 3, w: 3, h: 1, block: true, owner: 'pm' },
    { draw: 'bookshelf', x: 1, y: 1, w: 2, h: 1, block: true, kind: 'bookshelf', top: 14 },
    { draw: 'plant', x: 7, y: 1, w: 1, h: 1, block: true, kind: 'plant', top: 9 },
    { draw: 'plant', x: 1, y: 7, w: 1, h: 1, block: true, kind: 'plant', top: 9 },
    // 메인 사무실: 책상 4개를 가운데 2x2로, 줄 사이 통로 1칸
    { draw: 'desk', x: 13, y: 3, w: 2, h: 1, block: true, owner: 'analyst' },
    { draw: 'desk', x: 15, y: 3, w: 2, h: 1, block: true, owner: 'reviewer' },
    { draw: 'desk', x: 13, y: 6, w: 2, h: 1, block: true, owner: 'developer' },
    { draw: 'desk', x: 15, y: 6, w: 2, h: 1, block: true, owner: 'tester' },
    { draw: 'desk', x: 19, y: 3, w: 2, h: 1, block: true, owner: 'designer' },
    { draw: 'plant', x: 9, y: 1, w: 1, h: 1, block: true, kind: 'plant', top: 9 },
    { draw: 'plant', x: 22, y: 1, w: 1, h: 1, block: true, kind: 'plant', top: 9 },
    { draw: 'copier', x: 22, y: 6, w: 1, h: 1, block: true, kind: 'copier', top: 8 },
    { draw: 'clock', x: 19, y: 0, w: 1, h: 1, wall: true, kind: 'clock' },
    { draw: 'cabinet', x: 9, y: 6, w: 1, h: 1, block: true, top: 6 },
    // 라운지 (메인 사무실 아래쪽)
    { draw: 'rug', x: 13, y: 14, w: 6, h: 3, flat: true },
    { draw: 'sofa', x: 14, y: 17, w: 3, h: 1, block: true, kind: 'sofa', top: 6 },
    { draw: 'plant', x: 12, y: 12, w: 1, h: 1, block: true, kind: 'plant', top: 9 },
    { draw: 'plant', x: 19, y: 12, w: 1, h: 1, block: true, kind: 'plant', top: 9 },
    // 회의실
    { draw: 'whiteboard', x: 25, y: 0, w: 3, h: 1, wall: true },
    { draw: 'meetingTable', x: 25, y: 3, w: 5, h: 2, block: true },
    { draw: 'plant', x: 30, y: 7, w: 1, h: 1, block: true, kind: 'plant', top: 9 },
    // 탕비실
    { draw: 'counter', x: 1, y: 12, w: 1, h: 1, block: true },
    { draw: 'coffee', x: 2, y: 12, w: 1, h: 1, block: true, kind: 'coffee', top: 8 },
    { draw: 'counter', x: 3, y: 12, w: 2, h: 1, block: true },
    { draw: 'water', x: 6, y: 12, w: 1, h: 1, block: true, kind: 'water', top: 12 },
    { draw: 'vending', x: 8, y: 12, w: 2, h: 1, block: true, kind: 'vending', top: 16 },
    { draw: 'pantryTable', x: 5, y: 15, w: 2, h: 1, block: true, kind: 'table' },
    { draw: 'stool', x: 4, y: 15, w: 1, h: 1 },
    { draw: 'stool', x: 7, y: 15, w: 1, h: 1 },
    { draw: 'sofa', x: 1, y: 18, w: 3, h: 1, block: true, kind: 'sofa', top: 6 },
    { draw: 'plant', x: 10, y: 18, w: 1, h: 1, block: true, kind: 'plant', top: 9 },
    // 자료실
    { draw: 'bookshelf', x: 21, y: 12, w: 3, h: 1, block: true, kind: 'bookshelf', top: 14 },
    { draw: 'bookshelf', x: 25, y: 12, w: 3, h: 1, block: true, kind: 'bookshelf', top: 14 },
    { draw: 'bookshelf', x: 29, y: 12, w: 2, h: 1, block: true, kind: 'bookshelf', top: 14 },
    { draw: 'cabinet', x: 30, y: 16, w: 1, h: 1, block: true, top: 6 },
    { draw: 'cabinet', x: 30, y: 17, w: 1, h: 1, block: true, top: 6 },
    { draw: 'plant', x: 21, y: 18, w: 1, h: 1, block: true, kind: 'plant', top: 9 },
  ];

  // 자리: 책상 위쪽 타일에 앉아 아래(화면 쪽)를 본다. ox = 픽셀 보정(2칸 책상 가운데)
  const SEATS = {
    pm: { x: 4, y: 2, ox: 0 },
    analyst: { x: 13, y: 2, ox: 8 },
    reviewer: { x: 15, y: 2, ox: 8 },
    developer: { x: 13, y: 5, ox: 8 },
    tester: { x: 15, y: 5, ox: 8 },
    designer: { x: 19, y: 2, ox: 8 },
  };
  const MEETING_ORDER = ['pm', 'analyst', 'reviewer', 'developer', 'tester', 'designer'];
  const MEETING_SEATS = [
    { x: 27, y: 2, ox: 0 }, { x: 25, y: 2, ox: 0 }, { x: 29, y: 2, ox: 0 },
    { x: 25, y: 5, ox: 0, back: true }, { x: 27, y: 5, ox: 0, back: true }, { x: 29, y: 5, ox: 0, back: true },
  ];
  const TABLE_SEATS = [{ x: 4, y: 15, ox: 0 }, { x: 7, y: 15, ox: 0 }];

  const BUBBLE = { work: { ms: 5000, max: 240 }, chat: { ms: 9000, max: 400 }, think: { ms: 0, max: 80 } };
  const SPEED = { slow: 1.5, normal: 1, fast: 0.7 };
  const WALK = 3.4; // 타일/초
  const FAST = WALK * 1.7; // 오브젝트로 걸어갈 때

  // ---------------------------------------------------------------- 격자·경로
  const blocked = Array.from({ length: ROWS }, (_, y) => Array.from({ length: COLS }, (_, x) => zoneAt(x, y) === '#'));
  for (const f of FURNITURE) {
    if (!f.block) continue;
    for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) blocked[y][x] = true;
  }
  for (const f of FURNITURE) {
    if (!f.kind || f.wall) continue;
    if (f.kind === 'table') f.spots = TABLE_SEATS.map((s) => [s.x, s.y]);
    else {
      // 아래쪽 → 옆 → 위쪽 순으로 비어 있는 칸
      const cand = [];
      for (let x = f.x; x < f.x + f.w; x++) cand.push([x, f.y + f.h]);
      cand.push([f.x - 1, f.y], [f.x + f.w, f.y]);
      for (let x = f.x; x < f.x + f.w; x++) cand.push([x, f.y - 1]);
      f.spots = [cand.find(([x, y]) => blocked[y] && blocked[y][x] === false) || [f.x, f.y + 1]];
    }
  }
  const clockObj = FURNITURE.find((f) => f.kind === 'clock');
  clockObj.spots = [[clockObj.x, 1]];

  function bfs(from, to) {
    const key = (x, y) => y * COLS + x;
    const prev = new Map();
    const q = [from];
    prev.set(key(from[0], from[1]), null);
    const goal = key(to[0], to[1]);
    while (q.length) {
      const [x, y] = q.shift();
      if (key(x, y) === goal) break;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        const k = key(nx, ny);
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || prev.has(k)) continue;
        if (blocked[ny][nx] && k !== goal) continue;
        prev.set(k, [x, y]);
        q.push([nx, ny]);
      }
    }
    if (!prev.has(goal)) return null;
    const path = [];
    for (let p = to; p; p = prev.get(key(p[0], p[1]))) path.unshift(p);
    return path.slice(1);
  }

  const walkable = [];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    if (!blocked[y][x] && zoneAt(x, y) !== 'L') walkable.push([x, y]);
  }
  const seatTiles = new Set([...Object.values(SEATS), ...MEETING_SEATS, ...TABLE_SEATS].map((s) => `${s.x},${s.y}`));

  // ---------------------------------------------------------------- 글자 줄바꿈
  function wrap(ctx, text, maxW) {
    const out = [];
    for (const para of String(text).split('\n')) {
      let cur = '';
      for (const ch of para) {
        if (ctx.measureText(cur + ch).width > maxW && cur) {
          out.push(cur);
          cur = ch === ' ' ? '' : ch;
        } else cur += ch;
      }
      if (cur || !para) out.push(cur);
    }
    return out.filter((l, i, a) => l || (i > 0 && i < a.length - 1));
  }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

  // ---------------------------------------------------------------- 엔진
  class Office {
    constructor(canvas, hooks = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.hooks = hooks; // onSelect(id), onHover(info|null, x, y), onClock(), fun(kind, data) -> Promise, recentFiles() -> Promise
      this.world = document.createElement('canvas');
      this.world.width = W;
      this.world.height = H;
      this.wctx = this.world.getContext('2d');
      this.base = this._paintBase();
      this.chars = new Map();
      this.ui = { idleDelaySec: 25, bubbleSpeed: 'normal', defaultZoom: 1 };
      this.funLLM = true;
      this.zoom = 1;
      this.cam = { x: W / 2, y: H / 2 };
      this.selected = null;
      this.meeting = false;
      this.approval = false;
      this.objBusy = new Map();
      this.aiCache = {}; // 늦게 도착한 AI 대사 (key → [lines])
      this.aiStats = []; // 검증용: 이번에 AI 대사를 썼는지
      this.last = performance.now();
      this._bindInput();
      this.resize();
      requestAnimationFrame((t) => this._frame(t));
    }

    _paintBase() {
      const cv = document.createElement('canvas');
      cv.width = W;
      cv.height = H;
      const ctx = cv.getContext('2d');
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
        const z = zoneAt(x, y);
        if (z === '#') S.wall(ctx, x, y, zoneAt(x, y + 1) !== '#');
        else S.floor(ctx, z, x, y);
      }
      for (const f of FURNITURE) if (f.flat) S.furniture[f.draw](ctx, f.x * T, f.y * T, f);
      // 방 이름 (바닥에 은은하게)
      ctx.font = 'bold 7px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(40,44,52,0.35)';
      ctx.textAlign = 'center';
      const labels = { L: [4.5, 7.6], M: [27.5, 7.6], P: [6, 18.6], A: [25.5, 18.6], O: [16, 10.6] };
      for (const [z, [lx, ly]] of Object.entries(labels)) ctx.fillText(ZONE_NAMES[z], lx * T, ly * T);
      return cv;
    }

    // ------------------------------------------------------------ 외부에서 넣는 상태
    setUi(ui = {}, funLLM = true) {
      this.ui = { ...this.ui, ...ui };
      this.funLLM = funLLM;
    }

    // 재직 중인 직원만 사무실에 있다. 휴가·공석 자리는 책상에 팻말만 (SPEC §3.3)
    setStaff(list) {
      this.seatSigns = {};
      for (const s of list) {
        // 휴가 가는 중(하던 일 마치는 중)에는 아직 사무실에 있다
        if (s.employment === 'vacant' || (s.employment === 'vacation' && s.vacationState !== 'leaving')) {
          this.seatSigns[s.id] = s.employment;
          const gone = this.chars.get(s.id);
          if (gone) {
            if (gone.interact) this._abortInteract(gone);
            for (const c of this.chars.values()) if (c.mode === 'deliver' && c.deliver.to === gone) c.mode = 'idle';
            this.chars.delete(s.id);
            if (this.selected === s.id) this.selected = null;
          }
          continue;
        }
        let c = this.chars.get(s.id);
        if (!c) {
          const seat = SEATS[s.id];
          c = {
            id: s.id, px: seat.x * T + 8 + seat.ox, py: seat.y * T + 14, tile: [seat.x, seat.y],
            path: [], speed: WALK, dir: 'down', mode: 'idle', target: null, targetKey: '', sitting: false,
            bubbles: [], think: null, acts: [], sparkUntil: 0, idleSince: performance.now(), status: 'idle',
            wanderUntil: 0, interact: null,
          };
          this.chars.set(s.id, c);
        }
        c.info = s;
        if (c.status !== s.status) this.setStatus(s.id, s.status);
      }
    }

    setStatus(id, status) {
      const c = this.chars.get(id);
      if (!c) return;
      const wasBusy = c.status !== 'idle' && c.status !== 'error';
      c.status = status;
      if (status === 'idle' || status === 'error') {
        if (wasBusy) c.idleSince = performance.now();
        c.think = null;
      }
      if (status === 'working' || status === 'thinking') {
        if (c.interact) this._abortInteract(c);
        if (c.mode === 'wander') c.mode = 'idle';
      }
    }

    activity(id, a) {
      const c = this.chars.get(id);
      if (!c) return;
      const now = performance.now();
      if (a.kind === 'thinking' && a.text) c.think = { text: a.text.replace(/\s+/g, ' ').slice(0, BUBBLE.think.max), at: now };
      if (a.kind === 'read' || a.kind === 'edit' || a.kind === 'command') {
        c.acts = c.acts.filter((t) => now - t < 10000);
        c.acts.push(now);
        if (c.acts.length >= 4) c.sparkUntil = now + 3000; // 짧은 시간에 작업 다수 → 불꽃
      }
      if (a.kind === 'blocked') c.blockedUntil = now + 4000;
    }

    setTasks(tasks) {
      this.meeting = tasks.some((t) => t.status === 'running' && t.current && t.current.kind === 'plan');
      this.approval = tasks.some((t) => t.status === 'waiting_approval');
    }

    // 쪽지: 직원이 보낸 것은 말풍선. 직원끼리면 받는 사람 자리로 걸어가서 말한다.
    message(m) {
      const from = this.chars.get(m.from);
      if (!from) return;
      const kind = m.kind === '잡담' ? 'chat' : 'work';
      const text = m.text.length > BUBBLE[kind].max ? m.text.slice(0, BUBBLE[kind].max - 1) + '…' : m.text;
      const to = this.chars.get(m.to);
      const free = from.status === 'idle' && !from.interact && from.mode !== 'deliver';
      if (to && to !== from && free) {
        from.mode = 'deliver';
        from.deliver = { to, text, kind, said: false };
        return;
      }
      this.say(from, text, kind);
    }

    say(c, text, kind = 'work', ms) {
      const base = BUBBLE[kind].ms;
      c.bubbles.push({ text, kind, ms: ms || base, start: 0 });
      if (c.bubbles.length > 4) c.bubbles.shift();
    }

    select(id) {
      this.selected = id;
    }

    // ------------------------------------------------------------ 확대·이동
    resize() {
      const r = this.canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.cw = Math.max(1, r.width);
      this.ch = Math.max(1, r.height);
      this.canvas.width = Math.round(this.cw * dpr);
      this.canvas.height = Math.round(this.ch * dpr);
      this.dpr = dpr;
      this.fit = Math.min(this.cw / W, this.ch / H);
      this._clampCam();
    }
    get scale() {
      return this.fit * this.zoom;
    }
    setZoom(z, sx = this.cw / 2, sy = this.ch / 2) {
      const before = this.toWorld(sx, sy);
      this.zoom = Math.max(1, Math.min(3, z));
      const after = this.toWorld(sx, sy);
      this.cam.x += before.x - after.x;
      this.cam.y += before.y - after.y;
      this._clampCam();
    }
    zoomIn() { this.setZoom(this.zoom * 1.25); }
    zoomOut() { this.setZoom(this.zoom / 1.25); }
    fitView() {
      this.zoom = this.ui.defaultZoom || 1;
      this.cam = { x: W / 2, y: H / 2 };
      this._clampCam();
    }
    _clampCam() {
      const hw = this.cw / this.scale / 2;
      const hh = this.ch / this.scale / 2;
      this.cam.x = hw * 2 >= W ? W / 2 : Math.max(hw, Math.min(W - hw, this.cam.x));
      this.cam.y = hh * 2 >= H ? H / 2 : Math.max(hh, Math.min(H - hh, this.cam.y));
    }
    toScreen(wx, wy) {
      return { x: (wx - this.cam.x) * this.scale + this.cw / 2, y: (wy - this.cam.y) * this.scale + this.ch / 2 };
    }
    toWorld(sx, sy) {
      return { x: (sx - this.cw / 2) / this.scale + this.cam.x, y: (sy - this.ch / 2) / this.scale + this.cam.y };
    }

    _bindInput() {
      const cv = this.canvas;
      let down = null;
      cv.addEventListener('pointerdown', (e) => {
        down = { x: e.offsetX, y: e.offsetY, cx: this.cam.x, cy: this.cam.y, moved: false };
        cv.setPointerCapture(e.pointerId);
      });
      cv.addEventListener('pointermove', (e) => {
        if (down) {
          const dx = e.offsetX - down.x;
          const dy = e.offsetY - down.y;
          if (Math.abs(dx) + Math.abs(dy) > 4) down.moved = true;
          if (down.moved) {
            this.cam.x = down.cx - dx / this.scale;
            this.cam.y = down.cy - dy / this.scale;
            this._clampCam();
            cv.style.cursor = 'grabbing';
          }
          return;
        }
        const hit = this._hit(e.offsetX, e.offsetY);
        cv.style.cursor = hit ? 'pointer' : 'default';
        if (this.hooks.onHover) {
          this.hooks.onHover(hit && hit.obj ? Lines.DESCRIPTIONS[hit.obj.kind] : hit && hit.char ? `${hit.char.info.title} ${hit.char.info.name}` : null, e.offsetX, e.offsetY);
        }
      });
      cv.addEventListener('pointerup', (e) => {
        const d = down;
        down = null;
        cv.style.cursor = 'default';
        if (!d || d.moved) return;
        const hit = this._hit(e.offsetX, e.offsetY);
        if (hit && hit.char) {
          this.selected = hit.char.id;
          if (this.hooks.onSelect) this.hooks.onSelect(hit.char.id);
        } else if (hit && hit.obj) this.interact(hit.obj);
      });
      cv.addEventListener('pointerleave', () => this.hooks.onHover && this.hooks.onHover(null));
      cv.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.setZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.offsetX, e.offsetY);
      }, { passive: false });
    }

    _hit(sx, sy) {
      const w = { x: (sx - this.cw / 2) / this.scale + this.cam.x, y: (sy - this.ch / 2) / this.scale + this.cam.y };
      // 직원 먼저 (앞에 있는 사람 우선)
      const chars = [...this.chars.values()].sort((a, b) => b.py - a.py);
      for (const c of chars) if (w.x >= c.px - 7 && w.x <= c.px + 7 && w.y >= c.py - 23 && w.y <= c.py + 1) return { char: c };
      for (const f of FURNITURE) {
        if (!f.kind) continue;
        const top = f.wall ? f.y * T : f.y * T - (f.top || 0);
        if (w.x >= f.x * T && w.x < (f.x + f.w) * T && w.y >= top && w.y < (f.y + f.h) * T) return { obj: f };
      }
      return null;
    }

    // ------------------------------------------------------------ 오브젝트 상호작용
    _free(c) {
      return c.status === 'idle' && !c.interact && c.mode !== 'deliver' && !(this.meeting);
    }

    interact(obj) {
      if (obj.kind === 'clock') return this.hooks.onClock && this.hooks.onClock();
      if (this.objBusy.get(obj)) return; // 한 번에 한 명(테이블은 두 명)
      const need = obj.kind === 'table' ? 2 : 1;
      const spots = obj.spots.slice(0, need);
      const free = [...this.chars.values()].filter((c) => this._free(c))
        .map((c) => ({ c, d: Math.abs(c.tile[0] - spots[0][0]) + Math.abs(c.tile[1] - spots[0][1]) }))
        .sort((a, b) => a.d - b.d).slice(0, need).map((x) => x.c);
      if (free.length < need) return; // 놀고 있는 직원이 없으면 조용히 넘어감
      const job = { obj, chars: free, arrived: 0, ai: null, cached: null, done: false };
      this.objBusy.set(obj, job);
      // AI 대사는 클릭하자마자 요청해 두고, 도착 후 최대 1.5초만 기다린다.
      // 늦게 온 대사는 버리지 않고 모아 두었다가 다음 클릭 때 바로 쓴다.
      if (this.funLLM && this.hooks.fun) {
        const ask = (kind, data, key) => {
          const bag = (this.aiCache[key] ||= []);
          job.key = key;
          job.cached = bag.shift() || null;
          job.ai = this.hooks.fun(kind, data);
          job.ai.then((lines) => {
            if (lines && lines.length && (job.cached || job.aiUsed !== true)) bag.push(lines);
          }).catch(() => {});
        };
        if (obj.kind === 'bookshelf' && Math.random() < 0.6) ask('book', { role: free[0].id }, `book:${free[0].id}`);
        if (obj.kind === 'table') ask('smalltalk', { roles: free.map((c) => c.id) }, `talk:${free.map((c) => c.id).sort().join(',')}`);
      }
      if (obj.kind === 'copier' && Math.random() < 0.5 && this.hooks.recentFiles) job.file = this.hooks.recentFiles();
      free.forEach((c, i) => {
        c.interact = job;
        c.mode = 'interact';
        c.speed = FAST;
        this._goto(c, { x: spots[i][0], y: spots[i][1], ox: 0 }, `obj:${obj.draw}:${obj.x}:${i}`);
        c.onArrive = () => this._arrived(job, c);
      });
    }

    async _arrived(job, c) {
      job.arrived++;
      if (job.obj.kind === 'table') {
        c.sitting = true;
        if (job.arrived < 2) return;
        const ai = job.cached || await this._takeAi(job);
        const lines = ai && ai.length >= 4 ? ai.map((l) => ({ c: this.chars.get(l.role) || job.chars[0], text: l.text }))
          : Lines.smalltalk().map((text, i) => ({ c: job.chars[i % 2], text }));
        for (const l of lines) {
          if (job.done) return;
          this.say(l.c, l.text, 'chat', 2600);
          await new Promise((r) => setTimeout(r, 2600));
        }
        return this._release(job);
      }
      let text = null;
      if (job.file) {
        const files = await this._race(job.file);
        if (files && files.length) text = `방금 뽑은 거: ${files[0]}`;
      }
      if (!text && job.ai) {
        const ai = job.cached || await this._takeAi(job);
        if (ai && ai[0]) text = ai[0].text;
      }
      if (job.done) return;
      this.say(c, text || Lines.line(job.obj.kind), 'chat', 3500);
      setTimeout(() => this._release(job), 3500);
    }

    // 1.5초 안에 온 AI 대사면 이번에 쓰고(모아 두지 않음), 늦으면 준비된 대사로 대신한다
    async _takeAi(job) {
      const ai = await this._race(job.ai);
      job.aiUsed = !!ai;
      // 도착 전에 이미 주머니에 들어갔으면 이번에 쓰므로 뺀다
      const bag = ai && this.aiCache[job.key];
      if (bag && bag.indexOf(ai) !== -1) bag.splice(bag.indexOf(ai), 1);
      this.aiStats.push({ kind: job.obj.kind, ai: !!ai, at: Date.now() });
      return ai;
    }

    _race(p) {
      if (!p) return Promise.resolve(null);
      return Promise.race([p.catch(() => null), new Promise((r) => setTimeout(() => r(null), 1500))]);
    }

    _release(job) {
      if (job.done) return;
      job.done = true;
      this.objBusy.delete(job.obj);
      for (const c of job.chars) {
        if (c.interact !== job) continue;
        c.interact = null;
        c.onArrive = null;
        c.mode = 'wander';
        c.speed = WALK;
        c.sitting = false;
        c.wanderUntil = performance.now() + 2000;
      }
    }

    _abortInteract(c) {
      const job = c.interact;
      if (job) this._release(job);
    }

    // ------------------------------------------------------------ 이동
    _goto(c, t, key) {
      if (c.targetKey === key) return;
      c.targetKey = key;
      c.target = t;
      c.sitting = false;
      const from = c.tile;
      c.path = bfs(from, [t.x, t.y]) || [];
      c.arrived = false;
    }

    _desired(c, now) {
      if (c.mode === 'interact') return null; // _goto로 이미 정함
      if (c.mode === 'deliver') {
        const to = c.deliver.to;
        const n = [[0, 1], [1, 0], [-1, 0], [0, -1]].map(([dx, dy]) => [to.tile[0] + dx, to.tile[1] + dy])
          .find(([x, y]) => blocked[y] && blocked[y][x] === false) || to.tile;
        return { t: { x: n[0], y: n[1], ox: 0 }, key: `deliver:${to.id}:${n}` };
      }
      if (this.meeting) {
        const seat = MEETING_SEATS[MEETING_ORDER.indexOf(c.id)];
        if (c.id === 'pm' || c.status === 'idle') return { t: seat, key: `meet:${c.id}`, sit: true };
      }
      const busy = c.status === 'working' || c.status === 'thinking';
      if (busy || now - c.idleSince < this.ui.idleDelaySec * 1000) return { t: SEATS[c.id], key: `seat:${c.id}`, sit: true };
      if (c.status === 'chatting') return null;
      // 자유 시간: 총괄리더실을 뺀 곳을 돌아다니고 한 곳에 5~14초 머문다
      if (c.mode !== 'wander') {
        c.mode = 'wander';
        c.wanderUntil = 0;
      }
      if (now > c.wanderUntil && (c.arrived || !c.path.length)) {
        let pick;
        for (let i = 0; i < 20; i++) {
          pick = walkable[Math.floor(Math.random() * walkable.length)];
          if (!seatTiles.has(`${pick[0]},${pick[1]}`)) break;
        }
        c.wanderUntil = now + 5000 + Math.random() * 9000;
        return { t: { x: pick[0], y: pick[1], ox: 0 }, key: `wander:${now}` };
      }
      return null;
    }

    _update(dt, now) {
      for (const c of this.chars.values()) {
        if (c.mode === 'idle' && c.status === 'idle' && now - c.idleSince >= this.ui.idleDelaySec * 1000) c.mode = 'wander';
        if (c.status !== 'idle' && c.mode === 'wander') c.mode = 'idle';
        const want = this._desired(c, now);
        if (want) {
          this._goto(c, want.t, want.key);
          c.wantSit = !!want.sit;
        }
        // 경로 따라 이동
        if (c.path.length) {
          const [nx, ny] = c.path[0];
          const last = c.path.length === 1;
          const tx = nx * T + 8 + (last && c.target ? c.target.ox || 0 : 0);
          const ty = ny * T + 14;
          const dx = tx - c.px;
          const dy = ty - c.py;
          const dist = Math.hypot(dx, dy);
          const step = c.speed * T * dt;
          c.dir = dy < -0.5 ? 'up' : 'down';
          if (dist <= step) {
            c.px = tx;
            c.py = ty;
            c.tile = [nx, ny];
            c.path.shift();
          } else {
            c.px += (dx / dist) * step;
            c.py += (dy / dist) * step;
          }
          c.walking = true;
        } else {
          c.walking = false;
          if (!c.arrived) {
            c.arrived = true;
            c.dir = c.target && c.target.back ? 'up' : 'down';
            if (c.wantSit && c.mode !== 'wander') c.sitting = true;
            if (c.mode === 'deliver' && !c.deliver.said) {
              c.deliver.said = true;
              this.say(c, c.deliver.text, c.deliver.kind);
              setTimeout(() => {
                if (c.mode === 'deliver') c.mode = c.status === 'idle' ? 'idle' : 'idle';
                c.deliver = null;
                c.targetKey = '';
              }, 4000);
            }
            if (c.onArrive) {
              const f = c.onArrive;
              c.onArrive = null;
              f();
            }
          }
        }
        // 말풍선 시간
        const b = c.bubbles[0];
        if (b) {
          if (!b.start) b.start = now;
          if (now - b.start > (b.total || b.ms)) c.bubbles.shift();
        }
      }
    }

    // ------------------------------------------------------------ 그리기
    _frame(t) {
      const dt = Math.min(0.1, (t - this.last) / 1000);
      this.last = t;
      this._update(dt, t);
      this._draw(t);
      requestAnimationFrame((n) => this._frame(n));
    }

    _draw(now) {
      const w = this.wctx;
      w.imageSmoothingEnabled = false;
      w.drawImage(this.base, 0, 0);
      const items = [];
      for (const f of FURNITURE) {
        if (f.flat) continue;
        const on = f.owner && this.chars.get(f.owner) && this.chars.get(f.owner).status === 'working';
        items.push({ y: f.wall ? -1 : (f.y + f.h) * T, draw: () => S.furniture[f.draw](w, f.x * T, f.y * T, { ...f, on }) });
      }
      for (const s of Object.values(SEATS)) items.push({ y: s.y * T + 1, draw: () => S.furniture.chair(w, s.x * T + s.ox, s.y * T) });
      for (const s of MEETING_SEATS) items.push({ y: s.y * T + 1, draw: () => S.furniture.chair(w, s.x * T, s.y * T) });
      for (const c of this.chars.values()) {
        items.push({ y: c.py, draw: () => this._drawChar(w, c, now) });
      }
      items.sort((a, b) => a.y - b.y);
      for (const it of items) it.draw();

      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.fillStyle = '#14161b';
      ctx.fillRect(0, 0, this.cw, this.ch);
      ctx.imageSmoothingEnabled = false;
      const o = this.toScreen(0, 0);
      ctx.drawImage(this.world, o.x, o.y, W * this.scale, H * this.scale);
      this._drawOverlay(ctx, now);
    }

    _drawChar(w, c, now) {
      const idx = (c.info && c.info.character) || 0;
      let pose = 'stand';
      if (c.walking) pose = Math.floor(now / 160) % 2 ? 'walk0' : 'walk1';
      else if (c.sitting) pose = c.status === 'working' && !this.meeting ? (Math.floor(now / 200) % 2 ? 'type0' : 'type1') : 'sit';
      const img = S.character(idx, c.walking ? c.dir : c.sitting && c.target && c.target.back ? 'up' : c.dir, pose);
      const sitDrop = c.sitting && !c.walking ? 3 : 0;
      if (this.selected === c.id) {
        w.strokeStyle = '#22C55E';
        w.lineWidth = 1;
        w.beginPath();
        w.ellipse(Math.round(c.px), Math.round(c.py) + 1, 7, 3, 0, 0, Math.PI * 2);
        w.stroke();
      }
      w.drawImage(img, Math.round(c.px - 8), Math.round(c.py - 23 + sitDrop));
      // 불꽃: 짧은 시간에 작업 다수
      if (now < c.sparkUntil) {
        for (let i = 0; i < 4; i++) {
          const a = now / 120 + i * 1.6;
          w.fillStyle = i % 2 ? '#ffd166' : '#ff8c42';
          w.fillRect(Math.round(c.px + Math.cos(a) * 9), Math.round(c.py - 14 + Math.sin(a * 1.3) * 7), 2, 2);
        }
      }
    }

    _drawOverlay(ctx, now) {
      const sp = SPEED[this.ui.bubbleSpeed] || 1;
      // 휴가·공석 자리 팻말
      ctx.textBaseline = 'middle';
      ctx.font = `bold ${Math.round(Math.max(10, Math.min(13, 3.8 * this.scale)))}px system-ui, sans-serif`;
      for (const [id, kind] of Object.entries(this.seatSigns || {})) {
        const desk = FURNITURE.find((f) => f.owner === id);
        if (!desk) continue;
        const p = this.toScreen((desk.x + desk.w / 2) * T, desk.y * T - 2);
        const label = kind === 'vacation' ? '휴가' : '공석';
        const w = ctx.measureText(label).width + 12;
        rr(ctx, p.x - w / 2, p.y - 10, w, 18, 6);
        ctx.fillStyle = kind === 'vacation' ? '#F59E0B' : 'rgba(40,44,52,0.85)';
        ctx.fill();
        ctx.fillStyle = kind === 'vacation' ? '#241703' : '#c4c8d2';
        ctx.textAlign = 'center';
        ctx.fillText(label, p.x, p.y);
      }
      const chars = [...this.chars.values()];
      ctx.textBaseline = 'middle';
      // 이름표: "역할 이름". 붙어 있으면 위로 쌓고 머리와 선으로 잇는다
      const tagFont = `bold ${Math.round(Math.max(11, Math.min(14, 4.2 * this.scale)))}px system-ui, sans-serif`;
      ctx.font = tagFont;
      const tags = [];
      for (const c of chars.sort((a, b) => a.py - b.py)) {
        const head = this.toScreen(c.px, c.py - 24 + (c.sitting ? 3 : 0));
        const label = `${c.info.title} ${c.info.name}`;
        const tw = ctx.measureText(label).width + 12;
        const th = 18;
        const r = { x: head.x - tw / 2, y: head.y - th - 4, w: tw, h: th, c, head, label };
        let moved = false;
        for (let guard = 0; guard < 6 && tags.some((o) => overlap(o, r)); guard++) {
          r.y -= th + 3;
          moved = true;
        }
        r.moved = moved;
        tags.push(r);
      }
      for (const r of tags) {
        const sel = this.selected === r.c.id;
        if (r.moved) {
          ctx.strokeStyle = r.c.info.color;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(r.head.x, r.y + r.h);
          ctx.lineTo(r.head.x, r.head.y - 2);
          ctx.stroke();
        }
        rr(ctx, r.x, r.y, r.w, r.h, 9);
        ctx.fillStyle = r.c.info.color;
        ctx.fill();
        if (sel) {
          ctx.lineWidth = 3;
          ctx.strokeStyle = '#22C55E';
          ctx.stroke();
        }
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(r.label, r.x + r.w / 2, r.y + r.h / 2 + 0.5);
        // 상태 표시: 승인 대기 느낌표(총괄), 오류·차단
        const mark = (r.c.id === 'pm' && this.approval) ? ['!', '#F59E0B'] : (r.c.status === 'error' || now < (r.c.blockedUntil || 0)) ? ['!', '#EF4444'] : null;
        if (mark) {
          const bob = Math.sin(now / 200) * 2;
          ctx.fillStyle = mark[1];
          ctx.beginPath();
          ctx.arc(r.x + r.w + 9, r.y + r.h / 2 + bob, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.fillText(mark[0], r.x + r.w + 9, r.y + r.h / 2 + bob + 0.5);
        }
        if (sel) {
          const by = r.y - 8 + Math.sin(now / 180) * 3;
          ctx.fillStyle = '#22C55E';
          ctx.beginPath();
          ctx.moveTo(r.head.x - 7, by - 8);
          ctx.lineTo(r.head.x + 7, by - 8);
          ctx.lineTo(r.head.x, by);
          ctx.closePath();
          ctx.fill();
        }
      }

      // 말풍선: 이름표 위. 3줄까지 보이고 넘치면 한 줄씩 올라간다
      const bFont = Math.round(Math.max(12, Math.min(15, 4.6 * this.scale)));
      ctx.font = `${bFont}px system-ui, sans-serif`;
      const lh = bFont + 5;
      const placed = [];
      for (const r of tags) {
        const c = r.c;
        let b = c.bubbles[0];
        let think = false;
        if (!b && c.think && c.status === 'thinking') {
          b = { text: c.think.text, kind: 'think', start: c.think.at };
          think = true;
        }
        if (!b) continue;
        const maxW = Math.min(260, this.cw * 0.4);
        if (!b.lines || b.lw !== maxW) {
          b.lines = wrap(ctx, b.text, maxW - 20);
          b.lw = maxW;
          const n = b.lines.length;
          b.cycle = n > 3 ? (0.8 + 0.75 * (n - 3) + 1.2) * 1000 * sp : 0;
          if (!think) b.total = Math.max(b.ms * sp, b.cycle ? b.cycle * Math.ceil((b.ms * sp) / b.cycle) : 0);
        }
        const n = b.lines.length;
        let off = 0;
        if (n > 3) {
          const t = (now - (b.start || now)) % b.cycle;
          const p0 = 800 * sp;
          const st = 750 * sp;
          off = t < p0 ? 0 : Math.min(n - 3, Math.floor((t - p0) / st) + 1);
        }
        const shown = b.lines.slice(off, off + 3);
        const bw = Math.min(maxW, Math.max(...shown.map((l) => ctx.measureText(l).width)) + 20);
        const bh = shown.length * lh + 12;
        const rect = { x: r.head.x - bw / 2, y: r.y - bh - 10, w: bw, h: bh };
        rect.x = Math.max(4, Math.min(this.cw - bw - 4, rect.x));
        // 겹치면 위로 올리고, 위로 넘치면 발 아래로 내린 뒤 겹치지 않을 때까지 아래로 민다
        const startY = rect.y;
        while (placed.some((o) => overlap(o, rect)) && rect.y >= 4) rect.y -= 6;
        let below = false;
        if (rect.y < 4) {
          const feet = this.toScreen(c.px, c.py + 2);
          rect.y = feet.y + 8;
          while (placed.some((o) => overlap(o, rect)) && rect.y < this.ch) rect.y += 6;
          rect.y = Math.min(this.ch - bh - 4, rect.y);
          below = true;
        }
        if (rect.y + bh > this.ch) rect.y = startY; // 둘 곳이 없으면 원래 자리
        placed.push(rect);
        ctx.globalAlpha = think ? 0.85 : 1;
        rr(ctx, rect.x, rect.y, rect.w, rect.h, 8);
        ctx.fillStyle = think ? '#2a2f3a' : '#f7f8fa';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = c.info.color;
        ctx.stroke();
        // 짧은 꼬리
        const tx = Math.max(rect.x + 10, Math.min(rect.x + rect.w - 10, r.head.x));
        ctx.beginPath();
        if (below) {
          ctx.moveTo(tx - 5, rect.y);
          ctx.lineTo(tx, rect.y - 7);
          ctx.lineTo(tx + 5, rect.y);
        } else {
          ctx.moveTo(tx - 5, rect.y + rect.h);
          ctx.lineTo(tx, rect.y + rect.h + 7);
          ctx.lineTo(tx + 5, rect.y + rect.h);
        }
        ctx.fillStyle = c.info.color;
        ctx.fill();
        ctx.fillStyle = think ? '#d7dbe3' : '#1f232b';
        ctx.textAlign = 'left';
        shown.forEach((l, i) => ctx.fillText(l, rect.x + 10, rect.y + 6 + lh * i + lh / 2));
        if (off + 3 < n) {
          ctx.fillStyle = c.info.color;
          ctx.textAlign = 'right';
          ctx.fillText('▼', rect.x + rect.w - 5, rect.y + rect.h - 8);
        }
        ctx.globalAlpha = 1;
      }
    }

    // 검증용: 현재 상태 요약
    debug() {
      return [...this.chars.values()].map((c) => ({
        id: c.id, status: c.status, mode: c.mode, tile: c.tile, sitting: c.sitting, walking: c.walking,
        zone: ZONE_NAMES[zoneAt(c.tile[0], c.tile[1])], bubble: c.bubbles[0] ? c.bubbles[0].text : null,
      }));
    }
  }

  Office.FURNITURE = FURNITURE;
  Office.ZONE_NAMES = ZONE_NAMES;
  Office.zoneAt = zoneAt;
  window.Office = Office;
})();
