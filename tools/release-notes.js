#!/usr/bin/env node
'use strict';

/**
 * 릴리즈 보조 도구 (tools/release-notes.js)
 * 1) node tools/release-notes.js --check [태그명(예: v0.6.0)]
 *    - package.json의 version과 태그 번호 일치 확인
 *    - CHANGELOG.md에 해당 버전 섹션이 존재하는지 확인
 *    - CHANGELOG 제목에 '미배포'가 남아 있으면 에러로 중단
 * 2) node tools/release-notes.js <버전 또는 태그(예: 0.6.0 또는 v0.6.0)>
 *    - CHANGELOG.md에서 해당 버전 본문만 추출해 표준 출력으로 인쇄
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const pkgPath = path.join(ROOT, 'package.json');
const changelogPath = path.join(ROOT, 'CHANGELOG.md');

function cleanVer(str) {
  return String(str || '').trim().replace(/^v/i, '');
}

function parseChangelogSection(changelogText, targetVer) {
  const lines = changelogText.split(/\r?\n/);
  const headerRe = /^##\s+\[?v?([0-9]+\.[0-9]+\.[0-9]+)\]?(.*)$/i;
  let capturing = false;
  let headerLine = '';
  const body = [];

  for (const line of lines) {
    const m = line.match(headerRe);
    if (m) {
      if (capturing) break;
      if (m[1] === targetVer) {
        capturing = true;
        headerLine = line;
      }
      continue;
    }
    if (capturing) {
      body.push(line);
    }
  }

  if (!capturing) return null;
  return {
    header: headerLine,
    body: body.join('\n').trim()
  };
}

function main() {
  const args = process.argv.slice(2);
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const pkgVer = cleanVer(pkg.version);
  const changelog = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf8') : '';

  if (args[0] === '--check') {
    const tagArg = args[1] ? cleanVer(args[1]) : pkgVer;
    if (tagArg !== pkgVer) {
      console.error(`[release-notes] 버전 불일치: 태그(${args[1]}) !== package.json(${pkg.version})`);
      process.exit(1);
    }
    const sec = parseChangelogSection(changelog, pkgVer);
    if (!sec) {
      console.error(`[release-notes] CHANGELOG.md에서 [${pkgVer}] 섹션을 찾을 수 없습니다.`);
      process.exit(1);
    }
    if (sec.header.includes('미배포')) {
      console.error(`[release-notes] CHANGELOG.md의 [${pkgVer}] 제목이 아직 '미배포' 상태입니다. 배포 날짜로 바꾼 뒤 다시 실행하세요.`);
      process.exit(1);
    }
    console.log(`[release-notes] 확인 통과: v${pkgVer}`);
    process.exit(0);
  }

  const target = cleanVer(args[0] || pkgVer);
  const sec = parseChangelogSection(changelog, target);
  if (!sec) {
    console.error(`[release-notes] CHANGELOG.md에서 버전 ${target} 항목을 찾을 수 없습니다.`);
    process.exit(1);
  }
  console.log(sec.body);
}

main();
