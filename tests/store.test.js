'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Store } = require('../server/store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'store-'));

test('저장 후 다시 열면 상태 유지', () => {
  const dir = tmp();
  const s = new Store(dir);
  s.staff('pm').sessionId = 'abc';
  s.addUsage('pm', { tokens: 100, costUsd: 0.01 });
  const s2 = new Store(dir);
  assert.strictEqual(s2.staff('pm').sessionId, 'abc');
  const day = Object.values(s2.state.usage)[0];
  assert.deepStrictEqual([day.tokens, day.runs], [100, 1]);
});

test('쪽지는 state에 최근 500건만, events.jsonl에는 전부', () => {
  const dir = tmp();
  const s = new Store(dir);
  for (let i = 0; i < 520; i++) s.state.messages.push({ i });
  s.addMessage({ from: 'pm', to: 'ceo', text: 'x' });
  assert.strictEqual(s.state.messages.length, 500);
  const lines = fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 1);
});

test('깨진 state.json은 옆에 남기고 빈 상태로 시작', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'state.json'), '{broken');
  const s = new Store(dir);
  assert.deepStrictEqual(s.state.messages, []);
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('state.json.broken-')));
});

test('쓰는 도중 강제 종료해도 state.json이 깨지지 않음', async () => {
  const dir = tmp();
  const script = `
    const { Store } = require(${JSON.stringify(path.resolve(__dirname, '../server/store'))});
    const s = new Store(${JSON.stringify(dir)});
    const big = 'x'.repeat(200000);
    let i = 0;
    process.send && process.send('ready');
    for (;;) { s.state.messages = [{ i: i++, big }]; s.save(); }
  `;
  for (let round = 0; round < 5; round++) {
    const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'ignore', 'ignore'] });
    await new Promise((r) => setTimeout(r, 150 + round * 37));
    child.kill('SIGKILL');
    await new Promise((r) => child.on('exit', r));
    const text = fs.readFileSync(path.join(dir, 'state.json'), 'utf8');
    assert.doesNotThrow(() => JSON.parse(text), `round ${round}`);
  }
});
