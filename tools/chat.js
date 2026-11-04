#!/usr/bin/env node
'use strict';
// 채팅창처럼 지시를 보내고, 쪽지·업무 상태를 실시간으로 보여준다 (화면이 나오기 전 검증용).
//   node tools/chat.js "<지시>" [--urgent] [--new] [--attach <파일>]... [--until done|parked|reply] [--timeout 초]
//   node tools/chat.js --approve T-0001     승인
//   node tools/chat.js --watch              이벤트만 계속 보기
// --until: done = 업무 완료/중단까지, parked = 승인·판단 대기 포함 멈출 때까지(기본), reply = 첫 답 쪽지까지

const fs = require('fs');
const path = require('path');
const http = require('http');
const { loadConfig } = require('../server/config');

const argv = process.argv.slice(2);
const val = (n) => (argv.indexOf(n) !== -1 ? argv[argv.indexOf(n) + 1] : null);
const all = (n) => argv.flatMap((a, i) => (a === n ? [argv[i + 1]] : []));
const port = Number(val('--port')) || loadConfig().port;
const base = `http://127.0.0.1:${port}`;
const until = val('--until') || 'parked';
const timeout = Number(val('--timeout') || 900) * 1000;
const text = argv[0] && !argv[0].startsWith('--') ? argv[0] : '';

async function api(method, p, body, raw) {
  let res;
  try {
    res = await fetch(base + p, { method, body: raw || (body === undefined ? undefined : JSON.stringify(body)) });
  } catch {
    console.error(`서버가 실행 중이 아님 (127.0.0.1:${port}). 먼저 sh start.sh 로 실행할 것.`);
    process.exit(1);
  }
  const data = await res.json();
  if (res.status >= 400) {
    console.error(`오류 ${res.status}: ${data.error}`);
    process.exit(1);
  }
  return data;
}

const t0 = Date.now();
const stamp = () => `+${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s`;

function show(ev, names) {
  const who = (r) => (r === 'ceo' ? '대표' : names[r] || r);
  if (ev.type === 'message') {
    const att = ev.attachments && ev.attachments.length ? ` 📎${ev.attachments.map((a) => a.name).join(',')}` : '';
    console.log(`${stamp()} [${ev.kind}] ${who(ev.from)} → ${who(ev.to)}${ev.taskId ? ` (${ev.taskId})` : ''}${att}\n        ${ev.text.replace(/\n/g, '\n        ')}`);
  } else if (ev.type === 'task') {
    const t = ev.task;
    const st = t.current ? ` · ${names[t.current.role] || t.current.role} ${t.current.kind}` : '';
    console.log(`${stamp()} <업무 ${t.id} ${t.status}${st}>${t.decision ? ` ${t.decision.reason}` : ''}`);
  } else if (ev.type === 'activity' && ['read', 'edit', 'command'].includes(ev.kind)) {
    console.log(`${stamp()}   · ${names[ev.role]} ${ev.kind} ${ev.target || ''}`);
  } else if (ev.type === 'guard_block') {
    console.log(`${stamp()}   ⛔ ${names[ev.role]} 차단: ${ev.reason}`);
  } else if (ev.type === 'run_done') {
    console.log(`${stamp()}   ✓ ${names[ev.role]} 실행 끝 model=${ev.model} tokens=${ev.tokens} $${(ev.costUsd || 0).toFixed(4)} steps=${ev.steps}${ev.stopped ? ` stopped=${ev.stopped}` : ''}${ev.error ? ` error=${ev.error}` : ''}`);
  }
}

function watch(onEvent) {
  return new Promise((resolve) => {
    const req = http.get(`${base}/api/events`, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n\n')) !== -1) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (chunk.startsWith('data: ') && onEvent(JSON.parse(chunk.slice(6)))) {
            req.destroy();
            return resolve();
          }
        }
      });
    });
    req.on('error', () => resolve());
    setTimeout(() => { req.destroy(); console.log(`${stamp()} (시간 초과로 보기 종료)`); resolve(); }, timeout).unref();
  });
}

(async () => {
  const state = await api('GET', '/api/state');
  const names = Object.fromEntries(state.staff.map((s) => [s.id, `${s.title} ${s.name}`]));

  if (val('--approve')) {
    const r = await api('POST', `/api/tasks/${val('--approve')}/approve`);
    console.log(`승인함: ${r.id} → ${r.status}`);
    if (!argv.includes('--follow')) return;
  }

  let taskId = val('--approve');
  let pending = 0;
  const watching = watch((ev) => {
    show(ev, names);
    if (argv.includes('--watch') && !text) return false;
    // 빠른 작업·사적 대화만 보냈거나 --until reply면 답 쪽지 수만큼 받고 끝
    if (ev.type === 'message' && ev.to === 'ceo' && ev.from !== 'ceo' && pending > 0 && (until === 'reply' || !taskId)) {
      return --pending <= 0;
    }
    if (ev.type === 'task' && ev.task.id === taskId) {
      const s = ev.task.status;
      if (until === 'done') return ['done', 'cancelled', 'needs_decision', 'interrupted'].includes(s);
      return ['done', 'cancelled', 'needs_decision', 'interrupted', 'waiting_approval'].includes(s);
    }
    return false;
  });

  if (text || all('--attach').length) {
    const attachments = [];
    for (const f of all('--attach')) {
      const up = await api('POST', `/api/upload?name=${encodeURIComponent(path.basename(f))}`, undefined, fs.readFileSync(f));
      attachments.push(up);
    }
    const r = await api('POST', '/api/chat', { text, urgent: argv.includes('--urgent'), newTask: argv.includes('--new'), attachments });
    console.log(`${stamp()} 보냄 → ${JSON.stringify(r)}`);
    pending = (r.quick || []).length + (r.chat || []).length;
    if (r.taskId) taskId = r.taskId;
    if (!r.taskId && pending === 0) return process.exit(0);
  }
  await watching;
  process.exit(0);
})();
