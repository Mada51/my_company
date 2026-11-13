# Mada AI Agent Company — Antigravity 프로젝트 공용 컨텍스트 (GEMINI.md)

이 파일은 Windows PC, MacBook(macOS), GCP Linux VM 등 어느 기기의 **Antigravity**에서 이 저장소(`Mada51/my_company`)를 열더라도 이전 작업 세션의 맥락을 끊김 없이 이어가기 위해 자동 로드되는 프로젝트 규칙 및 히스토리 요약입니다.

## 1. 이전 Antigravity 세션 대화록 확인 규칙 (필수)
- 사용자가 다른 기기(예: Windows PC → MacBook)에서 이어서 질문하거나 `"이어서 작업하자"`, `"지난 세션 봐줘"`라고 하면 **반드시 먼저 `.agents/sessions/latest-session.md` 파일의 마지막 부분을 읽어** 직전 대화 흐름을 파악한 뒤 자연스럽게 이어서 답변할 것.
- 아키텍처 구성도 및 시퀀스 다이어그램 인터랙티브 아티팩트는 `.agents/sessions/artifacts/` 아래에 보관되어 있음.

## 2. 프로젝트 핵심 요약 (`v0.7.0`, `SERVER_VERSION = 13`)
- **정체성**: **Mada AI Agent Company** (`http://localhost:7777`) — 외부 npm 의존성 없는 순수 Node.js HTTP/SSE 서버(`server/`) + HTML5 Canvas 32×20 픽셀 도트 오피스(`web/`) 기반 멀티에이전트 협업 시스템.
- **역할 구성**: `pm`(총괄 지화자), `analyst`(기획 나갑돌), `reviewer`(개발검토 이옥분), `developer`(개발 마금례), `tester`(테스트 임춘배), `designer`(디자인 한소희).
- **주요 완료 내역**:
  1. 프로젝트별 업무 세션 격리(`${proj.id}:${roleId}`) 및 `@이름` 업무 지시 자동 라우팅 반영 완료.
  2. **RSI (Recursive Self-Improvement / 자가 개발) 6단계 엔진** (`server/rsi.js`) 구축 완료:
     - `1.진단(기획)` → `2.검토(개발검토)` → `3.승인 게이트` → `4.SHA-256 스냅샷 백업 및 자가 구현(개발)` → `5.자동 문법·무결성 검증 및 실패 시 즉시 자동 롤백(테스트)` → `6.세대 승격 및 기억 축적(총괄, roles/_shared/RSI_MEMORY.md)`.
     - 불변 보안 코어(`server/hooks/guard.js`, `server/git-policy.js`, `config.local.json`, `data/`, `.git/`) 수정 원천 차단.
     - `server/launcher.js` 슈퍼바이저(`supervise`, 종료 코드 `75`) 기반 무중단 서버 핫 재시작 반영.
     - LIVE 모드 **Gen 1 (`RSI-0001`: 수신자 불명 NOTE 유실 방지 폴백)** 자가 진화 실전 검증 완료.
  3. **멀티 OS 호환 (Windows / macOS / Linux)**:
     - Windows: `start.bat`, `start.vbs`, `stop.bat`
     - macOS (맥북): `setup-mac.sh` (최초 1회), `start-mac.command`, `stop-mac.command`, `./start.sh`
     - 기기 간 코드 + Antigravity 세션 대화록 원클릭 동기화: `npm run sync:save` / `npm run sync:load`

## 3. 진행 예정 / 논의 중인 다음 과제 (GCP 배포 & Gemini Pro 연동)
- 대표님은 **Google AI Ultra 요금제(월 \$40 크레딧 포함)**를 사용 중이며, 향후 이 시스템을 **GCP VM 인스턴스**에 올리고 에이전트 주력 모델로 **Pro 모델(Gemini Pro 등)** 활용을 검토 중임.
- GCP VM 배포 시 고려 사항:
  - 비용 절감형: `us-west1` `e2-micro` 무료 등급 + **4GB Swap 필수** (\$0/월, 크레딧 \$40 보존)
  - 쾌적형: 서울 리전 `e2-small`(2GB, 월 ~\$18) 또는 `e2-medium`(4GB, 최적 사양, 월 ~\$34)
  - 보안: `7777` 포트 전체 인터넷 무인증 개방 금지 (SSH 터널링 / Tailscale / 로그인 인증 추가 필요).
