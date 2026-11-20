# 💬 Antigravity 작업 세션 대화록 (e03a06a9)

- **세션 ID**: `e03a06a9-88a7-41b9-a8ac-9febf14b79c2`
- **추출 기기**: Windows PC
- **기간**: 2026. 11. 3. 14시 49분 14초 ~ 2026. 11. 20. 9시 35분 7초
- **총 대화 수**: 56턴

> 💡 **맥북 / 다른 기기 Antigravity에서 이 세션을 보며 이어서 작업하는 법**:
> 1. 에디터 탭에 이 파일(`.agents/sessions/latest-session.md`)을 열어두면 이전 대화 전체 내용을 그대로 보실 수 있습니다 (`Cmd+Shift+V`로 마크다운 미리보기).
> 2. 새 채팅창에서 `@.agents/sessions/latest-session.md 이어서 작업하자` 라고 한 줄만 입력하면 이전 세션의 모든 맥락을 100% 이어받습니다!

---

## 🙋‍♂️ 질문 #1 (2026. 11. 3. 14시 49분 14초)

agent_company_chat.pdf 파일을 보고 그대로 만들어줘

### 🤖 Antigravity 답변 (2026. 11. 3. 15시 16분 39초)

[agent_company_chat.pdf](../../agent_company_chat.pdf)의 전체 대화 내역(초기 설계부터 `v0.6.0` 최종 버전까지)을 반영하여 **ciny company (멀티에이전트 도트 사무실 협업 시스템)** 전체를 구축했습니다.

---

### 주요 구현 내역

1. **백엔드 & 오케스트레이션 ([`server/`](../../server/index.js))**
   - [`server/index.js`](../../server/index.js): 별도 패키지 설치 없이 동작하는 Node.js HTTP + SSE 실시간 서버 (`SERVER_VERSION = 12`, [`package.json`](../../package.json) 원본 `v0.6.0` 연동)
   - [`server/company.js`](../../server/company.js):
     - **프로젝트(`P-xxxx`) 및 업무(`T-xxxx`) 관리**: 헤더 프로젝트 전환·추가·수정·삭제, `참고 경로`와 `shared/P-xxxx/` 산출물 경로 분리
     - **3가지 채팅/멘션 모드**:
       - 일반 / `@총괄`: 업무 유형(조사·분석·정리 / 단순 코드 수정 / 위험한 코드 수정)에 따른 경량화된 협업 흐름 및 개발 착수 전 승인(`waiting_approval`), 테스트 실패 시 자동 되돌림(최대 3회)
       - `@역할` (`@기획`, `@개발검토`, `@개발`, `@테스트`, `@디자인`): 검토 없이 담당자가 바로 처리해 5줄 안팎으로 답하는 **빠른 작업(Quick Mode)** (질문 시점의 프로젝트에 명시적으로 귀속)
       - `@이름` (`@지화자`, `@나갑돌`, `@이옥분`, `@마금례`, `@임춘배`): 업무 기억과 분리된 **사적 대화(Casual Chat)** (`haiku` 기본 모델, 도구 사용 차단)
     - **긴급 중단 및 재큐잉**: `긴급` 버튼 클릭 시 진행 중인 작업을 중단하고 긴급 지시를 먼저 처리한 뒤, 중단된 작업을 바로 뒤에 이어서 실행
     - **오브젝트 상호작용**: 복사기, 자판기, 책장, 테이블(2인 6줄 스몰톡 16세트), 벽시계(3초 팝업), 커피머신, 정수기, 화분, 소파 클릭 시 가장 가까운 대기 직원이 1.7배속으로 이동해 상호작용 (중복 방지 셔플백 적용)
   - [`server/git-policy.js`](../../server/git-policy.js) & [`server/hooks/guard.js`](../../server/hooks/guard.js):
     - **Git 조회 허용 / 쓰기 차단**: `status`, `log`, `diff`, `show`, `blame` 등 조회 명령은 허용하고 `commit`, `push`, `pull`, `fetch`, `checkout`, `reset`, `gh`, `.git` 수정 등은 2중 차단
     - **파일 수정 가드**: `developer`(개발)는 외부 프로젝트 소스와 회사 시스템 파일(`server`, `web`, `config`) 모두 수정 가능하며, 그 외 역할은 `roles/<역할>/`과 `shared/`에만 작성 가능
   - [`server/accounts.js`](../../server/accounts.js): 구독 로그인 계정(`CLAUDE_CONFIG_DIR` 분리) 및 API 키 다중 계정 관리, 연결 확인, OS별 로그인 창 열기
   - [`server/staff.js`](../../server/staff.js) & [`server/setup.js`](../../server/setup.js): 10가지 이름표 색상(흰 글씨 대비 3.2 이상), 12종 캐릭터 스프라이트, 디자이너 채용/해고/휴가, 역할별 `PERSONA.md` 및 `.claude/settings.json` 자동 생성
   - [`server/launcher.js`](../../server/launcher.js): 백그라운드 실행/종료/상태 확인 및 기존 7777 포트 프로세스 자동 정리 ([`start.bat`](../../start.bat), [`start-mock.bat`](../../start-mock.bat), [`stop.bat`](../../stop.bat), [`start.vbs`](../../start.vbs), [`start.sh`](../../start.sh), [`start-mock.sh`](../../start-mock.sh), [`stop.sh`](../../stop.sh))

2. **도트 사무실 화면 & UI ([`web/`](../../web/index.html), [`assets/`](../../assets/processed/char_01.png))**
   - [`web/office.js`](../../web/office.js):
     - `32×20` 타일 맵 (총관리더실·회의실 회색 카펫, 메인 사무실 밝은 원목 + 중앙 2×2 책상 배치, 탕비실, 자료실)
     - 보정된 12종 캐릭터 스프라이트(`assets/processed/char_01.png` ~ `char_12.png`), `"총괄 지화자"` 형식 이름표(겹침 방지 수직 스태킹), 선택 직원 초록(`#22C55E`) 테두리·화살표·발밑 링 강조
     - 3줄 롤링 말풍선(`▼` 표시, 화면 상단 이탈 시 발 아래로 배치, 직원 색상 테두리 + 짧은 꼬리)
   - [`web/index.html`](../../web/index.html), [`web/style.css`](../../web/style.css), [`web/app.js`](../../web/app.js), [`web/logo.svg`](../../web/logo.svg):
     - 좌측 고정 패널: **대시보드**(기본 탭) / **사내 메신저**(날짜·범위·태그 필터) 및 세로 막대 접기/펼치기
     - 헤더 프로젝트 드롭다운(프로젝트별 `수정`·`삭제` 포함), 업무 요약 칩 클릭 팝업, 파일 첨부(클립 버튼 / 드래그 앤 드롭 / 클립보드 붙여넣기)
     - 6페이지 설정 모달 (`기본 설정` + 데이터 전체 초기화, `직원 설정` + 전체 기억 초기화, `모델 설정`, `Claude 계정`, `UI 설정`, `정보`)

3. **역할 지침서 & 릴리즈 도구 ([`roles/`](../../roles/_shared/PROTOCOL.md), [`tools/`](../../tools/release-notes.js))**
   - [`roles/_shared/PROTOCOL.md`](../../roles/_shared/PROTOCOL.md) 및 역할별 `CLAUDE.md` ([`pm`](../../roles/pm/CLAUDE.md), [`analyst`](../../roles/analyst/CLAUDE.md), [`reviewer`](../../roles/reviewer/CLAUDE.md), [`developer`](../../roles/developer/CLAUDE.md), [`tester`](../../roles/tester/CLAUDE.md), [`designer`](../../roles/designer/CLAUDE.md))
   - [`CHANGELOG.md`](../../CHANGELOG.md), [`tools/release-notes.js`](../../tools/release-notes.js), [`.github/workflows/release.yml`](../../.github/workflows/release.yml), [`README.md`](../../README.md)

---

### 실행 방법

- **MOCK 모드로 화면 및 전체 협업 흐름 확인**: [`start-mock.bat`](../../start-mock.bat) 더블클릭 → `http://localhost:7777` 접속
- **실제 Claude Code 연동 실행**: [`start.bat`](../../start.bat) (또는 창 없이 실행 시 [`start.vbs`](../../start.vbs)) 실행
- **서버 종료**: [`stop.bat`](../../stop.bat) 실행

---

## 🙋‍♂️ 질문 #2 (2026. 11. 3. 15시 18분 47초)

서버 실행 해줘.

### 🤖 Antigravity 답변 (2026. 11. 3. 15시 18분 47초)

브라우저에서 `http://localhost:7777`로 직접 접속하실 수 있도록 샌드박스 외부에서 서버를 실행하겠습니다. (승인 창이 뜨면 허용해 주세요.)

---

### 🤖 Antigravity 답변 (2026. 11. 3. 15시 19분 21초)

서버가 실행되었습니다!

- **접속 주소**: http://localhost:7777 (PID: `47504`, **LIVE** 모드)
- **종료 방법**: [`stop.bat`](../../stop.bat) 실행 또는 `node server/launcher.js stop`
- **가상(MOCK) 모드로 전환 시**: [`start-mock.bat`](../../start-mock.bat) 실행 (기존 7777 포트 서버를 자동으로 종료하고 MOCK 모드로 재시작합니다)

---

## 🙋‍♂️ 질문 #3 (2026. 11. 3. 15시 20분 11초)

실행 안되는데?

### 🤖 Antigravity 답변 (2026. 11. 3. 15시 20분 58초)

방금 전 명령은 일회성 실행으로 끝나면서 Windows 프로세스 그룹이 함께 닫혀 서버가 내려갔습니다. 서버가 꺼지지 않고 계속 유지되도록 **백그라운드 데몬(`IsDaemon: true`)**으로 바로 실행하겠습니다. (승인 창이 뜨면 허용해 주세요.)

---

### 🤖 Antigravity 답변 (2026. 11. 3. 15시 21분 30초)

서버가 백그라운드에서 계속 실행 중입니다. 이제 브라우저에서 **http://localhost:7777** 에 접속하시면 정상적으로 화면이 열립니다!

---

## 🙋‍♂️ 질문 #4 (2026. 11. 3. 15시 29분 15초)

총괄 지화자 → 조이님
2분 전
Failed to authenticate: OAuth session expired and could not be refreshed

### 🤖 Antigravity 답변 (2026. 11. 3. 15시 29분 15초)

이 메시지는 현재 서버가 실제 Claude Code를 호출하는 **LIVE 모드**로 실행 중인데, PC에 저장된 **Claude Code의 로그인(OAuth) 세션이 만료**되어 발생한 것입니다.

원하시는 방식에 따라 아래 두 가지 중 하나로 해결하실 수 있습니다.

---

### 방법 1. 실제 Claude Code로 사용 (재로그인)
1. 웹 화면 우측 상단 **`설정` → `Claude 계정`** 탭으로 이동합니다.
2. 기본 계정의 **`로그인 창 열기`** 버튼을 누릅니다 (또는 직접 터미널/PowerShell 창을 엽니다).
3. 열린 터미널에서 아래 명령으로 다시 로그인합니다:
   ```powershell
   claude login
   ```
   *(이미 `claude` 대화창이 열렸다면 `/login` 입력)*
4. 브라우저 인증이 끝나면 서버를 다시 켤 필요 없이 바로 채팅 지시가 정상 작동합니다.
   *(또는 Anthropic API 키가 있으시다면 `설정 > Claude 계정`에서 **API 키 계정**을 추가해 **`사용`** 버튼을 누르셔도 됩니다.)*

---

### 방법 2. 로그인·토큰 소모 없이 테스트 (MOCK 모드 전환)
실제 Claude 계정 연결 없이 화면·캐릭터 애니메이션·승인·보고 흐름을 먼저 확인하고 싶으시다면 **MOCK 모드**로 띄울 수 있습니다.

혹시 지금 실행 중인 서버를 **MOCK 모드**로 바꿔드릴까요, 아니면 Claude 재로그인 후 LIVE 모드로 계속 쓰실까요?

---

## 🙋‍♂️ 질문 #5 (2026. 11. 3. 15시 50분 8초)

흠. 먼가 이상하게 잘 안되네. 첫번째 일을 시켰을 때는 잘 됬는데, 그 후에 프로젝트를 하나 추가가해서 일을 시키고,
프로젝트1에다가 프로젝트2에서 할 일을 시켰더니 먼가 이상해.

### 🤖 Antigravity 답변 (2026. 11. 3. 15시 54분 17초)

원인을 정확히 찾아서 수정했습니다! 서버를 새 코드로 재시작하겠습니다. (승인 창이 뜨면 허용해 주세요.)

---

### 🤖 Antigravity 답변 (2026. 11. 3. 18시 3분 44초)

로그([`data/live/state.json`](../../data/live/state.json))를 확인해 보니 두 가지 원인이 겹쳐 있었습니다:

1. **`@이름` 사적 대화(잡담) 모드로 빠진 문제**
   - 두 번째 지시(`"대전 1:1 게임으로 만들어줘..."`, `"https://namu.wiki/w/헥사 이런 헥세게임을 만들어줘"`)가 `@지화자`(직원 이름)로 전달되면서 시스템이 이를 **업무 지시가 아닌 사적 잡담(`type: "chat"`)**으로 분류해 도구를 막고 업무 생성을 건너뛰었습니다. (그런데 지화자는 잡담창에서 *"바로 손볼게요!"*라고 대답만 해서 일하는 것처럼 보였습니다.)
   - **해결**: [`server/company.js`](../../server/company.js#L583-L590)에서 `@지화자` 등 이름으로 불렀더라도 내용에 `만들어줘`, `수정`, `고쳐`, `게임`, `UI`, `링크` 등 업무 지시가 포함되어 있으면 **자동으로 실제 업무 지시로 전환**되도록 고쳤고, 우측 캐릭터 패널에도 **`📋 업무 지시`** 버튼과 **`💬 사적 대화`** 버튼을 분리했습니다.

2. **프로젝트 간 직원 기억(세션) 공유 문제**
   - 프로젝트 1(`P-0001`)과 프로젝트 2(`P-0002`)가 같은 Claude 세션 ID를 공유하고 있어서 프로젝트를 오갈 때 이전 프로젝트 맥락이 섞였습니다.
   - **해결**: [`server/company.js`](../../server/company.js#L1035-L1052)에서 직원들의 업무 세션을 **프로젝트별로 완전히 분리(`P-0001:pm`, `P-0002:pm` 등)**하고, 프롬프트에 현재 선택된 프로젝트의 이전 업무·산출물 목록만 명확히 전달하도록 수정했습니다.

브라우저에서 **`Ctrl + F5` (새로고침)** 한 번 누르신 뒤 다시 지시해 보시면 프로젝트별로 섞이지 않고 바로 업무가 진행됩니다!

---

## 🙋‍♂️ 질문 #6 (2026. 11. 4. 10시 10분 56초)

서버가 내려가있나봐 실행 해줘.

## 🙋‍♂️ 질문 #7 (2026. 11. 4. 10시 13분 10초)

서버가 내려가있나봐 실행 해줘.

### 🤖 Antigravity 답변 (2026. 11. 4. 10시 13분 11초)

백그라운드 데몬으로 서버를 바로 다시 실행하겠습니다. (승인 창이 뜨면 허용해 주세요.)

---

### 🤖 Antigravity 답변 (2026. 11. 4. 10시 13분 48초)

서버가 다시 실행되었습니다! **http://localhost:7777** 에서 바로 접속하실 수 있습니다.

---

## 🙋‍♂️ 질문 #8 (2026. 11. 4. 18시 42분 22초)

n8n을 알고 있어?

### 🤖 Antigravity 답변 (2026. 11. 4. 18시 42분 41초)

네, 잘 알고 있습니다!

**n8n(노드메이션, nodemation)**은 노드(Node)들을 선으로 연결해 업무 자동화와 AI 에이전트 파이프라인을 만드는 **오픈소스 워크플로우 자동화 도구**입니다. (Zapier나 Make와 비슷하지만, 내 PC나 사내 서버에 직접 무료로 셀프 호스팅할 수 있고 코드·AI 연동 자유도가 훨씬 높습니다.)

### 핵심 특징
1. **시각적 노드 기반 워크플로우**: 트리거(웹훅, 스케줄, 슬랙, 이메일 등) → 데이터 가공(JS/Python 코드 노드, 조건 분기) → 외부 서비스/DB/API 호출 흐름을 마우스로 연결해 구성합니다.
2. **AI Agent & LangChain 내장**: LLM(Claude, OpenAI, 로컬 Ollama 등), 메모리(Memory), 도구(Tools/MCP), 벡터 DB 노드가 기본 내장되어 있어 멀티에이전트 자동화 파이프라인을 만들 때 많이 쓰입니다.
3. **로컬 실행 가능**: `npx n8n` 또는 Docker 한 줄로 로컬(`http://localhost:5678`)에 바로 띄울 수 있습니다.

---

### 지금 만드신 `ciny company`와의 차이점·연동 포인트
- **차이점**:
  - **n8n**은 **정해진 배선도(노드 그래프)**를 따라 API·외부 서비스를 자동 실행하는 데 강점이 있고,
  - **`ciny company`**는 로컬 파일시스템·터미널을 직접 다루는 **Claude Code 세션들이 도트 사무실에서 자율적으로 쪽지를 주고받으며 코딩·검토·테스트**하는 구조입니다.
- **함께 활용하는 방법**:
  - n8n 워크플로우(예: 매일 아침 뉴스/주식/이슈 수집, 슬랙/텔레그램 알림, Jira/이메일 트리거)에서 [`server/index.js`](../../server/index.js)의 `POST http://localhost:7777/api/chat` 웹훅을 호출해 도트 사무실 직원들에게 자동으로 업무를 지시하거나,
  - 반대로 사무실 직원들이 최종 보고서(`final-report.md`)를 완성했을 때 n8n 웹훅으로 쏴서 슬랙/노션/이메일로 자동 발송하게 붙일 수도 있습니다.

혹시 n8n을 연동해 보고 싶으신가요, 아니면 n8n 같은 노드 흐름 기능을 이 프로젝트에 접목해 보고 싶으신가요?

---

## 🙋‍♂️ 질문 #9 (2026. 11. 5. 16시 11분 7초)

서버 실행 해줘

### 🤖 Antigravity 답변 (2026. 11. 5. 16시 11분 7초)

백그라운드 데몬으로 서버를 바로 실행하겠습니다. (승인 창이 뜨면 허용해 주세요.)

---

### 🤖 Antigravity 답변 (2026. 11. 5. 16시 11분 54초)

서버가 백그라운드에서 실행되었습니다! **http://localhost:7777** 로 접속하시면 바로 이용하실 수 있습니다.

---

## 🙋‍♂️ 질문 #10 (2026. 11. 5. 16시 38분 43초)

다시 실행 해줘

### 🤖 Antigravity 답변 (2026. 11. 5. 16시 38분 43초)

서버를 백그라운드 데몬으로 다시 실행하겠습니다. (승인 창이 뜨면 허용해 주세요.)

---

### 🤖 Antigravity 답변 (2026. 11. 5. 16시 39분 15초)

서버가 다시 실행되었습니다! **http://localhost:7777** 에서 바로 접속하실 수 있습니다.

*(참고: 에디터/에이전트 프로그램이 재시작되면 에이전트가 띄운 백그라운드 작업도 함께 종료됩니다. 에디터를 닫아도 서버가 계속 켜져 있게 하시려면 탐색기에서 [`start.vbs`](../../start.vbs) 또는 [`start.bat`](../../start.bat)을 직접 더블클릭해 실행해 두시면 독립 프로세스로 계속 유지됩니다!)*

---

## 🙋‍♂️ 질문 #11 (2026. 11. 5. 17시 9분 0초)

ciny comapny 를 Mada AI Agent Company로 수정 하고, ciny는 Mada로 모두 수정 해줘

### 🤖 Antigravity 답변 (2026. 11. 5. 17시 12분 8초)

회사 이름을 **Mada AI Agent Company**로, 제작자/식별자 표기를 **Mada**로 모두 수정했습니다. 변경된 설정이 바로 반영되도록 서버를 재시작하겠습니다. (승인 창이 뜨면 허용해 주세요.)

---

### 🤖 Antigravity 답변 (2026. 11. 5. 17시 12분 29초)

모든 파일([`config.json`](../../config.json), [`package.json`](../../package.json), [`server/company.js`](../../server/company.js), [`server/setup.js`](../../server/setup.js), [`server/index.js`](../../server/index.js), [`server/launcher.js`](../../server/launcher.js), [`web/index.html`](../../web/index.html), [`web/app.js`](../../web/app.js), [`README.md`](../../README.md) 및 역할별 `PERSONA.md`)에서 회사명을 **Mada AI Agent Company**로, `ciny` 표기를 **Mada**(`Made by Mada` 등)로 수정하고 서버를 재시작했습니다.

브라우저에서 **`Ctrl + F5` (새로고침)**를 누르시면 상단 헤더와 `설정 > 정보` 화면에 바로 반영됩니다!

---

## 🙋‍♂️ 질문 #12 (2026. 11. 10. 16시 37분 9초)

서버 실행해줘

### 🤖 Antigravity 답변 (2026. 11. 10. 16시 37분 10초)

백그라운드 데몬으로 서버를 바로 실행하겠습니다. (승인 창이 뜨면 허용해 주세요.)

---

### 🤖 Antigravity 답변 (2026. 11. 10. 16시 37분 39초)

서버가 백그라운드에서 실행되었습니다! **http://localhost:7777** 로 접속하시면 바로 이용하실 수 있습니다.

---

## 🙋‍♂️ 질문 #13 (2026. 11. 11. 11시 21분 32초)

서버띄어줘

### 🤖 Antigravity 답변 (2026. 11. 11. 11시 21분 32초)

백그라운드 데몬으로 서버를 바로 실행하겠습니다. (승인 창이 뜨면 허용해 주세요.)

---

### 🤖 Antigravity 답변 (2026. 11. 11. 11시 22분 6초)

서버가 백그라운드에서 실행되었습니다! **http://localhost:7777** 에서 바로 접속하실 수 있습니다.

---

## 🙋‍♂️ 질문 #14 (2026. 11. 12. 13시 30분 5초)

너 스스로 개선해서 자가 개발 을 하는 모드로 개발 해줘 RSI가 먼지 알지?

### 🤖 Antigravity 답변 (2026. 11. 12. 13시 48분 7초)

네! **RSI (Recursive Self-Improvement, 재귀적 자가 개선·자가 개발)** 모드를 **Mada AI Agent Company (`v0.7.0`)**에 탑재하고 `http://localhost:7777` 서버를 새로 띄웠습니다. 브라우저를 **새로고침(`F5`)** 하시면 상단 헤더의 **`🧬 RSI Gen 0`** 배지와 좌측 **`🧬 RSI`** 탭을 바로 사용하실 수 있습니다.

---

### 1. 6단계 자가 개발(RSI) 파이프라인 ([`RSIEngine`](../../server/rsi.js#L72-L1018))
직원들이 외부 프로젝트가 아닌 **회사 시스템 자체(`roles/`, `web/`, `server/`)**를 대상으로 스스로 진단·설계·구현·검증하며 세대(`Gen 1 → Gen 2 → ...`)를 진화시킵니다.

1. **`1.진단` (기획)** — [`RSI_MEMORY.md`](../../roles/_shared/RSI_MEMORY.md)의 과거 진화/실패 이력을 먼저 확인해 중복을 피하고, 시스템 코드·UI·프롬프트를 분석해 `proposal.md` 가설을 수립합니다.
2. **`2.검토` (개발검토)** — 제안이 보안 규칙과 아키텍처를 해치지 않는지 대조해 수정 위치(`review.md`)를 확정합니다.
3. **`3.승인` (거버넌스 게이트)** — **반자동 모드**에서는 대표님 승인 후 구현으로 넘어가며, **완전자율 모드**에서는 즉시 다음 단계로 진행합니다.
4. **`4.구현` (개발)** — 수정 직전 전체 추적 파일의 **SHA-256 사전 스냅샷**([`createSnapshot`](../../server/rsi.js#L272-L294))을 생성한 뒤 실제 시스템 파일을 자가 수정합니다.
5. **`5.검증` (자동 무결성 + 테스트)** — [`verifySystemIntegrity`](../../server/rsi.js#L375-L450)가 전체 `.js` 문법(`node --check`), JSON 파싱, 필수 DOM ID 보존, 백엔드 모듈 로드를 검사하고 테스트 에이전트가 교차 검증합니다. **하나라도 실패하면 스냅샷으로 즉시 100% 자동 롤백**됩니다.
6. **`6.진화` (총괄)** — 세대 번호(`Gen N`)를 승격하고 `shared/RSI/EVOLUTION.md` 및 [`RSI_MEMORY.md`](../../roles/_shared/RSI_MEMORY.md)에 진화 계보를 누적 기록합니다 (`web/` 변경 시 자동 새로고침 지원).

---

### 2. 핵심 안전 가드레일 (폭주 및 자가 파괴 방지)
- **불변 보안 코어 보호 ([`guard.js`](../../server/hooks/guard.js#L29-L41))**: 에이전트가 자가 개발 중이더라도 권한 훅 자체인 [`guard.js`](../../server/hooks/guard.js), [`git-policy.js`](../../server/git-policy.js), `config.local.json`, `data/`, `.git/`은 **절대 수정·삭제할 수 없도록 하드락** 처리했습니다.
- **단계별 쓰기 잠금 (`RSI_READONLY_SYSTEM`)**: `4.구현` 단계를 제외한 진단·검토·검증 단계에서는 시스템 코드 수정이 원천 차단됩니다.
- **예산·세대 상한 및 업무 양보**: 일반 대표님 업무가 실행 중이면 RSI 루프가 자동으로 대기하며, **최대 연속 세대 수**(기본 5세대)와 **일일 RSI 예산 한도**(기본 \$5.00) 도달 시 자동 정지합니다.
- **언제든 원클릭 복원 & 핫 재시작**: 진화 계보 카드에서 **`⏪ 롤백`** 버튼으로 원하는 세대 이전 상태로 되돌릴 수 있고, `server/` 코드가 진화했을 때는 **`🔄 서버 핫 재시작`** 버튼으로 즉시 반영할 수 있습니다.

---

### 3. 주요 변경 파일
- **백엔드**: [rsi.js](../../server/rsi.js), [guard.js](../../server/hooks/guard.js), [company.js](../../server/company.js) ([`runRsiLiveStep`](../../server/company.js#L1745-L1879)), [index.js](../../server/index.js) (`/api/rsi/*`)
- **프론트엔드**: [index.html](../../web/index.html), [style.css](../../web/style.css), [office.js](../../web/office.js) ([`_drawRsiHud`](../../web/office.js#L446-L479)), [app.js](../../web/app.js) ([`renderRsiPane`](../../web/app.js#L1299-L1486))
- **진화 기억 및 문서**: [RSI_MEMORY.md](../../roles/_shared/RSI_MEMORY.md), [package.json](../../package.json), [CHANGELOG.md](../../CHANGELOG.md), [README.md](../../README.md)

---

### 사용 방법
1. http://localhost:7777 화면을 새로고침한 뒤 좌측 **`🧬 RSI`** 탭(또는 상단 **`🧬 RSI Gen 0`** 버튼)을 클릭합니다.
2. **⚙️ 자가 발전 전략 설정**에서 자율 수준(`반자동` / `완전자율`), 집중 영역(`전방위` / `UI` / `프롬프트` / `백엔드` / `지정 테마`)을 선택합니다.
3. **`⚡ 1세대 즉시 진화`**로 1회 테스트해보시거나, **`▶️ 연속 자가 발전 시작`**을 눌러 회사가 스스로 세대를 거듭하며 발전하는 모습을 지켜보실 수 있습니다.

---

## 🙋‍♂️ 질문 #15 (2026. 11. 12. 13시 51분 25초)

서버 실행 해줘

### 🤖 Antigravity 답변 (2026. 11. 12. 13시 51분 55초)

[index.js](../../server/index.js) 백그라운드 서버(`v0.7.0`, LIVE 모드)를 http://localhost:7777 에서 실행했습니다. (브라우저에서 로컬 서버에 직접 접속하실 수 있도록 샌드박스 외부 데몬 모드로 기동했습니다.)

열려 있는 브라우저 탭을 **새로고침**하시면 바로 이용하실 수 있습니다.

---

### 🤖 Antigravity 답변 (2026. 11. 12. 13시 57분 36초)

방금 **Gen 1 (`RSI-0001`: 수신자 불명 NOTE 유실 방지 폴백 처리)** 자가 개발 완료 후 **`🔄 서버 핫 재시작`**을 누르셨을 때 Windows 프로세스 트리 정리로 데몬이 함께 내려갔던 문제를 확인해, [launcher.js](../../server/launcher.js)에 **슈퍼바이저(`supervise`) 무중단 재기동 루프**를 적용하여 http://localhost:7777 서버를 다시 띄웠습니다.

이제 **Gen 1**이 스스로 수정한 [company.js](../../server/company.js) 백엔드 코드가 정상 반영되었고, 앞으로 **`🔄 서버 핫 재시작`** 버튼을 눌러도 끊김 없이 자동으로 새 서버가 다시 올라옵니다!

---

## 🙋‍♂️ 질문 #16 (2026. 11. 12. 17시 57분 17초)

서버 어떻게 시작 시켜?

### 🤖 Antigravity 답변 (2026. 11. 12. 17시 58분 32초)

프로젝트 폴더(`e:\WorkEUN\MyProject\agent_company`)에서 **파일 더블클릭** 또는 **터미널 명령어**로 언제든 시작하실 수 있습니다.

### 1. 탐색기에서 더블클릭 실행 (추천 — 에디터를 꺼도 계속 유지됨)
- **실제 Claude(LIVE) 모드 시작**: [start.bat](../../start.bat) 더블클릭 *(기존 7777 포트 서버 자동 정리 후 백그라운드 실행 + http://localhost:7777 자동 오픈)*
- **창 없이 조용히 시작**: [start.vbs](../../start.vbs) 더블클릭 *(검은 터미널 창 깜빡임 없이 백그라운드 실행)*
- **MOCK 테스트 모드 시작**: [start-mock.bat](../../start-mock.bat) 더블클릭 *(토큰 소모 없이 동작 테스트)*
- **서버 종료**: [stop.bat](../../stop.bat) 더블클릭

---

### 2. 터미널(PowerShell / CMD) 명령어로 실행
프로젝트 경로(`e:\WorkEUN\MyProject\agent_company`)에서 아래 명령어를 실행합니다 ([package.json](../../package.json), [launcher.js](../../server/launcher.js)):

```powershell
# 백그라운드 시작 (LIVE 모드 + 브라우저 자동 열기)
npm run bg:start
# 또는: node server/launcher.js start

# 현재 터미널에 로그를 보며 직접 실행
npm start
# 또는: node server/index.js

# 실행 상태 확인 / 백그라운드 서버 종료
npm run bg:status
npm run bg:stop
```

지금 바로 제가 서버를 실행해 드릴까요?

---

## 🙋‍♂️ 질문 #17 (2026. 11. 13. 12시 17분 53초)

이제, 이것을 GCP VM인스턴스에 올려서 개발 및 운영 하려고 하는데,
내 유료 플랜이 울트라 11₩119,000/월 요금제야.
VM인스턴스를 무료로 사용하려고 하는데

### 🤖 Antigravity 답변 (2026. 11. 13. 12시 18분 28초)

좋은 소식이 **두 가지** 있습니다! 사용 중이신 **Google AI Ultra(월 ₩119,000)** 플랜 혜택과 **GCP 무료 등급(Always Free)**을 조합하면 **추가 비용 0원**으로 아주 쾌적하게 운영하실 수 있습니다.

---

### 방법 1. Google AI Ultra 포함 혜택 활용 — **매월 \$100 GCP 크레딧 (강력 추천)**
Google AI Ultra 구독자는 **Google Developer Program**을 통해 **매월 \$100 상당의 Google Cloud 크레딧**을 무료로 받을 수 있습니다.
- **활성화 방법**: 구독 중인 구글 계정으로 https://developers.google.com/program 에 접속 → 멤버십 혜택에서 **Google Cloud 크레딧 활성화** 후 GCP 결제 계정에 연결
- **장점**: 월 \$100 크레딧 안에서 차감되므로, 느린 미국 무료 서버 대신 **`asia-northeast3` (서울 리전) `e2-medium` (2 vCPU, 4GB RAM · 월 약 \$28~\$32)** 인스턴스를 띄워도 **실제 카드 청구액 0원**으로 빠르고 넉넉하게 운영할 수 있습니다. *(만약을 위해 GCP 예산 알림만 \$80 선으로 걸어두시면 안전합니다.)*

---

### 방법 2. 크레딧 소진도 없는 **GCP 평생 무료 등급 (`e2-micro`)**
크레딧을 아예 쓰지 않고 영구 무료 VM으로 띄우려면 생성 시 **아래 4가지 조건을 정확히 맞춰야** 과금되지 않습니다 (하나라도 어긋나면 유료 전환됨):

| 항목 | 무료 조건 설정값 | 주의할 함정 |
|---|---|---|
| **리전 (Region)** | **`us-west1` (오리건 추천)**, `us-central1`, `us-east1` 중 택 1 | 서울(`asia-northeast3`) 선택 시 유료 과금됨 *(미국 중엔 오리건이 한국 핑이 가장 빠름)* |
| **머신 유형** | **`e2-micro`** (공유 2 vCPU, **1GB RAM**) | 계정당 월 1대 시간만 무료 (`Spot`이 아닌 **표준 프로비저닝** 선택) |
| **부팅 디스크** | **표준 영구 디스크 (`pd-standard`) · 30GB 이하** (Ubuntu 24.04 LTS 추천) | 기본값이 **`균형 있는 영구 디스크(pd-balanced)`(유료)**로 잡혀 있으니 반드시 **표준(Standard)**으로 변경! |
| **네트워크** | 임시(동적) 외부 IPv4 1개 무료 · 아웃바운드 월 1GB 무료 | 고정(Static) IP 예약 시 유료 과금될 수 있음 |

---

### ⚠️ 우리 프로젝트(`Mada AI Agent Company`)를 VM에 올릴 때 필수 체크 3가지

1. **메모리 부족(OOM) 방지 — 스왑(Swap) 설정 필수 (`e2-micro` 사용 시)**
   - `e2-micro`는 RAM이 **1GB**뿐이라 Node.js 서버([index.js](../../server/index.js))와 여러 직원의 `claude` 헤드리스 프로세스([company.js](../../server/company.js))가 동시에 돌면 메모리가 부족해 꺼질 수 있습니다.
   - VM 최초 접속 시 **2GB~4GB 스왑 파일**을 잡아두면 1GB RAM에서도 안정적으로 돌아갑니다.

2. **보안 잠금 필수 (`7777` 포트 전체 공개 금지!)**
   - 현재 [server/index.js](../../server/index.js)는 로컬 PC 전용이라 접속 암호가 없고, 개발/RSI 에이전트가 VM 내부 파일을 수정할 수 있습니다. GCP 방화벽에서 `7777` 포트를 전체 인터넷(`0.0.0.0/0`)에 그대로 열면 **절대 안 됩니다**.
   - **안전한 접속 방식 (택 1)**:
     - **A. SSH 터널링 / VS Code·Antigravity Remote-SSH (가장 안전·추천)**: 방화벽 포트를 아예 열지 않고 내 PC에서 `ssh -L 7777:localhost:7777 <유저>@<VM_IP>` 연결 후 기존처럼 `http://localhost:7777`로 접속
     - **B. Tailscale 사설망** 설치 후 내 기기끼리만 접속
     - **C. 웹 접속 비밀번호 인증 추가**: 외부 브라우저로 바로 접속하고 싶으시다면 제가 서버에 **로그인 비밀번호 인증 기능**을 추가해 드릴 수 있습니다.

3. **리눅스 상시 구동 (`systemd`) 및 Claude 인증**
   - Windows용 [start.bat](../../start.bat) 대신 리눅스에서는 `systemd` 서비스(또는 `pm2` / `start.sh`)로 등록해 두면 VM이 재부팅되거나 RSI 핫 재시작을 해도 24시간 살아있습니다.
   - *(참고)* Google AI Ultra는 구글(GCP/Gemini) 구독이므로, VM에서도 에이전트 구동 시 기존처럼 `claude login`(URL 복사 인증) 또는 Claude API 키 연결이 필요합니다.

---

어떤 방식으로 진행하실지 알려주시면 바로 맞춰서 준비해 드릴게요!
1. **Ultra 월 \$100 크레딧(서울 `e2-medium`)** vs **평생 무료(`us-west1` `e2-micro` + Swap)** 중 어느 쪽으로 띄우실 건가요?
2. 원하시면 **GCP Ubuntu 초기 세팅 스크립트(Node.js + Swap + Claude CLI + `systemd` 자동 실행)**와 **웹 비밀번호 잠금 기능**을 프로젝트에 바로 만들어 드릴까요?

---

## 🙋‍♂️ 질문 #18 (2026. 11. 13. 12시 21분 9초)

내가 알기론 내가 사용하는 울트라 모델은 월 $40을 제공하고, 나는 주로 프로 모델을 사용할거야.

### 🤖 Antigravity 답변 (2026. 11. 13. 12시 21분 32초)

아하! **월 \$40 크레딧**이 제공되고 **주로 Pro 모델(Gemini Pro)** 위주로 쓰실 계획이라면, VM에서 크레딧을 깎아먹지 않도록 설계하는 것이 핵심입니다.

---

### 1. 월 \$40 크레딧 기준 가장 유리한 VM 선택지

| 구분 | 구성 사양 | 월 예상 비용 | 추천 대상 |
|---|---|---|---|
| **안 A (강력 추천)**<br>**평생 무료 VM + 크레딧 100% 보존** | **`us-west1` (오리건)** · **`e2-micro`** (1GB RAM + **4GB Swap 설정**) · 표준 디스크(`pd-standard`) 30GB | **\$0 / 월**<br>*(크레딧 차감 없음)* | **월 \$40 크레딧을 온전히 Pro 모델 호출에 다 쓰고 싶을 때** *(웹소켓/SSE 기반 도트 사무실이라 오리건 리전도 체감 지연 거의 없음)* |
| **안 B**<br>**서울 리전 쾌적형** | **`asia-northeast3` (서울)** · **`e2-small`** (2GB RAM) · 표준 디스크 20GB | **약 \$17 ~ \$19 / 월**<br>*(크레딧에서 자동 차감)* | 서울 리전 빠른 응답 + 2GB 메모리를 쓰면서 남은 **약 \$20 크레딧**으로 모델을 돌릴 때 *(주의: `e2-medium`은 디스크·IP 합산 시 \$35~38이라 \$40을 거의 다 써버려 비추천)* |

> 💡 **결론**: Pro 모델을 주력으로 쓰실 거라면 **안 A(`us-west1` + `e2-micro` 무료 등급 + 4GB 스왑 메모리)**로 VM 비용을 **완전 \$0**으로 만들고, **월 \$40 크레딧은 모델 비용으로만 아껴 쓰시는 것**이 가장 알찹니다!

---

### 2. 꼭 짚고 넘어가야 할 핵심 포인트 (모델 엔진!)

현재 우리 `Mada AI Agent Company`의 실행 엔진([company.js](../../server/company.js))은 초기 설계 기준인 **Claude Code CLI (`claude` — `sonnet` / `opus` / `haiku`)** 전용으로 되어 있습니다.

말씀하신 **"주로 프로 모델을 사용할 거야"**가 Google AI Ultra 플랜의 **Gemini Pro 모델(`gemini-2.5-pro` 등)**을 의미하시는 거라면 두 가지 큰 장점이 생깁니다:
1. **Ultra 구독 기본 쿼터 우선 활용**: VM에 Google 공식 **`Gemini CLI` (`@google/gemini-cli`)**를 설치하고 Ultra 구글 계정으로 OAuth 로그인하면, \$40 크레딧을 쓰기 전에 **울트라 요금제에 기본 포함된 넉넉한 일일 Pro 쿼터를 먼저 무료로 사용**할 수 있습니다. (사적 대화/가벼운 작업만 `flash`로 돌리면 Pro 쿼터를 훨씬 아낄 수 있습니다.)
2. **크레딧 백업 연동**: 기본 쿼터를 다 쓰거나 완전 무인 서버로 돌릴 때만 Google Cloud의 **월 \$40 크레딧(Gemini API / Vertex AI)**을 쓰도록 전환할 수 있습니다.

---

### 어떻게 준비해 드릴까요?

아래 두 가지를 확인해 주시면 GCP에 바로 올리실 수 있게 세팅해 드리겠습니다!
1. 말씀하신 **프로 모델**이 **Google Gemini Pro** 맞으실까요? 맞다면 직원별로 **Gemini CLI (`pro` / `flash`)와 기존 Claude CLI를 선택해서 쓸 수 있도록** 엔진([company.js](../../server/company.js))과 `설정 > 모델 설정`을 바로 확장해 드릴까요?
2. GCP VM은 **안 A(`us-west1` `e2-micro` 완전 \$0 무료 세팅 + 4GB Swap 자동 생성 스크립트)** 기준으로 배포 스크립트(`deploy/gcp-setup.sh` + `systemd` 상시 구동 + 접속 비밀번호 보호)를 만들어 드릴까요?

---

## 🙋‍♂️ 질문 #19 (2026. 11. 13. 12시 24분 30초)

이걸 돌리기 위한 최적의 서버사양은 어떻게 될까?

### 🤖 Antigravity 답변 (2026. 11. 13. 12시 24분 30초)

우리 시스템([index.js](../../server/index.js), [company.js](../../server/company.js), [rsi.js](../../server/rsi.js))의 구조를 기준으로 보면, **GPU는 전혀 필요 없고 CPU보다 `메모리(RAM)`가 핵심**입니다.

### 왜 RAM이 가장 중요할까요?
- 도트 사무실 그래픽 렌더링([office.js](../../web/office.js))은 **접속한 브라우저**가 처리하고, AI 연산은 **구글/클로드 클라우드 서버**가 처리합니다.
- 대신 VM 서버에서는 **직원 한 명이 업무를 시작할 때마다 별도의 CLI(Node.js) 프로세스가 하나씩 생성**되며, 프로세스당 **약 250MB ~ 400MB의 RAM**을 사용합니다.
  - 기본 대기 상태(OS + 메인 서버): **약 450MB**
  - 직원 1명 단독 작업 / RSI 순차 진화 중: **약 800MB ~ 1GB**
  - 직원 2~3명 동시 작업(`@기획 @검토` 동시 호출 + 사적 대화 + 코드 빌드/검증): **약 1.5GB ~ 2.4GB**

---

### 단계별 서버 사양 비교 (GCP 기준)

| 등급 | CPU / RAM / 디스크 | GCP 인스턴스 예시 | 월 예상 비용 | 체감 성능 및 특징 |
|---|---|---|---|---|
| **1. 최소 (무료 구동)** | 2 공유 vCPU · **1GB RAM** *(+ 4GB Swap 필수)* · 30GB HDD | `e2-micro`<br>(`us-west1` 무료 등급) | **\$0** | **1명씩 순차 작업·RSI에는 충분.** 단, 2명 이상 동시 실행 시 스왑(디스크 메모리)을 써서 1~3초 버벅임 발생 |
| **2. 실속 균형형** | 2 공유 vCPU · **2GB RAM** *(+ 2GB Swap)* · 25GB SSD | `e2-small`<br>(서울 리전 가능) | **약 \$18 ~ \$20** | 일반 업무·RSI 진화가 물리 RAM 안에서 깔끔하게 돌아감. **월 \$40 크레딧의 절반만 쓰고 절반은 모델용으로 세이브 가능** |
| **3. 최적 권장 사양 ⭐** | **2 vCPU · 4GB RAM · 30GB SSD (`pd-balanced`)** | **`e2-medium`** (버스터블) 또는 `e2-standard-2` | **약 \$33 ~ \$36**<br>*(서울 리전 기준)* | **가장 쾌적한 최적 사양.** 직원 3~4명 동시 가동 + RSI 문법 검증 + 외부 참고 프로젝트 빌드(`npm`/`python`)까지 버벅임 0% |

---

### 💡 대표님 상황(월 \$40 크레딧 + Pro 모델 주력)에 맞춘 현실 추천

1. **Pro 모델을 Ultra 구독 기본 쿼터(OAuth 로그인)로 쓰실 경우**
   👉 모델 호출에 크레딧이 들지 않으므로, 월 \$40 크레딧으로 **서울 리전 `e2-medium` (4GB RAM, 최적 사양)**을 띄우시는 게 가장 빠르고 쾌적합니다.
2. **월 \$40 크레딧으로 API 요금까지 충당하셔야 할 경우**
   👉 처음엔 **`us-west1` 무료 `e2-micro` (1GB RAM + 4GB Swap, \$0)**로 시작해서 써보시고, 동시 작업을 많이 돌려 답답함이 느껴질 때만 콘솔에서 머신 유형만 **`e2-small`(2GB)**로 클릭 한 번에 올리시는 것을 추천합니다! *(GCP는 디스크 데이터 그대로 두고 1분 만에 사양 변경이 가능합니다.)*

---

## 🙋‍♂️ 질문 #20 (2026. 11. 13. 13시 14분 4초)

지금 코드는 전부 github에 올라가 있지?

### 🤖 Antigravity 답변 (2026. 11. 13. 13시 14분 53초)

**아니요, 아직 최신 코드는 GitHub에 올라가 있지 않습니다!**

확인해 본 현재 상태는 다음과 같습니다:
1. **로컬 폴더 상태**: 현재 프로젝트 폴더(`e:\WorkEUN\MyProject\agent_company`)에는 `.git`이 연결되어 있지 않아, 최근 반영한 **`Mada AI Agent Company` 리브랜딩**과 **`v0.7.0` RSI(자가 개발) 엔진 + Gen 1 진화 코드**는 로컬 PC에만 있습니다.
2. **GitHub 계정(`Mada51`) 확인 결과**:
   - PC에 `gh` 로그인이 되어 있어 확인해 보니, 11월 5일 자 예전 버전이 올라간 비공개 저장소 **`Mada51/my_company`**가 하나 있습니다.
   - 로컬 [.gitignore](../../.gitignore)에 개인 설정(`config.local.json`)과 로컬 데이터(`data/`, `shared/`)는 이미 제외 처리되어 있으며, 초기 참고용 PDF([agent_company_chat.pdf](../../agent_company_chat.pdf), 34MB)만 `.gitignore`에 추가하면 바로 깔끔하게 올릴 수 있습니다.

어느 곳으로 바로 올려드릴까요?
1. 기존 비공개 저장소(**`Mada51/my_company`**)에 연결해서 `v0.7.0` 최신 코드로 업데이트
2. 새 비공개 저장소(예: **`Mada51/agent_company`**)를 새로 생성해서 업로드

---

## 🙋‍♂️ 질문 #21 (2026. 11. 13. 13시 23분 17초)

기존으로 모두 업데이트 해줘

### 🤖 Antigravity 답변 (2026. 11. 13. 13시 25분 21초)

기존 비공개 저장소(**https://github.com/Mada51/my_company**, `main` 브랜치)에 최신 **`v0.7.0`** 코드를 모두 연결하고 푸시 완료했습니다!

### 반영 요약
- **저장소 / 브랜치**: `https://github.com/Mada51/my_company.git` (`main`, 최신 커밋 `224aabd`)
- **포함된 내역**:
  - `Mada AI Agent Company` 전체 리브랜딩 및 프로젝트별 세션 격리 반영분
  - **RSI 자가 개발 엔진**([rsi.js](../../server/rsi.js), [RSI_MEMORY.md](../../roles/_shared/RSI_MEMORY.md)) + **Gen 1 자가 진화 코드**([company.js](../../server/company.js), [PROTOCOL.md](../../roles/_shared/PROTOCOL.md)) + 슈퍼바이저 무중단 재기동([launcher.js](../../server/launcher.js))
  - GCP 리눅스 VM에서 `git clone` 후 [start.sh](../../start.sh) 실행 시 줄바꿈(`CRLF`) 오류가 나지 않도록 [.gitattributes](../../.gitattributes) 설정 추가
- **제외된 로컬 전용 항목 ([.gitignore](../../.gitignore))**: 개인 설정(`config.local.json`), 로컬 업무·계정 데이터(`data/`, `shared/`), 초기 참고 PDF(`agent_company_chat.pdf`)는 로컬 PC에만 안전하게 보존했습니다.

이제 GCP VM 인스턴스를 만드신 뒤 `gh repo clone Mada51/my_company` (또는 `git clone https://github.com/Mada51/my_company.git`) 한 줄이면 바로 가져올 수 있습니다!

---

## 🙋‍♂️ 질문 #22 (2026. 11. 13. 13시 25분 3초)

그리고, 이 작업을 맥북에서도 이어서 하고 싶어, 할 수 있도록 설정 해줘.

### 🤖 Antigravity 답변 (2026. 11. 13. 13시 29분 11초)

맥북(macOS)에서도 바로 클론해서 더블클릭이나 명령어 한 줄로 이어서 작업하실 수 있도록 설정하고 GitHub(`Mada51/my_company`, 커밋 `46ce275`)에 반영 완료했습니다!

---

### 1. 적용한 맥북 전용 보정 및 편의 기능
- **Finder 더블클릭 실행 파일 추가**: 윈도우의 `start.bat`처럼 맥북 Finder에서 더블클릭으로 켜고 끌 수 있는 [start-mac.command](../../start-mac.command) / [stop-mac.command](../../stop-mac.command) 및 최초 설치용 [setup-mac.sh](../../setup-mac.sh) 추가 (Git 실행 권한 `chmod +x` 및 `LF` 줄바꿈 적용 완료)
- **Apple Silicon / Homebrew / NVM 경로 자동 인식**: [index.js](../../server/index.js)와 [launcher.js](../../server/launcher.js)에서 `/opt/homebrew/bin`, `~/.local/bin`, `~/.nvm` 경로를 자동으로 찾아 `node`와 `claude` 실행 오류를 방지
- **맥북 브라우저 보호 수정**: [launcher.js](../../server/launcher.js)에서 `lsof -sTCP:LISTEN` 옵션을 적용해 서버 종료 시 `localhost:7777`을 띄워둔 Safari/Chrome이 같이 꺼지지 않도록 보완
- **기기 전환 세션 자동 복구**: [company.js](../../server/company.js)에서 기기가 바뀌어 이전 PC의 세션 ID가 없을 때 에러 대신 자동으로 새 세션을 이어가도록 처리
- **원클릭 기기 간 동기화 스크립트**: [tools/sync.js](../../tools/sync.js) (`npm run sync:save` / `npm run sync:load`) 추가

---

### 2. 맥북에서 바로 시작하는 방법 (최초 1회)

맥북 터미널(또는 맥북 Antigravity 터미널)에서 아래 3줄만 실행하시면 Node.js·Claude CLI 확인부터 서버 기동, 브라우저 오픈(`http://localhost:7777`)까지 한 번에 끝납니다:

```bash
git clone https://github.com/Mada51/my_company.git
cd my_company
sh setup-mac.sh
```
*(비공개 저장소이므로 맥북에 GitHub 로그인이 안 되어 있다면 `gh auth login` 후 `gh repo clone Mada51/my_company`로 받으시면 가장 편합니다. Claude 로그인이 안 되어 있다면 터미널에서 `claude` 한 번 실행해 로그인해 주세요.)*

이후부터는 맥북 Finder에서 **`start-mac.command`**를 더블클릭하거나 터미널에서 `./start.sh`만 실행하시면 됩니다!

---

### 3. 윈도우 PC ↔ 맥북 오가며 작업 이어하기

- **작업 끝낼 때 (현재 기기에서 저장·업로드)**:
  ```bash
  npm run sync:save
  ```
- **다른 기기 켰을 때 (최신 코드·진화 기억 받아서 바로 재개)**:
  ```bash
  npm run sync:load
  ```

---

## 🙋‍♂️ 질문 #23 (2026. 11. 13. 13시 30분 33초)

맥북의 안티그래비티에서 이 세션을 보면서 작업 하고 싶은거야.

### 🤖 Antigravity 답변 (2026. 11. 13. 13시 34분 7초)

아하! **Antigravity의 이 대화 세션 자체**를 맥북 Antigravity에서도 그대로 보면서 이어가시려는 거였군요!

Antigravity의 기본 채팅 목록은 클라우드 동기화가 아닌 **각 PC 내부(`~/.gemini/antigravity/`)에 로컬 저장**되기 때문에, 맥북에서 로그인만 해서는 좌측 채팅 목록에 자동 동기화되지 않습니다.

그래서 **맥북 Antigravity에서 프로젝트만 열면 이 세션 전문을 그대로 읽고 100% 똑같은 기억으로 이어서 대화할 수 있도록** 방금 자동 인계 시스템을 세팅해 GitHub(`5c0f8c0`)에 올려두었습니다!

---

### 1. 방금 세팅해 둔 3가지
1. **지금 이 세션(54턴 전문) + 아키텍처 다이어그램 세션 마크다운 추출 완료**
   - 현재 대화 전문: [latest-session.md](../../.agents/sessions/latest-session.md) ([session-e03a06a9.md](../../.agents/sessions/session-e03a06a9.md))
   - 어제 그리셨던 아키텍처·시퀀스 다이어그램 세션 & HTML 원본: [session-a7417dd7.md](../../.agents/sessions/session-a7417dd7.md), [architecture_diagram.html](../../.agents/sessions/artifacts/a7417dd7/architecture_diagram.html), [sequence_diagram.html](../../.agents/sessions/artifacts/a7417dd7/sequence_diagram.html)
   - *(문서 안의 윈도우 경로 `e:/...` 링크도 맥북에서 클릭하면 바로 열리도록 상대 경로로 자동 변환해 두었습니다.)*
2. **Antigravity 자동 기억 파일 ([GEMINI.md](../../GEMINI.md)) 생성**
   - Antigravity가 프로젝트 폴더를 열 때 모든 새 대화에 자동으로 읽는 공식 규칙 파일입니다. 맥북에서 새 채팅을 열어도 지금까지 만든 `v0.7.0` 구조, RSI 엔진, GCP/Pro 모델 논의 맥락을 자동으로 알고 시작합니다.
3. **`npm run sync:save` 실행 시 대화록 자동 백업 ([export-session.js](../../tools/export-session.js))**
   - 앞으로 윈도우든 맥북이든 작업 끝날 때 `npm run sync:save`만 치면, **그 기기의 Antigravity 대화 내역까지 `.agents/sessions/latest-session.md`로 자동 추출해서 GitHub에 같이 올려줍니다.**

---

### 2. 맥북 Antigravity에서 바로 보며 이어가는 법

1. 맥북에서 저장소를 클론하고 **Antigravity**로 `my_company` 폴더를 엽니다:
   ```bash
   gh repo clone Mada51/my_company
   ```
2. **이전 대화 눈으로 보면서 작업하기**:
   - 좌측 파일 트리에서 `.agents/sessions/latest-session.md`를 열고 **`Cmd + Shift + V`**(마크다운 미리보기)를 누르면 지금 나눈 모든 질문·답변을 깔끔하게 보실 수 있습니다.
3. **맥북 Antigravity 채팅창에서 바로 이어가기**:
   - 새 대화를 열고 아래 한 줄만 입력하시면 이 세션을 그대로 이어받습니다:
     ```text
     @.agents/sessions/latest-session.md 이어서 작업하자
     ```

> 💡 **추가 팁 (나중에 GCP VM을 띄우신 뒤)**:
> 나중에 GCP VM에 코드를 올리신 뒤에는 윈도우와 맥북의 Antigravity 모두 **Remote-SSH로 같은 GCP VM에 접속**해서 쓰시면 동기화 명령조차 필요 없이 아예 하나의 원격 작업실을 두 기기에서 공유하실 수도 있습니다!

---

## 🙋‍♂️ 질문 #24 (2026. 11. 20. 9시 34분 46초)

여기 까지는 모두 푸시했어?
