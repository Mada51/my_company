'use strict';

/**
 * 도트 사무실 렌더러 및 캐릭터 애니메이션 엔진 (web/office.js)
 * - 32x20 컴팩트 타일 맵 (총관리더실, 회의실, 자료실, 메인 사무실, 탕비실 5구역)
 * - 메인 사무실은 밝은 원목 바닥 + 중앙 2x2 책상 배치(가운데 1칸 통로 확보), 총관리더실/회의실은 회색 카펫
 * - 캐릭터 12종 보정 스프라이트(assets/processed/) 로드 및 2프레임 걷기/타이핑/불꽃/승인 느낌표 표현
 * - 이름표("총괄 지화자" 형식) 겹침 방지 수직 스태킹
 * - 말풍선 3줄 롤링 표시(▼ 표시, 화면 밖 이탈 방지, 직원 색상 테두리 + 짧은 꼬리)
 * - 대기 직원 자유 이동(총관리더실 제외 전 구역 5~14초 체류) 및 오브젝트 클릭 상호작용(1.7배속 이동)
 */

(function () {
  const MAP_W = 32;
  const MAP_H = 20;
  const TILE = 24;

  // 방 영역 정의 (32x20)
  const ROOMS = [
    { id: 'leader', name: '총관리더실', x1: 1, y1: 1, x2: 9, y2: 7, floorA: '#3b4252', floorB: '#434c5e', type: 'carpet' },
    { id: 'meeting', name: '회의실', x1: 10, y1: 1, x2: 22, y2: 7, floorA: '#3e4656', floorB: '#475063', type: 'carpet' },
    { id: 'archive', name: '자료실', x1: 23, y1: 1, x2: 30, y2: 7, floorA: '#334155', floorB: '#3b495e', type: 'tile' },
    { id: 'main', name: '메인 사무실', x1: 1, y1: 8, x2: 20, y2: 18, floorA: '#c8a27a', floorB: '#bc966e', type: 'wood' },
    { id: 'break', name: '탕비실', x1: 21, y1: 8, x2: 30, y2: 18, floorA: '#cfc8bc', floorB: '#c4bdb0', type: 'tile' }
  ];

  // 상호작용 가능 오브젝트 및 가구 배치
  const FURNITURE = [
    // 총관리더실
    { id: 'pm_desk', kind: 'desk', x: 4, y: 3, w: 3, h: 2, label: '총괄 책상', interactive: false },
    { id: 'leader_bookshelf', kind: 'bookshelf', objectId: 'bookshelf', x: 2, y: 1, w: 2, h: 1, label: '책장 (클릭하여 상호작용)', interactive: true, standX: 3, standY: 2 },
    { id: 'leader_sofa', kind: 'sofa', objectId: 'sofa', x: 7, y: 5, w: 2, h: 1, label: '소파', interactive: false, standX: 7, standY: 6 },
    { id: 'leader_plant', kind: 'plant', objectId: 'plant', x: 2, y: 6, w: 1, h: 1, label: '화분', interactive: false, standX: 3, standY: 6 },

    // 회의실
    { id: 'clock', kind: 'clock', objectId: 'clock', x: 16, y: 1, w: 1, h: 1, label: '벽시계 (클릭 시 현재 시각 표시)', interactive: true, standX: 16, standY: 2 },
    { id: 'whiteboard', kind: 'whiteboard', x: 13, y: 1, w: 3, h: 1, label: '화이트보드', interactive: false },
    { id: 'meeting_table', kind: 'meeting_table', x: 14, y: 4, w: 5, h: 2, label: '회의 테이블', interactive: false },
    { id: 'meeting_plant', kind: 'plant', objectId: 'plant', x: 21, y: 2, w: 1, h: 1, label: '화분 (클릭하여 상호작용)', interactive: true, standX: 20, standY: 2 },

    // 자료실
    { id: 'archive_shelf_1', kind: 'bookshelf', objectId: 'bookshelf', x: 24, y: 1, w: 3, h: 1, label: '책장 (클릭하여 독서/책 추천)', interactive: true, standX: 25, standY: 2 },
    { id: 'archive_shelf_2', kind: 'bookshelf', objectId: 'bookshelf', x: 28, y: 1, w: 2, h: 1, label: '책장 (클릭하여 독서/책 추천)', interactive: true, standX: 28, standY: 2 },
    { id: 'server_rack', kind: 'server', x: 29, y: 4, w: 1, h: 2, label: '사내 서버 랙', interactive: false },

    // 메인 사무실 (중앙 2x2 클러스터, 가운데 통로 1칸 확보: x=10..11 및 x=14..15, y=11 및 y=14)
    { id: 'desk_analyst', kind: 'desk', x: 10, y: 10, w: 2, h: 1, label: '기획석', interactive: false },
    { id: 'desk_reviewer', kind: 'desk', x: 14, y: 10, w: 2, h: 1, label: '개발검토석', interactive: false },
    { id: 'desk_developer', kind: 'desk', x: 10, y: 13, w: 2, h: 1, label: '개발석', interactive: false },
    { id: 'desk_tester', kind: 'desk', x: 14, y: 13, w: 2, h: 1, label: '테스트석', interactive: false },
    { id: 'desk_designer', kind: 'desk', x: 6, y: 11, w: 2, h: 1, label: '디자인석', interactive: false },

    { id: 'printer', kind: 'printer', objectId: 'printer', x: 3, y: 8, w: 2, h: 1, label: '복사기 (클릭 시 출력물/상호작용)', interactive: true, standX: 4, standY: 9 },
    { id: 'main_bookshelf', kind: 'bookshelf', objectId: 'bookshelf', x: 6, y: 8, w: 2, h: 1, label: '책장 (클릭 시 독서/책 추천)', interactive: true, standX: 7, standY: 9 },
    { id: 'main_plant_1', kind: 'plant', objectId: 'plant', x: 2, y: 16, w: 1, h: 1, label: '화분 (클릭 시 상호작용)', interactive: true, standX: 3, standY: 16 },
    { id: 'main_plant_2', kind: 'plant', objectId: 'plant', x: 18, y: 16, w: 1, h: 1, label: '화분 (클릭 시 상호작용)', interactive: true, standX: 17, standY: 16 },

    // 탕비실
    { id: 'vending', kind: 'vending', objectId: 'vending', x: 22, y: 8, w: 2, h: 1, label: '자판기 (클릭 시 음료 뽑기)', interactive: true, standX: 23, standY: 9 },
    { id: 'coffee', kind: 'coffee', objectId: 'coffee', x: 25, y: 8, w: 2, h: 1, label: '커피머신 (클릭 시 커피 내리기)', interactive: true, standX: 26, standY: 9 },
    { id: 'water', kind: 'water', objectId: 'water', x: 28, y: 8, w: 1, h: 1, label: '정수기 (클릭 시 물 마시기)', interactive: true, standX: 28, standY: 9 },
    { id: 'break_table', kind: 'break_table', objectId: 'table', x: 24, y: 12, w: 3, h: 2, label: '테이블 (클릭 시 직원 2명 스몰톡)', interactive: true, standX: 25, standY: 13 },
    { id: 'break_sofa', kind: 'sofa', objectId: 'sofa', x: 23, y: 16, w: 3, h: 1, label: '소파 (클릭 시 휴식 한마디)', interactive: true, standX: 24, standY: 15 },
    { id: 'break_plant', kind: 'plant', objectId: 'plant', x: 29, y: 16, w: 1, h: 1, label: '화분 (클릭 시 상호작용)', interactive: true, standX: 28, standY: 16 }
  ];

  // 자유 이동(Idle) 후보 타일 (총관리더실 x:1..9, y:1..7 제외!)
  const WANDER_SPOTS = [
    { room: 'main', x: 4, y: 12 },
    { room: 'main', x: 8, y: 15 },
    { room: 'main', x: 12, y: 12 },
    { room: 'main', x: 17, y: 12 },
    { room: 'main', x: 13, y: 16 },
    { room: 'break', x: 23, y: 10 },
    { room: 'break', x: 26, y: 10 },
    { room: 'break', x: 23, y: 14 },
    { room: 'break', x: 27, y: 14 },
    { room: 'meeting', x: 12, y: 5 },
    { room: 'meeting', x: 19, y: 5 },
    { room: 'archive', x: 25, y: 4 },
    { room: 'archive', x: 27, y: 5 }
  ];

  class OfficeRenderer {
    constructor(canvas, callbacks = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.callbacks = callbacks;

      this.staff = [];
      this.actors = {};
      this.selectedStaffId = null;
      this.sprites = {};
      this.rsi = null;

      this.zoom = 1;
      this.baseScale = 2.0;
      this.panX = 0;
      this.panY = 0;
      this.isDragging = false;
      this.dragStartX = 0;
      this.dragStartY = 0;
      this.dragMoved = false;

      this.bubbleSpeed = 'normal';
      this.idleToBreakSec = 25;

      this._loadSprites();
      this._bindEvents();
      this._resize();
      window.addEventListener('resize', () => this._resize());

      this._lastTick = performance.now();
      const loop = (now) => {
        const dt = Math.min(0.1, (now - this._lastTick) / 1000);
        this._lastTick = now;
        this._update(dt, now);
        this._draw(now);
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }

    _loadSprites() {
      for (let i = 1; i <= 12; i++) {
        const id = `char_${String(i).padStart(2, '0')}`;
        const img = new Image();
        img.src = `/assets/processed/${id}.png`;
        this.sprites[id] = img;
      }
    }

    _resize() {
      const rect = this.canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.canvas.width = Math.max(300, Math.floor(rect.width * dpr));
      this.canvas.height = Math.max(200, Math.floor(rect.height * dpr));
      this.dpr = dpr;

      const worldW = MAP_W * TILE;
      const worldH = MAP_H * TILE;
      const availW = rect.width - 36;
      const availH = rect.height - 28;
      this.baseScale = Math.max(1.1, Math.min(availW / worldW, availH / worldH));
    }

    setConfig(cfg = {}) {
      if (cfg.bubbleSpeed) this.bubbleSpeed = cfg.bubbleSpeed;
      if (cfg.idleToBreakSec !== undefined) this.idleToBreakSec = Number(cfg.idleToBreakSec) || 25;
      if (cfg.defaultZoom && !this._userZoomed) {
        this.zoom = Number(cfg.defaultZoom) || 1;
      }
    }

    setStaff(staffList) {
      this.staff = Array.isArray(staffList) ? staffList.filter((s) => s.active !== false) : [];
      const now = performance.now();
      for (const s of this.staff) {
        if (!this.actors[s.id]) {
          this.actors[s.id] = {
            id: s.id,
            x: Number(s.x ?? s.homeX ?? 11),
            y: Number(s.y ?? s.homeY ?? 11),
            targetX: Number(s.targetX ?? s.homeX ?? 11),
            targetY: Number(s.targetY ?? s.homeY ?? 11),
            dir: 'down',
            speedMult: 1.0,
            nextWanderAt: now + (6000 + Math.random() * 7000),
            idleSince: now
          };
        } else {
          const act = this.actors[s.id];
          if (['working', 'thinking', 'waiting_approval'].includes(s.status)) {
            act.targetX = Number(s.homeX ?? act.targetX);
            act.targetY = Number(s.homeY ?? act.targetY);
            act.speedMult = 1.15;
            act.idleSince = now;
          } else if (s.status === 'meeting') {
            act.targetX = Number(s.targetX ?? 20);
            act.targetY = Number(s.targetY ?? 5);
            act.speedMult = 1.25;
            act.idleSince = now;
          }
        }
      }
    }

    notifyInteraction({ objectId, staffIds = [], speedMultiplier = 1.7 }) {
      const f = FURNITURE.find((item) => item.objectId === objectId || item.id === objectId);
      if (!f) return;
      staffIds.forEach((sid, idx) => {
        const act = this.actors[sid];
        if (!act) return;
        act.speedMult = speedMultiplier || 1.7;
        if (objectId === 'table') {
          act.targetX = f.standX + (idx === 0 ? -1 : 1);
          act.targetY = f.standY;
        } else {
          act.targetX = f.standX ?? f.x;
          act.targetY = f.standY ?? (f.y + 1);
        }
        act.nextWanderAt = performance.now() + 9000;
      });
    }

    setSelectedStaff(roleId) {
      this.selectedStaffId = roleId;
    }

    setRsiState(rsi) {
      this.rsi = rsi || null;
    }

    zoomBy(delta) {
      this._userZoomed = true;
      this.zoom = Math.max(0.7, Math.min(3.0, Number((this.zoom + delta).toFixed(2))));
    }

    resetView() {
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
    }

    _screenToWorld(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const scale = this.baseScale * this.zoom;
      const worldW = MAP_W * TILE * scale;
      const worldH = MAP_H * TILE * scale;
      const ox = (rect.width - worldW) / 2 + this.panX;
      const oy = (rect.height - worldH) / 2 + this.panY;
      return {
        wx: (sx - ox) / scale,
        wy: (sy - oy) / scale,
        tx: Math.floor((sx - ox) / scale / TILE),
        ty: Math.floor((sy - oy) / scale / TILE),
        sx,
        sy
      };
    }

    _bindEvents() {
      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.15 : -0.15;
        this.zoomBy(delta);
      }, { passive: false });

      this.canvas.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        this.isDragging = true;
        this.dragMoved = false;
        this.dragStartX = e.clientX - this.panX;
        this.dragStartY = e.clientY - this.panY;
      });

      window.addEventListener('mousemove', (e) => {
        if (this.isDragging) {
          const nx = e.clientX - this.dragStartX;
          const ny = e.clientY - this.dragStartY;
          if (Math.hypot(nx - this.panX, ny - this.panY) > 4) {
            this.dragMoved = true;
          }
          this.panX = nx;
          this.panY = ny;
          return;
        }
        this._handleHover(e);
      });

      window.addEventListener('mouseup', (e) => {
        if (!this.isDragging) return;
        this.isDragging = false;
        if (!this.dragMoved) {
          this._handleClick(e);
        }
      });
    }

    _handleHover(e) {
      const rect = this.canvas.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        if (this.callbacks.onHoverObject) this.callbacks.onHoverObject(null);
        return;
      }
      const pos = this._screenToWorld(e.clientX, e.clientY);

      // 캐릭터 호버 확인
      const hitStaff = this._findStaffAt(pos.wx, pos.wy);
      if (hitStaff) {
        this.canvas.style.cursor = 'pointer';
        if (this.callbacks.onHoverObject) {
          this.callbacks.onHoverObject({
            label: `${hitStaff.roleName} ${hitStaff.name} (클릭하여 상세 보기)`,
            x: pos.sx,
            y: pos.sy
          });
        }
        return;
      }

      // 상호작용 오브젝트 호버 확인
      const hitObj = FURNITURE.find(
        (f) => f.interactive && pos.tx >= f.x && pos.tx < f.x + f.w && pos.ty >= f.y && pos.ty < f.y + f.h
      );
      if (hitObj) {
        this.canvas.style.cursor = 'pointer';
        if (this.callbacks.onHoverObject) {
          this.callbacks.onHoverObject({
            label: hitObj.label,
            x: pos.sx,
            y: pos.sy
          });
        }
      } else {
        this.canvas.style.cursor = 'grab';
        if (this.callbacks.onHoverObject) this.callbacks.onHoverObject(null);
      }
    }

    _handleClick(e) {
      const pos = this._screenToWorld(e.clientX, e.clientY);
      const hitStaff = this._findStaffAt(pos.wx, pos.wy);
      if (hitStaff) {
        this.selectedStaffId = hitStaff.id;
        if (this.callbacks.onSelectStaff) this.callbacks.onSelectStaff(hitStaff.id);
        return;
      }

      const hitObj = FURNITURE.find(
        (f) => f.interactive && pos.tx >= f.x && pos.tx < f.x + f.w && pos.ty >= f.y && pos.ty < f.y + f.h
      );
      if (hitObj && this.callbacks.onInteractObject) {
        this.callbacks.onInteractObject({
          objectId: hitObj.objectId || hitObj.id,
          x: hitObj.standX ?? hitObj.x,
          y: hitObj.standY ?? (hitObj.y + 1)
        });
      }
    }

    _findStaffAt(wx, wy) {
      for (const s of [...this.staff].reverse()) {
        const act = this.actors[s.id];
        if (!act) continue;
        const cx = (act.x + 0.5) * TILE;
        const cy = (act.y + 0.5) * TILE;
        if (Math.abs(wx - cx) <= TILE * 0.75 && wy >= cy - TILE * 1.1 && wy <= cy + TILE * 0.65) {
          return s;
        }
      }
      return null;
    }

    _update(dt, now) {
      for (const s of this.staff) {
        const act = this.actors[s.id];
        if (!act) continue;

        // 할 일이 없는 대기 직원은 총관리더실(leader)을 제외한 사무실 어디든 5~14초 간격으로 자유 이동
        if (s.status === 'idle' && !s.vacation) {
          const idleElapsedSec = (now - (act.idleSince || 0)) / 1000;
          if (idleElapsedSec >= Math.min(4, this.idleToBreakSec) && now >= act.nextWanderAt) {
            const spot = WANDER_SPOTS[Math.floor(Math.random() * WANDER_SPOTS.length)];
            if (spot) {
              act.targetX = spot.x + (Math.random() < 0.5 ? 0 : 1);
              act.targetY = spot.y;
              act.speedMult = 1.0;
            }
            act.nextWanderAt = now + (5000 + Math.random() * 9000);
          }
        } else {
          act.idleSince = now;
        }

        const dx = act.targetX - act.x;
        const dy = act.targetY - act.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.04) {
          const speed = 3.2 * (act.speedMult || 1.0);
          const step = Math.min(dist, speed * dt);
          act.x += (dx / dist) * step;
          act.y += (dy / dist) * step;
          act.dir = dy < -0.1 ? 'up' : 'down';
          act.moving = true;
        } else {
          act.x = act.targetX;
          act.y = act.targetY;
          act.moving = false;
          act.speedMult = 1.0;
          // 책상 자리에서는 위/아래 방향 정렬
          act.dir = s.homeY >= 14 ? 'up' : 'down';
        }
      }
    }

    _draw(now) {
      const ctx = this.ctx;
      const W = this.canvas.width;
      const H = this.canvas.height;
      ctx.save();
      ctx.clearRect(0, 0, W, H);

      const scale = this.baseScale * this.zoom * (this.dpr || 1);
      const worldW = MAP_W * TILE * scale;
      const worldH = MAP_H * TILE * scale;
      const ox = (W - worldW) / 2 + this.panX * (this.dpr || 1);
      const oy = (H - worldH) / 2 + this.panY * (this.dpr || 1);

      ctx.translate(ox, oy);
      ctx.scale(scale, scale);

      // 1. 외벽 및 방 바닥 렌더링
      this._drawRooms(ctx);

      // 2. 가구 및 오브젝트 렌더링
      this._drawFurniture(ctx, now);

      // 3. 캐릭터 렌더링 (Y좌표 정렬)
      const sortedStaff = [...this.staff].sort((a, b) => {
        const ay = this.actors[a.id]?.y ?? 0;
        const by = this.actors[b.id]?.y ?? 0;
        return ay - by;
      });
      for (const s of sortedStaff) {
        this._drawCharacter(ctx, s, now);
      }

      // 4. 캐릭터 머리 위 이름표 (겹침 방지 스태킹)
      this._drawNameTags(ctx, sortedStaff, now);

      // 5. 말풍선 렌더링 (3줄 롤링, 화면 이탈 방지, 직원 색상 테두리 + 짧은 꼬리)
      this._drawSpeechBubbles(ctx, sortedStaff, now);

      ctx.restore();

      // 6. RSI 자가 발전 모드 활성 시 상단 우측 HUD 오버레이
      this._drawRsiHud(ctx, now);
    }

    _drawRsiHud(ctx, now) {
      const r = this.rsi;
      if (!r || (!r.running && !r.loopEnabled && r.stage !== 'waiting_approval')) return;

      const dpr = this.dpr || 1;
      ctx.save();
      ctx.scale(dpr, dpr);

      const genLabel = `Gen ${r.generation || 0} → ${(r.generation || 0) + 1}`;
      const stg = r.stageLabel || '자가 개발 중';
      const title = r.currentCycle?.title ? ` · ${r.currentCycle.title.slice(0, 26)}` : '';
      const text = `🧬 RSI 자가 개발 [${genLabel}] ${stg}${title}`;

      ctx.font = 'bold 12px Pretendard, Malgun Gothic, sans-serif';
      const tw = ctx.measureText(text).width;
      const bw = tw + 24;
      const bh = 28;
      const W = this.canvas.width / dpr;
      const bx = Math.max(12, W - bw - 14);
      const by = 12;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      this._roundRect(ctx, bx, by, bw, bh, 8);
      ctx.fill();

      const glow = 0.55 + 0.45 * Math.sin(now / 260);
      ctx.strokeStyle = r.stage === 'waiting_approval'
        ? `rgba(245, 158, 11, ${glow})`
        : `rgba(34, 211, 238, ${glow})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.fillStyle = r.stage === 'waiting_approval' ? '#fde68a' : '#67e8f9';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + 12, by + bh / 2 + 0.5);
      ctx.restore();
    }

    _drawRooms(ctx) {
      // 전체 바닥 배경
      ctx.fillStyle = '#1e2530';
      ctx.fillRect(0, 0, MAP_W * TILE, MAP_H * TILE);

      for (const r of ROOMS) {
        for (let ty = r.y1; ty <= r.y2; ty++) {
          for (let tx = r.x1; tx <= r.x2; tx++) {
            const isAlt = (tx + ty) % 2 === 0;
            ctx.fillStyle = isAlt ? r.floorA : r.floorB;
            ctx.fillRect(tx * TILE, ty * TILE, TILE, TILE);
            if (r.type === 'wood') {
              ctx.fillStyle = 'rgba(90, 58, 30, 0.14)';
              ctx.fillRect(tx * TILE, ty * TILE + TILE - 2, TILE, 1);
            }
          }
        }

        // 방 경계 벽선 (문 통로는 비워둠)
        ctx.strokeStyle = '#262223';
        ctx.lineWidth = 2;
        ctx.strokeRect(r.x1 * TILE, r.y1 * TILE, (r.x2 - r.x1 + 1) * TILE, (r.y2 - r.y1 + 1) * TILE);

        // 문 통로 표시 (바닥 연결)
        ctx.fillStyle = r.floorA;
        if (r.id === 'leader') ctx.fillRect(5 * TILE, 7 * TILE - 2, 2 * TILE, 5);
        if (r.id === 'meeting') ctx.fillRect(15 * TILE, 7 * TILE - 2, 3 * TILE, 5);
        if (r.id === 'archive') ctx.fillRect(25 * TILE, 7 * TILE - 2, 2 * TILE, 5);
        if (r.id === 'break') ctx.fillRect(21 * TILE - 2, 11 * TILE, 5, 3 * TILE);

        // 방 이름 라벨 (키운 글씨)
        ctx.font = 'bold 10px Pretendard, Malgun Gothic, sans-serif';
        ctx.fillStyle = r.type === 'wood' || r.id === 'break' ? 'rgba(30, 41, 59, 0.78)' : 'rgba(226, 232, 240, 0.78)';
        ctx.fillText(r.name, (r.x1 + 0.4) * TILE, (r.y1 + 0.75) * TILE);
      }
    }

    _drawFurniture(ctx, now) {
      for (const f of FURNITURE) {
        const px = f.x * TILE;
        const py = f.y * TILE;
        const pw = f.w * TILE;
        const ph = f.h * TILE;

        ctx.save();
        // 가구 공통 외곽선 (#262223)
        if (f.kind === 'desk') {
          ctx.fillStyle = '#8b5e3c';
          ctx.strokeStyle = '#262223';
          ctx.lineWidth = 1.5;
          ctx.fillRect(px + 2, py + 4, pw - 4, ph - 6);
          ctx.strokeRect(px + 2, py + 4, pw - 4, ph - 6);
          // 모니터 & 키보드
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(px + pw / 2 - 7, py + 6, 14, 8);
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(px + pw / 2 - 5, py + 8, 10, 4);
        } else if (f.kind === 'meeting_table' || f.kind === 'break_table') {
          ctx.fillStyle = f.kind === 'meeting_table' ? '#6d4c3d' : '#a47551';
          ctx.strokeStyle = '#262223';
          ctx.lineWidth = 1.5;
          ctx.fillRect(px + 3, py + 3, pw - 6, ph - 6);
          ctx.strokeRect(px + 3, py + 3, pw - 6, ph - 6);
        } else if (f.kind === 'bookshelf') {
          ctx.fillStyle = '#5c4033';
          ctx.strokeStyle = '#262223';
          ctx.fillRect(px + 2, py + 2, pw - 4, ph - 3);
          ctx.strokeRect(px + 2, py + 2, pw - 4, ph - 3);
          const bookColors = ['#ef4444', '#3b82f6', '#22c55e', '#eab308', '#a855f7'];
          for (let bx = px + 5; bx < px + pw - 6; bx += 5) {
            ctx.fillStyle = bookColors[(bx / 5) % bookColors.length | 0];
            ctx.fillRect(bx, py + 5, 3, 7);
            ctx.fillRect(bx, py + 14, 3, 6);
          }
        } else if (f.kind === 'printer') {
          ctx.fillStyle = '#e2e8f0';
          ctx.strokeStyle = '#262223';
          ctx.fillRect(px + 4, py + 4, pw - 8, ph - 6);
          ctx.strokeRect(px + 4, py + 4, pw - 8, ph - 6);
          ctx.fillStyle = '#334155';
          ctx.fillRect(px + 8, py + 7, pw - 16, 5);
          ctx.fillStyle = '#22c55e';
          ctx.fillRect(px + pw - 12, py + 8, 3, 3);
        } else if (f.kind === 'vending') {
          ctx.fillStyle = '#dc2626';
          ctx.strokeStyle = '#262223';
          ctx.fillRect(px + 4, py + 2, pw - 8, ph - 3);
          ctx.strokeRect(px + 4, py + 2, pw - 8, ph - 3);
          ctx.fillStyle = '#bae6fd';
          ctx.fillRect(px + 8, py + 5, pw - 18, 10);
        } else if (f.kind === 'coffee') {
          ctx.fillStyle = '#334155';
          ctx.strokeStyle = '#262223';
          ctx.fillRect(px + 6, py + 4, pw - 12, ph - 6);
          ctx.strokeRect(px + 6, py + 4, pw - 12, ph - 6);
          ctx.fillStyle = '#f59e0b';
          ctx.fillRect(px + 10, py + 9, 5, 5);
        } else if (f.kind === 'water') {
          ctx.fillStyle = '#f8fafc';
          ctx.strokeStyle = '#262223';
          ctx.fillRect(px + 6, py + 6, pw - 12, ph - 8);
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(px + 7, py + 2, pw - 14, 6);
        } else if (f.kind === 'plant') {
          ctx.fillStyle = '#b45309';
          ctx.fillRect(px + 7, py + 13, 10, 8);
          ctx.fillStyle = '#22c55e';
          ctx.beginPath();
          ctx.arc(px + 12, py + 10, 7, 0, Math.PI * 2);
          ctx.fill();
        } else if (f.kind === 'sofa') {
          ctx.fillStyle = '#475569';
          ctx.strokeStyle = '#262223';
          ctx.fillRect(px + 2, py + 5, pw - 4, ph - 7);
          ctx.strokeRect(px + 2, py + 5, pw - 4, ph - 7);
        } else if (f.kind === 'clock') {
          ctx.fillStyle = '#f8fafc';
          ctx.strokeStyle = '#262223';
          ctx.beginPath();
          ctx.arc(px + 12, py + 11, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.strokeStyle = '#111827';
          ctx.beginPath();
          ctx.moveTo(px + 12, py + 11);
          ctx.lineTo(px + 12, py + 7);
          ctx.moveTo(px + 12, py + 11);
          ctx.lineTo(px + 15, py + 11);
          ctx.stroke();
        } else if (f.kind === 'whiteboard') {
          ctx.fillStyle = '#f1f5f9';
          ctx.strokeStyle = '#334155';
          ctx.fillRect(px + 3, py + 4, pw - 6, 10);
          ctx.strokeRect(px + 3, py + 4, pw - 6, 10);
        } else if (f.kind === 'server') {
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(px + 3, py + 2, pw - 6, ph - 4);
          const rsiActive = this.rsi && (this.rsi.running || this.rsi.loopEnabled);
          ctx.fillStyle = rsiActive
            ? ((Math.floor(now / 160) % 2 === 0) ? '#22d3ee' : '#10b981')
            : ((Math.floor(now / 400) % 2 === 0) ? '#22c55e' : '#4ade80');
          ctx.fillRect(px + 6, py + 6, 4, 2);
          ctx.fillRect(px + 6, py + 12, 4, 2);
        }
        ctx.restore();
      }
    }

    _drawCharacter(ctx, s, now) {
      const act = this.actors[s.id];
      if (!act) return;
      const cx = (act.x + 0.5) * TILE;
      const cy = (act.y + 0.5) * TILE;
      const isSelected = this.selectedStaffId === s.id;
      const isWorking = ['working', 'thinking'].includes(s.status);

      ctx.save();

      // 1. 선택된 직원 발밑 초록색 링 (#22C55E) 또는 RSI 자가 진화 오라 링
      const isRsiWorking = isWorking && String(s.statusText || '').includes('🧬');
      if (isRsiWorking) {
        const pulseR = 11 + Math.sin(now / 180) * 1.8;
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 8, pulseR, 5.5, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (isSelected) {
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 8, 10, 5, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.26)';
        ctx.beginPath();
        ctx.ellipse(cx, cy + 8, 8, 3.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. 짧은 시간에 작업 다수 수행 시 불꽃 이펙트
      if (s.flame) {
        const pulse = Math.sin(now / 90) * 2;
        ctx.fillStyle = 'rgba(249, 115, 22, 0.78)';
        ctx.beginPath();
        ctx.arc(cx, cy - 2, 12 + pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(250, 204, 21, 0.85)';
        ctx.beginPath();
        ctx.arc(cx, cy, 8 - pulse * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. 스프라이트 프레임 선택 (앞/뒤 + 2프레임 걷기 또는 타이핑 바운스)
      const img = this.sprites[s.sprite || 'char_01'];
      const stepFrame = act.moving ? (Math.floor(now / 180) % 2) : (isWorking ? (Math.floor(now / 150) % 2) : 0);
      const frameIdx = (act.dir === 'up' ? 2 : 0) + stepFrame;
      const bobY = isWorking ? (Math.floor(now / 140) % 2) * -1 : 0;

      if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, frameIdx * 32, 0, 32, 48, cx - 12, cy - 24 + bobY, 24, 34);
      } else {
        ctx.fillStyle = s.color || '#22c55e';
        ctx.fillRect(cx - 7, cy - 14 + bobY, 14, 20);
      }

      // 4. 승인 대기 시 총괄 머리 위 느낌표 (!)
      if (s.status === 'waiting_approval') {
        const bounce = Math.sin(now / 140) * 2;
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(cx + 11, cy - 24 + bounce, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#111827';
        ctx.font = 'bold 9px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('!', cx + 11, cy - 21 + bounce);
      }

      // 5. 선택된 직원 머리 위 움직이는 초록 화살표
      if (isSelected) {
        const bounce = Math.sin(now / 160) * 2.5;
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.moveTo(cx, cy - 27 + bounce);
        ctx.lineTo(cx - 5, cy - 33 + bounce);
        ctx.lineTo(cx + 5, cy - 33 + bounce);
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();
    }

    // 이름표 ("총괄 지화자", "기획 나갑돌" 형식 + 가까우면 위로 쌓고 선으로 연결)
    _drawNameTags(ctx, sortedStaff) {
      ctx.save();
      ctx.font = 'bold 9.5px Pretendard, Malgun Gothic, sans-serif';
      const placed = [];

      for (const s of sortedStaff) {
        const act = this.actors[s.id];
        if (!act) continue;
        const cx = (act.x + 0.5) * TILE;
        const headY = (act.y + 0.5) * TILE - 25;
        const label = `${s.roleName} ${s.name}`;
        const tw = Math.ceil(ctx.measureText(label).width) + 10;
        const th = 14;

        let bx = cx - tw / 2;
        let by = headY - th - 4;

        // 인접 캐릭터 이름표와 겹치면 위로 스태킹
        let stacked = false;
        for (let iter = 0; iter < 6; iter++) {
          const hit = placed.find(
            (p) => Math.abs(bx + tw / 2 - (p.x + p.w / 2)) < (tw + p.w) / 2 + 2 && Math.abs(by - p.y) < th + 2
          );
          if (!hit) break;
          by = hit.y - th - 3;
          stacked = true;
        }

        // 화면 상단 경계를 넘지 않게 보정
        by = Math.max(2, by);
        placed.push({ x: bx, y: by, w: tw, h: th });

        if (stacked) {
          ctx.strokeStyle = s.color || '#64748b';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx, by + th);
          ctx.lineTo(cx, headY);
          ctx.stroke();
        }

        ctx.fillStyle = s.color || '#4F94D4';
        this._roundRect(ctx, bx, by, tw, th, 4);
        ctx.fill();

        if (this.selectedStaffId === s.id) {
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 2;
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + tw / 2, by + th / 2 + 0.5);
      }
      ctx.restore();
    }

    // 말풍선 렌더링 (최대 3줄 롤링, 아래 남은 글 ▼ 표시, 화면 밖 이탈 시 캐릭터 발 아래로 배치, 색상 테두리 + 짧은 꼬리)
    _drawSpeechBubbles(ctx, sortedStaff, now) {
      ctx.save();
      ctx.font = 'bold 9.5px Pretendard, Malgun Gothic, sans-serif';
      const placedBubbles = [];

      // 롤링 속도 설정 (빠른 롤링: 처음 멈춤 0.8초, 한 줄 간격 0.75초, 끝에서 1.2초)
      const speedCfg = this.bubbleSpeed === 'fast'
        ? { init: 550, step: 500, end: 850 }
        : this.bubbleSpeed === 'slow'
        ? { init: 1200, step: 1100, end: 1600 }
        : { init: 800, step: 750, end: 1200 };

      for (const s of sortedStaff) {
        const b = s.bubble;
        if (!b || !b.text || b.expiresAt <= Date.now()) continue;
        const act = this.actors[s.id];
        if (!act) continue;

        const cx = (act.x + 0.5) * TILE;
        const cy = (act.y + 0.5) * TILE;
        const lines = this._wrapBubbleText(ctx, b.text, 148);
        const maxVisible = 3;

        let startLine = 0;
        let hasMoreBelow = false;
        if (lines.length > maxVisible) {
          const maxOffset = lines.length - maxVisible;
          const cycleMs = speedCfg.init + maxOffset * speedCfg.step + speedCfg.end;
          const elapsed = (Date.now() - (b.createdAt || Date.now())) % cycleMs;
          if (elapsed < speedCfg.init) {
            startLine = 0;
          } else {
            startLine = Math.min(maxOffset, Math.floor((elapsed - speedCfg.init) / speedCfg.step) + 1);
          }
          hasMoreBelow = startLine < maxOffset;
        }

        const visibleLines = lines.slice(startLine, startLine + maxVisible);
        const maxLineW = Math.max(...visibleLines.map((l) => ctx.measureText(l).width), 48);
        const bw = Math.min(172, Math.ceil(maxLineW) + 18);
        const lineH = 12.5;
        const bh = visibleLines.length * lineH + 10;

        let bx = Math.max(4, Math.min(MAP_W * TILE - bw - 4, cx - bw / 2));
        let by = cy - 42 - bh;
        let flippedBelow = false;

        // 화면 위쪽(복사기 등 북쪽 벽 근처)을 넘어가면 캐릭터 발 아래쪽으로 내려서 띄움
        if (by < 6) {
          by = cy + 14;
          flippedBelow = true;
        }

        // 인접 말풍선과 겹치면 위로 쌓음 (긴 꼬리 연결선은 생략하고 테두리 색으로 누구 말인지 구분)
        for (let iter = 0; iter < 5; iter++) {
          const overlap = placedBubbles.find(
            (p) => Math.abs(bx + bw / 2 - (p.x + p.w / 2)) < (bw + p.w) / 2 + 4 && Math.abs(by - p.y) < bh + 4
          );
          if (!overlap) break;
          if (flippedBelow) {
            by = overlap.y + overlap.h + 4;
          } else {
            by = Math.max(4, overlap.y - bh - 4);
          }
        }

        placedBubbles.push({ x: bx, y: by, w: bw, h: bh });

        // 말풍선 본체
        ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
        this._roundRect(ctx, bx, by, bw, bh, 6);
        ctx.fill();

        ctx.strokeStyle = s.color || '#22c55e';
        ctx.lineWidth = 2;
        ctx.stroke();

        // 짧은 꼬리만 표시
        const tailX = Math.max(bx + 8, Math.min(bx + bw - 8, cx));
        ctx.fillStyle = s.color || '#22c55e';
        ctx.beginPath();
        if (flippedBelow) {
          ctx.moveTo(tailX - 4, by);
          ctx.lineTo(tailX + 4, by);
          ctx.lineTo(tailX, by - 4);
        } else {
          ctx.moveTo(tailX - 4, by + bh);
          ctx.lineTo(tailX + 4, by + bh);
          ctx.lineTo(tailX, by + bh + 4);
        }
        ctx.closePath();
        ctx.fill();

        // 텍스트 출력
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        visibleLines.forEach((line, idx) => {
          ctx.fillText(line, bx + 8, by + 5 + idx * lineH);
        });

        // 아래에 남은 줄이 있으면 오른쪽 아래에 작은 ▼ 표시
        if (hasMoreBelow) {
          ctx.fillStyle = s.color || '#22c55e';
          ctx.font = 'bold 8px sans-serif';
          ctx.fillText('▼', bx + bw - 10, by + bh - 10);
          ctx.font = 'bold 9.5px Pretendard, Malgun Gothic, sans-serif';
        }
      }
      ctx.restore();
    }

    _wrapBubbleText(ctx, text, maxWidth) {
      const clean = String(text || '').replace(/\r/g, '');
      const rawLines = clean.split('\n');
      const result = [];
      for (const raw of rawLines) {
        let cur = '';
        for (const ch of raw) {
          if (ctx.measureText(cur + ch).width > maxWidth && cur.length > 0) {
            result.push(cur);
            cur = ch;
          } else {
            cur += ch;
          }
        }
        if (cur) result.push(cur);
      }
      return result.length ? result : ['...'];
    }

    _roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }
  }

  window.OfficeRenderer = OfficeRenderer;
})();
