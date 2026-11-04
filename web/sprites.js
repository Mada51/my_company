'use strict';
// 코드로 그리는 도트 그래픽. 그리기는 이 파일에만 모아 두고, 나중에 assets/ 이미지로 바꿔 끼울 수 있게
// 캐릭터·바닥·가구를 함수 단위로 나눈다. 단위: 월드 픽셀 (타일 16px).

(function () {
  const T = 16;

  // 공통 팔레트: 차분한 채도의 현대식 사무실
  const C = {
    outline: '#262a33',
    wallTop: '#2f3440', wallFace: '#d9d4c9', wallFaceShade: '#c6c0b3', wallTrim: '#a59f92',
    wood1: '#d8b98f', wood2: '#cdab7f', wood3: '#b8956a',
    carpet1: '#8a8f99', carpet2: '#828791',
    tile1: '#e4e7eb', tile2: '#d7dbe0',
    archive1: '#cfc7b8', archive2: '#c4bcac',
    deskTop: '#e9e4dc', deskEdge: '#b9b2a6', deskLeg: '#8d877c',
    metal: '#9aa1ad', metalDark: '#6e7480', screen: '#2d3340', screenOn: '#7fd3a0',
    sofa: '#5e7d8c', sofaDark: '#4b6572',
    plantPot: '#c9b49a', plantPotDark: '#a8937a', leaf1: '#5f9a63', leaf2: '#4a7f50', leaf3: '#78b27a',
    book: ['#c96f5f', '#5f8fc9', '#d6b25a', '#6aa37a', '#9b7bc4', '#d38a4f'],
    white: '#f4f5f7', glass: '#a9cbe0',
  };

  // ------------------------------------------------------------------ 캐릭터 12종
  const SKIN = ['#f2d3b8', '#e8c19e', '#d9a982'];
  const HAIR = { black: '#2a2523', brown: '#5a3b2a', dark: '#3b2a22', light: '#8a6a4a', ash: '#6b6f78', red: '#7a3f2e' };
  const VARIANTS = [
    // 여 0~5
    { g: 'f', style: 'long', hair: HAIR.black, skin: SKIN[0], top: '#b5a06a', pants: '#3d4250' },
    { g: 'f', style: 'bob', hair: HAIR.dark, skin: SKIN[1], top: '#8c7bb0', pants: '#3d4250' },
    { g: 'f', style: 'pony', hair: HAIR.brown, skin: SKIN[0], top: '#7f9c7a', pants: '#2f3440' },
    { g: 'f', style: 'bun', hair: HAIR.light, skin: SKIN[2], top: '#c98b6b', pants: '#5a6070' },
    { g: 'f', style: 'long', hair: HAIR.red, skin: SKIN[1], top: '#5e8f8a', pants: '#3d4250' },
    { g: 'f', style: 'bob', hair: HAIR.ash, skin: SKIN[0], top: '#9a6b7f', pants: '#2f3440' },
    // 남 6~11
    { g: 'm', style: 'short', hair: HAIR.black, skin: SKIN[1], top: '#4f6d8f', pants: '#3d4250' },
    { g: 'm', style: 'curly', hair: HAIR.brown, skin: SKIN[2], top: '#c97a68', pants: '#2f3440' },
    { g: 'm', style: 'side', hair: HAIR.dark, skin: SKIN[0], top: '#d0d5dc', pants: '#5a6070' },
    { g: 'm', style: 'buzz', hair: HAIR.black, skin: SKIN[2], top: '#6a6f7a', pants: '#3d4250' },
    { g: 'm', style: 'side', hair: HAIR.light, skin: SKIN[1], top: '#7f9c7a', pants: '#2f3440' },
    { g: 'm', style: 'curly', hair: HAIR.ash, skin: SKIN[0], top: '#b5a06a', pants: '#3d4250' },
  ];

  // 16x24 픽셀 격자에 칠한 뒤 외곽선을 둘러 오프스크린 캔버스로 만든다
  function grid() {
    return Array.from({ length: 24 }, () => Array(16).fill(null));
  }
  function rect(g, x0, y0, x1, y1, c) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (g[y] && x >= 0 && x < 16) g[y][x] = c;
  }
  function px(g, x, y, c) {
    if (g[y] && x >= 0 && x < 16) g[y][x] = c;
  }
  function outline(g) {
    const out = g.map((r) => r.slice());
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 16; x++) {
        if (g[y][x]) continue;
        const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g[y + dy] && g[y + dy][x + dx]);
        if (n) out[y][x] = C.outline;
      }
    }
    return out;
  }
  function toCanvas(g) {
    const cv = document.createElement('canvas');
    cv.width = 16;
    cv.height = 24;
    const ctx = cv.getContext('2d');
    for (let y = 0; y < 24; y++) for (let x = 0; x < 16; x++) if (g[y][x]) {
      ctx.fillStyle = g[y][x];
      ctx.fillRect(x, y, 1, 1);
    }
    return cv;
  }
  function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
    return '#' + [f(n >> 16), f((n >> 8) & 255), f(n & 255)].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  // pose: 'walk0' | 'walk1' | 'stand' | 'sit' | 'type0' | 'type1'; dir: 'down' | 'up'
  function paintCharacter(v, dir, pose) {
    const g = grid();
    const topDark = shade(v.top, 0.82);
    const hairHi = shade(v.hair, 1.25);
    // 다리·신발
    const sitting = pose === 'sit' || pose.startsWith('type');
    if (!sitting) {
      const lUp = pose === 'walk1' ? 1 : 0;
      const rUp = pose === 'walk0' ? 1 : 0;
      rect(g, 5, 18, 7, 21 - lUp, v.pants);
      rect(g, 8, 18, 10, 21 - rUp, v.pants);
      rect(g, 5, 22 - lUp, 7, 23 - lUp, C.outline);
      rect(g, 8, 22 - rUp, 10, 23 - rUp, C.outline);
    } else {
      rect(g, 5, 18, 10, 19, v.pants);
    }
    // 몸통
    rect(g, 4, 11, 11, 17, v.top);
    rect(g, 4, 17, 11, 17, topDark);
    if (v.g === 'f' && dir === 'down') rect(g, 7, 11, 8, 12, shade(v.top, 1.12)); // 옷깃
    if (v.g === 'm' && dir === 'down') {
      px(g, 7, 11, C.white);
      px(g, 8, 11, C.white);
    }
    // 팔
    const swing = pose === 'walk0' ? 1 : pose === 'walk1' ? -1 : 0;
    if (pose.startsWith('type')) {
      rect(g, 3, 12, 3, 15, v.top);
      rect(g, 12, 12, 12, 15, v.top);
      const k = pose === 'type0' ? 0 : 1;
      px(g, 4 + k, 16, v.skin);
      px(g, 11 - k, 16, v.skin);
    } else {
      rect(g, 3, 12 + Math.max(0, swing), 3, 16 + Math.max(0, swing), v.top);
      rect(g, 12, 12 + Math.max(0, -swing), 12, 16 + Math.max(0, -swing), v.top);
      px(g, 3, 17 + Math.max(0, swing), v.skin);
      px(g, 12, 17 + Math.max(0, -swing), v.skin);
    }
    // 머리
    rect(g, 4, 3, 11, 10, v.skin);
    if (dir === 'down') {
      px(g, 6, 7, C.outline);
      px(g, 9, 7, C.outline);
      px(g, 5, 8, shade(v.skin, 0.93));
      px(g, 10, 8, shade(v.skin, 0.93));
      if (v.g === 'f') {
        px(g, 5, 9, '#e8a7a0');
        px(g, 10, 9, '#e8a7a0');
      }
    }
    // 머리카락
    const H = v.hair;
    if (dir === 'up') {
      rect(g, 4, 2, 11, 10, H);
      rect(g, 5, 2, 10, 2, hairHi);
    } else {
      rect(g, 4, 2, 11, 4, H);
      rect(g, 5, 2, 9, 2, hairHi);
    }
    switch (v.style) {
      case 'long':
        rect(g, 3, 3, 3, 13, H);
        rect(g, 12, 3, 12, 13, H);
        if (dir === 'down') rect(g, 4, 5, 4, 6, H);
        else rect(g, 4, 10, 11, 13, H);
        break;
      case 'bob':
        rect(g, 3, 3, 3, 9, H);
        rect(g, 12, 3, 12, 9, H);
        if (dir === 'down') rect(g, 4, 4, 6, 5, H);
        break;
      case 'pony':
        rect(g, 3, 3, 3, 7, H);
        rect(g, 12, 3, 12, 7, H);
        if (dir === 'up') rect(g, 7, 10, 8, 14, H);
        else rect(g, 12, 4, 13, 9, H);
        break;
      case 'bun':
        rect(g, 6, 0, 9, 1, H);
        rect(g, 3, 3, 3, 6, H);
        rect(g, 12, 3, 12, 6, H);
        break;
      case 'short':
        rect(g, 4, 5, 4, 6, H);
        rect(g, 11, 5, 11, 6, H);
        break;
      case 'side':
        if (dir === 'down') rect(g, 4, 4, 8, 5, H);
        rect(g, 4, 5, 4, 7, H);
        rect(g, 11, 5, 11, 6, H);
        break;
      case 'curly':
        rect(g, 3, 1, 12, 3, H);
        px(g, 4, 1, null);
        px(g, 11, 1, null);
        rect(g, 3, 4, 3, 7, H);
        rect(g, 12, 4, 12, 7, H);
        break;
      case 'buzz':
        if (dir === 'down') rect(g, 4, 2, 11, 3, shade(H, 1.15));
        break;
    }
    return toCanvas(outline(g));
  }

  const charCache = new Map();
  function character(index, dir, pose) {
    const key = `${index}|${dir}|${pose}`;
    if (!charCache.has(key)) charCache.set(key, paintCharacter(VARIANTS[index % VARIANTS.length], dir, pose));
    return charCache.get(key);
  }

  // ------------------------------------------------------------------ 바닥·벽
  function floor(ctx, zone, tx, ty) {
    const x = tx * T;
    const y = ty * T;
    if (zone === 'O') {
      // 밝은 원목: 가로 판자
      ctx.fillStyle = C.wood1;
      ctx.fillRect(x, y, T, T);
      ctx.fillStyle = C.wood2;
      const off = (ty % 2) * 8;
      ctx.fillRect(x, y + 7, T, 1);
      ctx.fillRect(x, y + 15, T, 1);
      ctx.fillRect(x + ((off + 3) % T), y, 1, 7);
      ctx.fillRect(x + ((off + 11) % T), y + 8, 1, 7);
      if ((tx * 7 + ty * 3) % 5 === 0) {
        ctx.fillStyle = C.wood3;
        ctx.fillRect(x + 5, y + 3, 2, 1);
      }
    } else if (zone === 'L' || zone === 'M') {
      // 회색 카펫: 잔 체크
      ctx.fillStyle = C.carpet1;
      ctx.fillRect(x, y, T, T);
      ctx.fillStyle = C.carpet2;
      for (let i = 0; i < T; i += 4) for (let j = (i / 4) % 2 ? 0 : 2; j < T; j += 4) ctx.fillRect(x + j, y + i, 2, 2);
    } else if (zone === 'P') {
      ctx.fillStyle = (tx + ty) % 2 ? C.tile1 : C.tile2;
      ctx.fillRect(x, y, T, T);
      ctx.fillStyle = 'rgba(0,0,0,0.06)';
      ctx.fillRect(x, y + T - 1, T, 1);
      ctx.fillRect(x + T - 1, y, 1, T);
    } else if (zone === 'A') {
      ctx.fillStyle = C.archive1;
      ctx.fillRect(x, y, T, T);
      ctx.fillStyle = C.archive2;
      ctx.fillRect(x, y + 15, T, 1);
      ctx.fillRect(x + 15, y, 1, T);
    }
  }

  // 벽: 위쪽은 어두운 상단, 아래가 바닥이면 밝은 벽면을 보여준다
  function wall(ctx, tx, ty, faceBelow) {
    const x = tx * T;
    const y = ty * T;
    ctx.fillStyle = C.wallTop;
    ctx.fillRect(x, y, T, T);
    if (faceBelow) {
      ctx.fillStyle = C.wallFace;
      ctx.fillRect(x, y + 5, T, 11);
      ctx.fillStyle = C.wallFaceShade;
      ctx.fillRect(x, y + 13, T, 3);
      ctx.fillStyle = C.wallTrim;
      ctx.fillRect(x, y + 5, T, 1);
    }
  }

  // ------------------------------------------------------------------ 가구
  // 각 함수는 (ctx, 월드 x, 월드 y, 옵션)을 받는다. x,y = 바닥 점유 영역의 왼쪽 위.
  function line(ctx, c, x, y, w, h) {
    ctx.fillStyle = c;
    ctx.fillRect(x, y, w, h);
  }
  function box(ctx, x, y, w, h, fill, edge = C.outline) {
    line(ctx, edge, x, y, w, h);
    line(ctx, fill, x + 1, y + 1, w - 2, h - 2);
  }

  const furniture = {
    desk(ctx, x, y, o = {}) {
      const w = (o.w || 2) * T;
      // 상판 (앞쪽이 아래)
      box(ctx, x, y - 2, w, 11, C.deskTop);
      line(ctx, C.deskEdge, x + 1, y + 8, w - 2, 1);
      box(ctx, x, y + 9, w, 7, C.deskEdge);
      line(ctx, C.deskLeg, x + 2, y + 15, 2, 1);
      line(ctx, C.deskLeg, x + w - 4, y + 15, 2, 1);
      // 모니터 뒷면 (직원은 위에서 아래를 보고 앉음)
      const mx = x + w / 2 - 7;
      box(ctx, mx, y - 9, 14, 9, C.metalDark);
      line(ctx, C.metal, mx + 2, y - 7, 10, 1);
      line(ctx, C.metalDark, mx + 6, y - 1, 2, 2);
      if (o.on) line(ctx, C.screenOn, mx + 11, y - 3, 2, 1);
      // 키보드·머그
      line(ctx, '#c9c3b8', x + 4, y + 3, 8, 3);
      line(ctx, '#ffffff', x + w - 7, y + 2, 3, 3);
    },
    chair(ctx, x, y) {
      box(ctx, x + 3, y + 2, 10, 9, '#4a505c');
      line(ctx, '#5b6270', x + 4, y + 3, 8, 3);
    },
    meetingTable(ctx, x, y, o = {}) {
      const w = (o.w || 5) * T;
      const h = (o.h || 2) * T;
      box(ctx, x + 2, y + 2, w - 4, h - 6, '#d9cdb8');
      line(ctx, '#c4b79f', x + 3, y + h - 6, w - 6, 2);
      line(ctx, C.deskLeg, x + 6, y + h - 4, 2, 3);
      line(ctx, C.deskLeg, x + w - 8, y + h - 4, 2, 3);
      for (let i = 0; i < 3; i++) line(ctx, '#ffffff', x + 14 + i * 22, y + 8, 7, 5);
    },
    bookshelf(ctx, x, y, o = {}) {
      const w = (o.w || 2) * T;
      box(ctx, x, y - 14, w, 30, '#9b7a58');
      for (let s = 0; s < 3; s++) {
        const sy = y - 12 + s * 9;
        line(ctx, '#7c5f42', x + 1, sy + 7, w - 2, 1);
        for (let b = 0; x + 2 + b * 3 < x + w - 3; b++) {
          const hgt = 5 + ((b * 7 + s * 3) % 3);
          line(ctx, C.book[(b + s * 2) % C.book.length], x + 2 + b * 3, sy + 7 - hgt, 2, hgt);
        }
      }
    },
    copier(ctx, x, y) {
      box(ctx, x + 1, y - 8, 14, 24, '#d9dde3');
      line(ctx, '#aeb4bd', x + 2, y - 7, 12, 3);
      line(ctx, C.screen, x + 3, y - 2, 6, 3);
      line(ctx, C.screenOn, x + 10, y - 2, 2, 2);
      line(ctx, '#ffffff', x + 3, y + 5, 10, 2);
      line(ctx, '#b9bfc8', x + 2, y + 9, 12, 6);
    },
    vending(ctx, x, y) {
      box(ctx, x, y - 16, 32, 32, '#c5554f');
      box(ctx, x + 3, y - 13, 18, 22, C.glass);
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) line(ctx, C.book[(r + c) % C.book.length], x + 5 + c * 4, y - 11 + r * 5, 2, 3);
      line(ctx, '#2b2f3a', x + 24, y - 12, 5, 8);
      line(ctx, C.screenOn, x + 25, y - 11, 3, 2);
      line(ctx, '#2b2f3a', x + 5, y + 11, 14, 3);
    },
    coffee(ctx, x, y) {
      furniture.counter(ctx, x, y);
      box(ctx, x + 3, y - 8, 10, 13, '#3d4250');
      line(ctx, '#c97a68', x + 5, y - 6, 6, 2);
      line(ctx, '#ffffff', x + 6, y + 1, 4, 3);
    },
    counter(ctx, x, y, o = {}) {
      const w = (o.w || 1) * T;
      box(ctx, x, y + 1, w, 15, '#b9b2a6');
      line(ctx, '#e9e4dc', x + 1, y + 2, w - 2, 3);
    },
    water(ctx, x, y) {
      box(ctx, x + 3, y - 2, 10, 18, '#e4e7eb');
      box(ctx, x + 4, y - 12, 8, 11, '#9fd0ea');
      line(ctx, '#c5e4f3', x + 5, y - 11, 2, 8);
      line(ctx, '#5f9fd0', x + 5, y + 4, 2, 2);
      line(ctx, '#d06060', x + 9, y + 4, 2, 2);
    },
    plant(ctx, x, y) {
      box(ctx, x + 4, y + 6, 8, 9, C.plantPot);
      line(ctx, C.plantPotDark, x + 5, y + 12, 6, 2);
      line(ctx, C.leaf2, x + 3, y - 2, 10, 9);
      line(ctx, C.leaf1, x + 2, y - 5, 5, 8);
      line(ctx, C.leaf1, x + 9, y - 6, 5, 8);
      line(ctx, C.leaf3, x + 6, y - 9, 4, 8);
      line(ctx, C.leaf3, x + 4, y - 3, 2, 2);
    },
    sofa(ctx, x, y, o = {}) {
      const w = (o.w || 3) * T;
      box(ctx, x, y - 6, w, 10, C.sofaDark);
      box(ctx, x, y + 2, w, 13, C.sofa);
      box(ctx, x - 1, y - 1, 5, 15, C.sofaDark);
      box(ctx, x + w - 4, y - 1, 5, 15, C.sofaDark);
      for (let i = 1; i < (o.w || 3); i++) line(ctx, C.sofaDark, x + i * T, y + 3, 1, 9);
    },
    pantryTable(ctx, x, y) {
      box(ctx, x + 2, y + 1, 28, 11, '#e9e4dc');
      line(ctx, C.deskLeg, x + 14, y + 12, 4, 4);
      line(ctx, '#ffffff', x + 6, y + 4, 4, 3);
      line(ctx, '#c97a68', x + 21, y + 4, 4, 3);
    },
    stool(ctx, x, y) {
      box(ctx, x + 4, y + 5, 8, 6, '#6e7480');
      line(ctx, '#4a505c', x + 7, y + 11, 2, 4);
    },
    whiteboard(ctx, x, y, o = {}) {
      const w = (o.w || 3) * T;
      box(ctx, x + 2, y + 2, w - 4, 12, '#f7f8fa', '#8d939e');
      line(ctx, '#5f8fc9', x + 6, y + 5, 14, 1);
      line(ctx, '#c96f5f', x + 6, y + 8, 22, 1);
      line(ctx, '#6aa37a', x + 24, y + 5, 10, 1);
    },
    clock(ctx, x, y, o = {}) {
      // 벽에 걸린 시계: 실제 시각으로 바늘을 그린다
      const cx = x + 8;
      const cy = y + 9;
      ctx.fillStyle = C.outline;
      ctx.beginPath();
      ctx.arc(cx, cy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fill();
      const d = o.now || new Date();
      const hand = (ang, len, c) => {
        ctx.strokeStyle = c;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx + 0.5, cy + 0.5);
        ctx.lineTo(cx + 0.5 + Math.sin(ang) * len, cy + 0.5 - Math.cos(ang) * len);
        ctx.stroke();
      };
      hand(((d.getHours() % 12) + d.getMinutes() / 60) / 12 * Math.PI * 2, 3, C.outline);
      hand(d.getMinutes() / 60 * Math.PI * 2, 4.5, '#5b6270');
    },
    cabinet(ctx, x, y) {
      box(ctx, x + 1, y - 6, 14, 22, '#9aa1ad');
      for (let i = 0; i < 3; i++) {
        line(ctx, '#7c8390', x + 2, y - 5 + i * 7, 12, 1);
        line(ctx, '#dfe3e8', x + 6, y - 2 + i * 7, 4, 1);
      }
    },
    rug(ctx, x, y, o = {}) {
      const w = (o.w || 3) * T;
      const h = (o.h || 2) * T;
      line(ctx, '#7f9c7a', x + 2, y + 2, w - 4, h - 4);
      line(ctx, '#93ad8e', x + 4, y + 4, w - 8, h - 8);
    },
  };

  window.Sprites = { T, C, VARIANTS, character, floor, wall, furniture, shade };
})();
