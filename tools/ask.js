#!/usr/bin/env node
'use strict';
// 서버 명령으로 직원에게 한 번 지시한다 (검증용).
//   node tools/ask.js <역할ID|all> "<지시>" [--chat] [--quick] [--ref <참고 경로>] [--port N]
// 결과(세션 ID, 모델, 토큰, 비용, 답변)를 출력한다.

const http = require('http');
const { loadConfig, ROLE_IDS } = require('../server/config');

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const val = (n) => (argv.indexOf(n) !== -1 ? argv[argv.indexOf(n) + 1] : null);
const [target, text] = argv;
const port = Number(val('--port')) || loadConfig().port;

if (!target || !text) {
  console.log('사용법: node tools/ask.js <역할ID|all> "<지시>" [--chat] [--quick] [--ref <경로>]');
  process.exit(1);
}

function post(role) {
  const body = JSON.stringify({ text, chat: flag('--chat'), quick: flag('--quick'), refPath: val('--ref') || undefined });
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method: 'POST', path: `/api/agents/${role}/ask`,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let data = '';
      res.on('data', (d) => (data += d));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch { reject(new Error(data)); }
      });
    });
    req.on('error', (e) => reject(e.code === 'ECONNREFUSED'
      ? new Error(`서버가 실행 중이 아님 (127.0.0.1:${port}). 먼저 sh start.sh 로 실행할 것.`)
      : e));
    req.end(body);
  });
}

(async () => {
  const roles = target === 'all' ? ROLE_IDS : [target];
  const results = await Promise.all(roles.map((r) => post(r).then((res) => [r, res], (e) => [r, { error: e.message }])));
  for (const [role, r] of results) {
    console.log(`\n=== ${role} ===`);
    if (r.error && !('ok' in r)) {
      console.log(`오류: ${r.error}`);
      continue;
    }
    console.log(`ok=${r.ok} mock=${r.mock} model=${r.model} session=${r.sessionId}`);
    console.log(`tokens=${r.tokens} costUsd=${r.costUsd} steps=${r.steps} stopped=${r.stopped}${r.error ? ` error=${r.error}` : ''}`);
    console.log(r.text);
  }
})();
