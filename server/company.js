'use strict';

/**
 * 사내 에이전트 오케스트레이션 엔진 (server/company.js)
 * - 프로젝트(P-xxxx) 및 업무(T-xxxx) 관리
 * - 역할별 Claude Code 헤드리스 실행 및 MOCK 모드 시뮬레이션
 * - @역할 빠른 작업(Quick Mode), @이름 사적 대화(Casual Chat), 일반 총괄 지시 구분
 * - 긴급(Urgent) 중단 시 진행 중이던 작업을 뒤에 다시 줄 세워(re-queue) 유실 방지
 * - 오브젝트 상호작용 대사 풀(종류별 10~14개, 테이블 수다 16세트, 중복 방지 셔플백)
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { checkGitCommand } = require('./git-policy');
const { syncRoleEnvironment } = require('./setup');
const { RSIEngine } = require('./rsi');
const {
  STAFF_COLORS,
  CHARACTER_SPRITES,
  HIREABLE_TEMPLATES,
  normalizeStaffList,
  validateStaffUpdate
} = require('./staff');

// 오브젝트 상호작용 대사 풀 (20대 한국인 직장인 말투, 영어 번역투 배제, 유행어는 문장당 최대 1개)
const OBJECT_LINES = {
  printer: [
    '복사기랑 기싸움 중 ㅋㅋ',
    '토너 없음? 헐 누가 다 씀?',
    '용지 걸림 실화냐... 오늘 운세 레전드네',
    '따끈따끈한 인쇄 종이 냄새 은근 좋음',
    '양면 인쇄 눌렀는데 단면으로 나왔네 아차차',
    '회의 자료 뽑는 중인데 왜 이렇게 느리지',
    '흑백으로 뽑아야 하는데 컬러로 뽑을 뻔!',
    '복사기 앞이 제일 마음 평화로운 곳임',
    '종이 한 장 남았길래 채워 넣었음, 칭찬해 줘요',
    '누가 출력물 안 가져갔네, 주인 찾아드립니다~',
    '스캔 뜨는 소리 웅장하다 웅장해',
    '인쇄 대기열 1건 남았음! 곧 끝남'
  ],
  vending: [
    '싸갈 내 돈 또 먹었네',
    '음료수 내돈내산, 플렉스!',
    '제로콜라 품절 실화? 킹받네',
    '오늘은 이온음료 각이다',
    '달달한 캔커피 하나로 오후 버텨보자고',
    '자판기 버튼 누를 때 그 손맛이 있음',
    '탄산수 마시고 정신 바짝 차려야지',
    '차가운 음료 뽑았는데 미지근하네... 왜 이래',
    '동전 넣는 소리만 들어도 설렌다',
    '비타민 음료 충전 완료! 다시 달려볼까',
    '밀크티 남아있네! 오늘 럭키비키잖아',
    '식후 음료는 국룰이지'
  ],
  bookshelf: [
    '지적 허영심 채우는 중',
    '오, 이 아키텍처 책 목차만 봐도 든든하네',
    '클린 코드 다시 펼쳐봤는데 볼 때마다 새로움',
    '누가 책장 정리 깔끔하게 해뒀네, 편안~',
    '가끔은 모니터 말고 종이책 활자가 읽고 싶음',
    '이 레거시 리팩터링 책 지금 딱 필요한 내용인데?',
    '표지 예쁜 디자인 북 구경 중, 영감 충전!',
    '두꺼운 기술 서적은 베개로만 쓰는 거 아니었나요 ㅋㅋ',
    '트러블슈팅 사례집 읽는데 남 일 같지 않네',
    '오늘 퇴근 전에 한 챕터만 읽고 가야지',
    '책갈피 꽂힌 데부터 마저 읽는 중',
    '자료실 공기가 차분해서 집중 잘 됨'
  ],
  coffee: [
    '아아 수혈 시급함, 혈중 카페인 농도 떨어짐',
    '원두 향기 솔솔 나는 거 보니까 살 것 같다',
    '오늘은 디카페인으로 위장 보호 모드로 감',
    '샷 추가 2번 넣었더니 눈이 번쩍 뜨임',
    '라떼 거품 예쁘게 올라왔네, 기분 좋아졌어',
    '머신 물통 비었길래 가득 채워놨음!',
    '따뜻한 아메리카노 한 모금에 피로가 싹 풀림',
    '커피 내리는 30초가 하루 중 제일 고요함',
    '얼음 가득 채워서 아이스 커피 제조 완료',
    '원두 뭐 쓰는지 몰라도 산미 딱 적당하네'
  ],
  water: [
    '물 하루 2리터 마시기 챌린지 진행 중!',
    '냉수 한 컵 원샷했더니 머리까지 시원함',
    '미지근한 물이 몸에 좋대서 온수 섞어 마심',
    '종이컵 대신 텀블러 챙겨왔음, 환경 지킴이!',
    '목 축이고 다시 키보드 두드리러 갑니다',
    '정수기 물통 갈아끼웠음, 오늘 운동 끝 ㅋㅋ',
    '생수 한 모금 마시면서 잠깐 스트레칭 중',
    '물 마시러 왔다가 멍 때리는 중...',
    '촉촉한 목 상태를 위해 수분 보충 완료',
    '시원한 물 마시니까 졸음이 확 달아나네'
  ],
  plant: [
    '초록초록한 잎사귀 보니까 눈의 피로가 풀림',
    '새순 조그맣게 올라온 거 발견! 귀엽다',
    '화분 흙이 말랐길래 물 조금 줬음',
    '사무실에 식물이 있으니까 분위기가 산다',
    '얘 이름은 오늘부터 초록이로 정했음',
    '모니터만 보다가 화분 보면 시력 좋아지는 기분',
    '광합성 잘 되라고 잎사귀 먼지 닦아주는 중',
    '무럭무럭 자라라~ 우리 사무실 마스코트',
    '식물도 이렇게 열심히 자라는데 나도 힘내야지',
    '화분 옆자리가 공기가 제일 상쾌한 듯'
  ],
  sofa: [
    '소파 쿠션감 미쳤다, 눕는 순간 기절 각',
    '딱 3분만 등 기대고 허리 펴는 중',
    '여기가 바로 사무실 내 퍼스트 클래스 좌석임',
    '푹신한 소파에 앉으니까 아이디어가 샘솟네',
    '잠깐 눈 감고 마인드 컨트롤 중입니다',
    '쿠션 정리 각 잡아서 해놨음, 뿌듯!',
    '소파에 앉아서 천장 보면 생각이 정리됨',
    '점심 먹고 여기서 쉬면 극락일 듯',
    '잠깐 쉬었으니 다시 풀파워로 일하러 가볼까',
    '다리 쭉 뻗고 앉아있으니 피로가 녹는다'
  ]
};

// 테이블 2인 수다 16세트 (각 6줄)
const TABLE_CHATS = [
  [
    '오늘 점심 메뉴 뭐 먹을지 정함?',
    '김치찌개랑 돈가스 중에 엄청 고민 중임',
    '비도 오는데 얼큰한 국물 어때요?',
    '헐 대박, 방금 딱 김치찌개 쪽으로 마음 기울었음',
    '계란말이 추가해서 시키면 완벽할 듯',
    '오케이 가보자고! 이따 12시에 바로 출발해요'
  ],
  [
    '요즘 키보드 타건감 좋은 거 추천 좀 해줘요',
    'TMI인데 저 저소음 적축으로 바꿨더니 손목이 편함',
    '오 소리 조용해서 사무실에서 쓰기 딱이겠네요',
    '맞음, 도각도각 소리 나서 타이핑할 맛 남',
    '다음 달 월급 타면 저도 장비 기변해야겠음',
    '한번 써보실래요? 자리 가서 쳐봐도 됨!'
  ],
  [
    '어제 본 드라마 결말 봤음? 진짜 충격적임',
    '아직 안 봤는데 스포하면 진짜 킹받는데요?',
    '입 무거운 사람이라 스포는 절대 안 함 ㅋㅋ',
    '주말에 몰아서 정주행할 예정이니 기다려 주셈',
    '팝콘 필수임, 후반부 전개 속도 장난 아님',
    '오늘 칼퇴하고 1화부터 바로 달린다!'
  ],
  [
    '커피 오늘 벌써 두 잔째인데 또 마시고 싶음',
    '카페인 과다 섭취 아님? 이러다 밤에 눈 말똥말똥함',
    '그래서 오후에는 캐모마일 티로 갈아탔음',
    '오 현명한 선택이네, 저도 허브티 하나 우릴까 봐요',
    '탕비실 서랍에 페퍼민트 티백도 새로 채워놨음',
    '센스 레전드네, 지금 바로 타러 갑니다'
  ],
  [
    '주말에 날씨가 그렇게 좋다던데 계획 있음?',
    '한강 가서 돗자리 펴고 치킨 먹을까 생각 중!',
    '바람 살랑살랑 불 때 한강 라면 먹으면 극락이지',
    'TMI인데 한강 라면은 스프 먼저 넣어야 맛있음',
    '듣기만 해도 벌써 금요일 저녁 같은 기분임',
    '남은 주간 업무 깔끔하게 끝내고 주말 즐기자고요'
  ],
  [
    '요즘 거북목 교정 스트레칭 매일 따라 하는 중임',
    '모니터 보다 보면 어느새 목이 앞으로 마중 나가 있음',
    '기지개 한번 쭉 펴면 어깨 결리는 게 훨씬 덜함',
    '모니터 받침대 높이를 한 단계 올리는 것도 추천함',
    '오 그 생각 못 했네, 이따 자리 가서 조절해 봐야지',
    '건강 챙기면서 일하는 게 제일 중요하죠!'
  ],
  [
    '이번 프로젝트 폴더 구조 깔끔하게 정리된 거 봤음?',
    '봤음! 산출물이 프로젝트별로 묶여서 찾기 편하더라',
    '예전엔 파일 찾느라 스크롤 한참 내렸는데 대만족임',
    '역시 도구가 좋아지면 일하는 속도가 확 빨라짐',
    '메신저 범위 필터도 생겨서 필요한 쪽지만 골라봄',
    '이 기세로 오늘 할당량 후딱 끝내버립시다!'
  ],
  [
    '퇴근하고 운동 다니는 거 아직도 꾸준히 감?',
    '일주일에 세 번은 무조건 가려고 노력 중임',
    '체력 관리 진짜 대단하네, 저는 집 가면 눕기 바쁨',
    '처음 2주만 버티면 습관 돼서 안 가면 찝찝해짐',
    '이번 달부터 저도 저녁 산책 30분씩 시작해 볼까 봐요',
    '작게 시작하는 게 최고임! 오늘부터 화이팅'
  ],
  [
    '탕비실 간식 통에 초코칩 쿠키 새로 들어왔던데요?',
    '헐 대박, 당 떨어질 때 먹으려고 아껴둔 건데!',
    '이미 하나 먹어봤는데 바삭하고 완전 맛있음',
    '아메리카노랑 같이 먹으면 단쓴 조합 끝판왕이겠네',
    '인기 많아서 오후 늦게 오면 다 팔리고 없을 듯',
    '지금 하나씩 챙겨서 자리로 복귀하시죠 ㅋㅋ'
  ],
  [
    '코드 짜다가 변수명 짓는 게 세상에서 제일 어렵지 않음?',
    '공감 100%임, 함수 이름 고민하다 5분 지나감',
    '너무 길면 읽기 힘들고 너무 짧으면 뜻을 모르고...',
    '결국 돌고 돌아 가장 직관적인 단어가 최고더라고요',
    '팀 규칙 맞춰서 일관성 있게 짓는 게 핵심인 듯',
    '다음 코드 리뷰 때도 네이밍 센스 기대하겠음!'
  ],
  [
    '오늘 출근길 지하철 사람 진짜 많아서 힘들었음',
    '맞음, 환승 구간에서 거의 떠밀려 걸어왔잖아요',
    '그럴 때 노이즈 캔슬링 이어폰 끼면 그나마 평화로움',
    '출근길 플레이리스트 신나는 곡으로 채우는 것도 방법임',
    '내일은 10분만 일찍 나와서 여유 있게 와야겠음',
    '오늘 아침 고생했으니 오후엔 설렁설렁 힘내보자고요'
  ],
  [
    '책상 위에 미니 가습기 하나 둘까 고민 중임',
    '환절기라 사무실 공기가 살짝 건조하긴 하죠',
    '무소음 가습기 쓰면 눈도 덜 뻑뻑하고 좋더라',
    '무드등 기능 있는 걸로 사면 책상 분위기도 살아남',
    '오 그거 괜찮네, 오늘 저녁에 쇼핑몰 검색해 봐야지',
    '좋은 제품 찾으면 링크 공유 부탁함!'
  ],
  [
    '방금 복사기 앞에서 마주쳤을 때 왜 그렇게 심각했음?',
    '아 ㅋㅋ 양면 인쇄 방향 거꾸로 넣어서 다시 뽑느라',
    '위아래 뒤집혀서 나오는 거 누구나 한 번쯤 겪는 일임',
    '덕분에 이면지 부자 됐음, 메모지로 쓰려고요',
    '실수 한 번 했으니 오늘 남은 일은 술술 풀릴 거임',
    '긍정 회로 돌려주셔서 감사함, 다시 달려볼게요!'
  ],
  [
    '요즘 단축키 새로 외워서 쓰는데 손이 엄청 빨라졌음',
    '단축키 마스터하면 마우스 잡을 일이 거의 없죠',
    '파일 검색이랑 다중 커서 편집이 제일 꿀기능인 듯',
    'TMI인데 단축키 스티커 모니터 옆에 붙여두면 금방 외움',
    '오 꿀팁 감사! 저도 자주 쓰는 거 5개만 외워야겠음',
    '칼퇴를 부르는 생산성 팁 언제든 환영입니다'
  ],
  [
    '우리 사무실 바닥 원목 톤으로 바뀌니까 훨씬 밝아 보임',
    '맞음, 회의실 카펫이랑 구분돼서 공간감도 딱 좋음',
    '가운데 책상 4개가 모여 있으니까 쪽지 주고받기도 편함',
    '동선이 안 막혀서 돌아다닐 때 쾌적하더라고요',
    '쾌적한 오피스에서 오늘도 레전드 결과물 뽑아봅시다',
    '오케이 가보자고! 자리로 돌아가서 마무리할게요'
  ],
  [
    '오늘 저녁 메뉴 추천받습니다, 집 밥 vs 배달?',
    '오늘 같은 날은 집에 가서 된장찌개 보글보글 끓이는 거 추천',
    '와 따뜻하게 밥 한 공기 뚝딱하면 피로 다 풀리겠네',
    '두부랑 애호박 듬뿍 넣으면 배달 음식 부럽지 않음',
    '마트 들러서 두부 한 모 사 들고 퇴근해야겠음',
    '저녁 메뉴 정했으니 퇴근 시간만 기다립니다!'
  ]
];

const ROOM_NAMES = {
  leader: '총관리더실',
  meeting: '회의실',
  main: '메인 사무실',
  break: '탕비실',
  archive: '자료실'
};

// 가격 추정표 (1M 토큰당 USD)
const MODEL_PRICING = {
  opus: { in: 15, out: 75 },
  sonnet: { in: 3, out: 15 },
  haiku: { in: 0.8, out: 4 }
};

class Company extends EventEmitter {
  constructor(rootDir, options = {}) {
    super();
    this.rootDir = rootDir;
    this.mode = options.mode === 'mock' ? 'mock' : 'live';
    this.configPath = path.join(rootDir, 'config.json');
    this.localConfigPath = path.join(rootDir, 'config.local.json');
    this.dataDir = path.join(rootDir, 'data', this.mode);
    this.stateFile = path.join(this.dataDir, 'state.json');
    this.eventsFile = path.join(this.dataDir, 'events.jsonl');
    this.sharedDir = path.join(rootDir, 'shared');

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.sharedDir, { recursive: true });

    this.config = this._loadMergedConfig();
    syncRoleEnvironment(this.rootDir, this.config);

    this.state = this._loadState();
    this._ensureProject();

    // 런타임 상태 (직원별 현재 동작, 큐, 자식 프로세스, 말풍선, 오브젝트 점유 등)
    this.runtime = {
      staff: {},
      queues: {},
      procs: {},
      busyObjects: {},
      lineBags: {},
      tableBag: [],
      clockPopupUntil: 0,
      gitWarning: null
    };

    this._initRuntimeStaff();
    this.rsi = new RSIEngine(this);
  }

  _loadMergedConfig() {
    let base = {};
    let local = {};
    try {
      base = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
    } catch {}
    try {
      if (fs.existsSync(this.localConfigPath)) {
        local = JSON.parse(fs.readFileSync(this.localConfigPath, 'utf8'));
      }
    } catch {}

    const merged = {
      port: 7777,
      companyName: 'Mada AI Agent Company',
      ceoName: '조이',
      projectPath: '',
      claudeBin: 'claude',
      chatModel: 'haiku',
      funLLM: true,
      maxSteps: 30,
      quickMaxSteps: 15,
      maxRetries: 3,
      idleToBreakSec: 25,
      bubbleSpeed: 'normal',
      messengerCollapsed: false,
      defaultZoom: 1,
      activeAccountId: 'default',
      ...base,
      ...local,
      models: {
        pm: 'sonnet',
        analyst: 'sonnet',
        reviewer: 'sonnet',
        developer: 'sonnet',
        tester: 'sonnet',
        designer: 'sonnet',
        ...(base.models || {}),
        ...(local.models || {})
      }
    };

    // 구버전 config.local.json에 예전 이름(소피아/제임스/분석)이나 과도한 'ㄹㅇ' 말투가 남아있으면 최신 기본값으로 보정
    const rawStaff = local.staff || base.staff;
    merged.staff = normalizeStaffList(rawStaff).map((s) => {
      if (s.id === 'analyst') {
        if (s.roleName === '분석') s.roleName = '기획';
        if (s.habit && s.habit.includes('ㄹㅇ')) {
          s.habit = '꼼꼼하고 분석적임. "TMI인데"로 말을 꺼내는 버릇이 있음.';
        }
      }
      return s;
    });

    return merged;
  }

  saveLocalConfig(patch) {
    let local = {};
    try {
      if (fs.existsSync(this.localConfigPath)) {
        local = JSON.parse(fs.readFileSync(this.localConfigPath, 'utf8'));
      }
    } catch {}

    const updatedLocal = {
      ...local,
      ...patch
    };
    if (patch.models) {
      updatedLocal.models = { ...(local.models || {}), ...patch.models };
    }

    const tmp = this.localConfigPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(updatedLocal, null, 2), 'utf8');
    fs.renameSync(tmp, this.localConfigPath);

    this.config = this._loadMergedConfig();
    syncRoleEnvironment(this.rootDir, this.config);
    this._initRuntimeStaff();
    this._broadcast('config', this.getPublicConfig());
    this._broadcast('state', this.getSnapshot());
    return this.config;
  }

  getPublicConfig() {
    const { accounts, ...rest } = this.config;
    return {
      ...rest,
      ceoTitle: `${this.config.ceoName || '조이'}님`,
      palettes: {
        colors: STAFF_COLORS,
        sprites: CHARACTER_SPRITES,
        hireable: HIREABLE_TEMPLATES
      }
    };
  }

  _loadState() {
    const defaultState = {
      activeProjectId: 'P-0001',
      projectSeq: 1,
      taskSeq: 0,
      msgSeq: 0,
      projects: [
        {
          id: 'P-0001',
          name: '기본 프로젝트',
          refPath: this.config.projectPath || '',
          outputDir: 'shared/P-0001',
          createdAt: new Date().toISOString(),
          deleted: false
        }
      ],
      tasks: [],
      messages: [],
      sessions: {
        work: {},
        chat: {}
      },
      usage: {}
    };

    try {
      if (fs.existsSync(this.stateFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
        return {
          ...defaultState,
          ...parsed,
          sessions: {
            work: { ...((parsed.sessions && parsed.sessions.work) || {}) },
            chat: { ...((parsed.sessions && parsed.sessions.chat) || {}) }
          }
        };
      }
    } catch {}
    return defaultState;
  }

  _saveState() {
    try {
      if (this.state.messages.length > 500) {
        this.state.messages = this.state.messages.slice(-500);
      }
      const tmp = this.stateFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, this.stateFile);
    } catch (e) {
      console.error('[state save error]', e.message);
    }
  }

  _appendEvent(evt) {
    try {
      fs.appendFileSync(this.eventsFile, JSON.stringify(evt) + '\n', 'utf8');
    } catch {}
  }

  _initRuntimeStaff() {
    const deskSlots = {
      pm: { room: 'leader', x: 5, y: 4, dir: 'down' },
      analyst: { room: 'main', x: 11, y: 11, dir: 'down' },
      reviewer: { room: 'main', x: 15, y: 11, dir: 'down' },
      developer: { room: 'main', x: 11, y: 14, dir: 'up' },
      tester: { room: 'main', x: 15, y: 14, dir: 'up' },
      designer: { room: 'main', x: 7, y: 12, dir: 'right' }
    };

    for (const s of this.config.staff) {
      const prev = this.runtime.staff[s.id] || {};
      const home = deskSlots[s.id] || { room: 'main', x: 9, y: 13, dir: 'down' };
      this.runtime.staff[s.id] = {
        id: s.id,
        roleName: s.roleName,
        name: s.name,
        gender: s.gender,
        sprite: s.sprite,
        color: s.color,
        colorName: s.colorName,
        habit: s.habit,
        active: s.active !== false,
        vacation: !!s.vacation,
        core: s.core !== false,
        status: s.vacation ? 'vacation' : (prev.status || 'idle'),
        statusText: s.vacation ? '휴가 중' : (prev.statusText || '대기 중'),
        room: prev.room || home.room,
        homeX: home.x,
        homeY: home.y,
        x: prev.x !== undefined ? prev.x : home.x,
        y: prev.y !== undefined ? prev.y : home.y,
        targetX: prev.targetX !== undefined ? prev.targetX : home.x,
        targetY: prev.targetY !== undefined ? prev.targetY : home.y,
        taskId: prev.taskId || null,
        startedAt: prev.startedAt || null,
        lastActiveAt: prev.lastActiveAt || Date.now(),
        recentTools: prev.recentTools || [],
        activities: prev.activities || [],
        bubble: prev.bubble || null,
        flameUntil: prev.flameUntil || 0,
        toolBurstTimes: prev.toolBurstTimes || []
      };
      if (!this.runtime.queues[s.id]) {
        this.runtime.queues[s.id] = [];
      }
    }
  }

  _broadcast(event, data) {
    this.emit('sse', { event, data });
  }

  // 오늘 날짜 키 (YYYY-MM-DD)
  _todayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  _recordUsage(roleId, modelName, inputTokens, outputTokens) {
    const key = this._todayKey();
    if (!this.state.usage[key]) {
      this.state.usage[key] = {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        runs: 0,
        byRole: {}
      };
    }
    const day = this.state.usage[key];
    const tier = String(modelName || 'sonnet').toLowerCase().includes('opus')
      ? 'opus'
      : String(modelName || 'sonnet').toLowerCase().includes('haiku')
      ? 'haiku'
      : 'sonnet';
    const price = MODEL_PRICING[tier] || MODEL_PRICING.sonnet;
    const cost = (inputTokens / 1_000_000) * price.in + (outputTokens / 1_000_000) * price.out;

    day.inputTokens += inputTokens;
    day.outputTokens += outputTokens;
    day.totalTokens += inputTokens + outputTokens;
    day.costUsd = Number((day.costUsd + cost).toFixed(6));
    day.runs += 1;

    if (!day.byRole[roleId]) {
      day.byRole[roleId] = { tokens: 0, costUsd: 0, runs: 0 };
    }
    day.byRole[roleId].tokens += inputTokens + outputTokens;
    day.byRole[roleId].costUsd = Number((day.byRole[roleId].costUsd + cost).toFixed(6));
    day.byRole[roleId].runs += 1;
    this._saveState();
    return cost;
  }

  getUsageSummary() {
    const key = this._todayKey();
    const today = this.state.usage[key] || {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      runs: 0,
      byRole: {}
    };
    return {
      date: key,
      ...today
    };
  }

  // 프로젝트 관리 (P-0001, P-0002, ...)
  liveProjects() {
    return (this.state.projects || []).filter((p) => !p.deleted);
  }

  activeProject() {
    const live = this.liveProjects();
    let proj = live.find((p) => p.id === this.state.activeProjectId);
    if (!proj && live.length > 0) {
      proj = live[0];
      this.state.activeProjectId = proj.id;
    }
    return proj || null;
  }

  _ensureProject() {
    let proj = this.activeProject();
    if (!proj) {
      proj = this._createProject({
        name: '기본 프로젝트',
        refPath: this.config.projectPath || ''
      });
    }
    const outAbs = path.join(this.rootDir, proj.outputDir || `shared/${proj.id}`);
    fs.mkdirSync(outAbs, { recursive: true });
    return proj;
  }

  _createProject({ name, refPath }) {
    const seq = (this.state.projectSeq || this.state.projects.length || 0) + 1;
    this.state.projectSeq = seq;
    const id = `P-${String(seq).padStart(4, '0')}`;
    const proj = {
      id,
      name: (name || `프로젝트 ${seq}`).trim(),
      refPath: (refPath !== undefined ? refPath : (this.config.projectPath || '')).trim(),
      outputDir: `shared/${id}`,
      createdAt: new Date().toISOString(),
      deleted: false
    };
    fs.mkdirSync(path.join(this.rootDir, proj.outputDir), { recursive: true });
    this.state.projects.push(proj);
    this.state.activeProjectId = id;
    this._saveState();
    this._broadcast('state', this.getSnapshot());
    return proj;
  }

  selectProject(projectId) {
    const proj = this.liveProjects().find((p) => p.id === projectId);
    if (!proj) throw new Error('해당 프로젝트를 찾을 수 없음.');
    this.state.activeProjectId = proj.id;
    this._saveState();
    this._broadcast('state', this.getSnapshot());
    return proj;
  }

  updateProject(projectId, { name, refPath }) {
    const proj = (this.state.projects || []).find((p) => p.id === projectId && !p.deleted);
    if (!proj) throw new Error('해당 프로젝트를 찾을 수 없음.');
    if (name !== undefined && String(name).trim()) proj.name = String(name).trim();
    if (refPath !== undefined) proj.refPath = String(refPath).trim();
    this._saveState();
    this._broadcast('state', this.getSnapshot());
    return proj;
  }

  deleteProject(projectId) {
    const proj = (this.state.projects || []).find((p) => p.id === projectId && !p.deleted);
    if (!proj) throw new Error('해당 프로젝트를 찾을 수 없음.');

    // 진행 중 업무 취소
    let cancelledCount = 0;
    for (const t of this.state.tasks) {
      if (t.projectId === projectId) {
        t.projectDeleted = true;
        if (['running', 'waiting_approval', 'meeting'].includes(t.status)) {
          t.status = 'cancelled';
          t.updatedAt = new Date().toISOString();
          cancelledCount++;
        }
      }
    }
    if (cancelledCount > 0) {
      this.stopAllWork('프로젝트 삭제로 인한 진행 중 업무 취소');
    }

    proj.deleted = true;
    proj.deletedAt = new Date().toISOString();

    // 남은 프로젝트가 없으면 기본 프로젝트 자동 생성
    const remaining = this.liveProjects();
    if (remaining.length === 0) {
      this._createProject({ name: '기본 프로젝트', refPath: this.config.projectPath || '' });
    } else if (this.state.activeProjectId === projectId) {
      this.state.activeProjectId = remaining[0].id;
    }

    this._saveState();
    this._broadcast('state', this.getSnapshot());
    return { deletedId: projectId, cancelledCount, activeProjectId: this.state.activeProjectId };
  }

  // 업무(Task) 조회 및 생성
  activeTask() {
    const projId = this.state.activeProjectId;
    const running = [...this.state.tasks]
      .reverse()
      .find((t) => t.projectId === projId && ['running', 'waiting_approval', 'meeting'].includes(t.status));
    if (running) return running;
    return null;
  }

  _createTask(rawText, proj) {
    const p = proj || this._ensureProject();
    const seq = (this.state.taskSeq || this.state.tasks.length || 0) + 1;
    this.state.taskSeq = seq;
    const id = `T-${String(seq).padStart(4, '0')}`;
    const cleanTitle = String(rawText || '새 업무').replace(/\s+/g, ' ').trim().slice(0, 60);
    const task = {
      id,
      projectId: p.id,
      projectName: p.name,
      title: cleanTitle,
      instruction: rawText,
      status: 'meeting',
      workflowType: this._classifyTaskType(rawText),
      retries: 0,
      maxRetries: Number(this.config.maxRetries ?? 3),
      approval: null,
      finalReport: null,
      outputDir: `shared/${p.id}/${id}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    fs.mkdirSync(path.join(this.rootDir, task.outputDir), { recursive: true });
    this.state.tasks.push(task);
    this._saveState();
    return task;
  }

  _classifyTaskType(text) {
    const s = String(text || '').toLowerCase();
    // 조사, 분석, 정리 업무인지 판별
    if (/(정리|분석|조사|알려줘|설명|리포트|보고서|파악|원인|시나리오|비교|확인해)/.test(s) && !/(수정|고쳐|바꿔|추가해|구현|삭제해|개발|리팩터)/.test(s)) {
      return 'analysis_only';
    }
    // 위험하거나 큰 코드 수정인지 판별
    if (/(아키텍처|전체|전면|이중화|보안|인증|마이그레이션|리팩터링|다중|시스템)/.test(s)) {
      return 'full_code';
    }
    return 'simple_code';
  }

  // 쪽지(사내 메신저 메시지) 기록
  _recordMessage({ from, to, type = 'memo', task = null, projectId = null, text = '', files = [] }) {
    const seq = (this.state.msgSeq || this.state.messages.length || 0) + 1;
    this.state.msgSeq = seq;
    let resolvedProjId = projectId;
    if (!resolvedProjId && task) {
      const foundTask = this.state.tasks.find((t) => t.id === task);
      if (foundTask) resolvedProjId = foundTask.projectId;
    }
    if (!resolvedProjId && type !== 'chat') {
      resolvedProjId = this.state.activeProjectId || null;
    }

    const now = new Date();
    const msg = {
      id: `M-${String(seq).padStart(5, '0')}`,
      from,
      to,
      type, // request | report | memo | chat | quick | approve
      task: task || null,
      projectId: type === 'chat' ? null : resolvedProjId,
      text: String(text || '').trim(),
      files: Array.isArray(files) ? files : [],
      date: this._todayKey(),
      createdAt: now.toISOString()
    };

    this.state.messages.push(msg);
    this._saveState();
    this._appendEvent({ kind: 'message', ...msg });
    this._broadcast('message', msg);
    return msg;
  }

  _recordActivity(roleId, summary, detail = '') {
    const st = this.runtime.staff[roleId];
    const now = new Date().toISOString();
    const item = {
      roleId,
      summary,
      detail,
      createdAt: now,
      date: this._todayKey()
    };
    if (st) {
      st.lastActiveAt = Date.now();
      st.recentTools = [item, ...(st.recentTools || [])].slice(0, 5);
      st.activities = [item, ...(st.activities || [])].slice(0, 80);

      // 짧은 시간 내 다수 작업 시 불꽃 이펙트
      const nowMs = Date.now();
      st.toolBurstTimes = [...(st.toolBurstTimes || []).filter((t) => nowMs - t < 6000), nowMs];
      if (st.toolBurstTimes.length >= 3) {
        st.flameUntil = nowMs + 4500;
      }
    }
    this._appendEvent({ kind: 'activity', ...item });
    this._broadcast('activity', item);
  }

  _setBubble(roleId, text, kind = 'work', targetRoleId = null) {
    const st = this.runtime.staff[roleId];
    if (!st) return;
    const maxLen = kind === 'chat' ? 400 : 240;
    const clean = String(text || '').trim().slice(0, maxLen);
    if (!clean) return;

    // 줄 수에 비례해 충분한 시간 동안 유지 (work 기본 5초+, chat 기본 9초+)
    const lines = Math.ceil(clean.length / 22);
    const baseMs = kind === 'chat' ? 9000 : 5200;
    const extraMs = Math.max(0, lines - 2) * 1400;
    const durationMs = baseMs + extraMs;

    st.bubble = {
      id: 'b_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      text: clean,
      kind,
      targetRoleId,
      createdAt: Date.now(),
      expiresAt: Date.now() + durationMs
    };
    this._broadcast('bubble', { roleId, bubble: st.bubble, color: st.color });
  }

  // 멘션 파싱 (@역할 -> 업무/빠른작업, @이름 -> 사적 대화)
  _parseMentions(rawText) {
    const text = String(rawText || '').trim();
    const roleTargets = [];
    const chatTargets = [];
    const activeStaff = (this.config.staff || []).filter((s) => s.active !== false);

    const roleAliases = {
      총괄: 'pm',
      총괄관리: 'pm',
      pm: 'pm',
      기획: 'analyst',
      분석: 'analyst',
      analyst: 'analyst',
      개발검토: 'reviewer',
      검토: 'reviewer',
      reviewer: 'reviewer',
      개발: 'developer',
      개발담당: 'developer',
      developer: 'developer',
      테스트: 'tester',
      테스트담당: 'tester',
      tester: 'tester',
      디자인: 'designer',
      디자이너: 'designer',
      designer: 'designer'
    };

    const mentionRegex = /@([^\s@,!?]+)/g;
    let m;
    while ((m = mentionRegex.exec(text)) !== null) {
      const token = m[1].trim();
      const lower = token.toLowerCase();
      if (roleAliases[lower] || roleAliases[token]) {
        const rId = roleAliases[lower] || roleAliases[token];
        const exists = activeStaff.find((s) => s.id === rId);
        if (exists && !roleTargets.includes(rId)) roleTargets.push(rId);
        continue;
      }
      const byRoleName = activeStaff.find((s) => s.roleName === token);
      if (byRoleName) {
        if (!roleTargets.includes(byRoleName.id)) roleTargets.push(byRoleName.id);
        continue;
      }
      const byPersonName = activeStaff.find((s) => s.name === token);
      if (byPersonName) {
        if (!chatTargets.includes(byPersonName.id)) chatTargets.push(byPersonName.id);
      }
    }

    const body = text.replace(/@([^\s@,!?]+)\s*/g, '').trim();
    return {
      text,
      body: body || text,
      targets: roleTargets,
      chatTargets
    };
  }

  // 대표님 채팅 입력 처리
  handleChat({ text = '', files = [], urgent = false, newTask = false }) {
    const cleanText = String(text || '').trim() || (files && files.length ? '첨부 파일 확인 부탁함' : '');
    if (!cleanText) throw new Error('메시지를 입력해 주세요.');

    const parsed = this._parseMentions(cleanText);
    const { body, targets } = parsed;
    let { chatTargets } = parsed;

    // @이름(특히 @지화자 등)으로 멘션했더라도 내용이 명백한 업무 지시라면 사적 대화(잡담)로 빠지지 않고 실제 업무로 처리
    const isWorkInstruction = /(만들어|고쳐|수정|추가|삭제|구현|개발|분석|테스트|검토|디자인|바꿔|적용|작성|해줘|해\s*줘|해주세요|진행해|배포|빌드|오류|버그|개선|리팩|게임|화면|페이지|기능|코드|https?:\/\/)/i.test(body);
    if (chatTargets.length > 0 && targets.length === 0 && isWorkInstruction) {
      for (const cRole of chatTargets) {
        if (!targets.includes(cRole)) targets.push(cRole);
      }
      chatTargets = [];
    }

    // 1. 이름 멘션 (@나갑돌 등): 사적 대화 (업무 기억과 분리, 업무 새로 생성 안 함)
    if (chatTargets.length > 0 && targets.length === 0) {
      for (const cRole of chatTargets) {
        const m = this._recordMessage({
          from: 'user',
          to: cRole,
          type: 'chat',
          task: null,
          projectId: null,
          text: body || cleanText,
          files
        });
        this._deliver(cRole, { ...m, casual: true }, { urgent: false });
      }
      return { ok: true, mode: 'chat', targets: chatTargets };
    }

    // 이름 멘션이 함께 있으면 사적 대화도 전달
    for (const cRole of chatTargets) {
      const m = this._recordMessage({
        from: 'user',
        to: cRole,
        type: 'chat',
        task: null,
        projectId: null,
        text: body || cleanText,
        files
      });
      this._deliver(cRole, { ...m, casual: true }, { urgent: false });
    }

    // 2. 빠른 작업 (@기획, @개발검토, @개발, @테스트, @디자인 등 총괄 제외 특정 역할 직결 지시)
    // 빠른 작업도 선택된 프로젝트에 묶음 (참고 경로, 산출물 폴더 shared/<프로젝트ID>/quick/, 메신저 필터)
    const quick = targets.filter((t) => t !== 'pm');
    const qProj = quick.length ? this._ensureProject() : null;
    for (const t of quick) {
      const m = this._recordMessage({
        from: 'user',
        to: t,
        type: 'quick',
        task: null,
        projectId: qProj ? qProj.id : null,
        text: body || cleanText,
        files
      });
      this._deliver(t, { ...m, quick: true }, { urgent });
    }

    if (quick.length > 0 && !targets.includes('pm')) {
      return { ok: true, mode: 'quick', targets: quick, projectId: qProj ? qProj.id : null };
    }

    // 3. 총괄 지시 (멘션 없음 또는 @총괄)
    let task = this.activeTask();
    let created = false;
    // 항상 선택된 프로젝트 안에서 처리. '새 업무' 칩이 켜졌거나 진행 중 업무가 다른 프로젝트면 새 업무 생성.
    const proj = this._ensureProject();
    if (newTask || !task || task.projectId !== proj.id) {
      task = this._createTask(body || cleanText, proj);
      created = true;
    } else {
      task.updatedAt = new Date().toISOString();
      if (task.status === 'done' || task.status === 'cancelled') {
        task.status = 'running';
      }
    }

    const msg = this._recordMessage({
      from: 'user',
      to: 'pm',
      type: 'request',
      task: task.id,
      projectId: proj.id,
      text: body || cleanText,
      files
    });

    if (created) {
      this._gatherForMeeting(task);
    }

    this._deliver('pm', { ...msg, taskObj: task, isInitial: created }, { urgent });
    this._saveState();
    this._broadcast('state', this.getSnapshot());
    return { ok: true, mode: 'task', taskId: task.id, projectId: proj.id, created };
  }

  _gatherForMeeting(task) {
    const seats = [
      { x: 20, y: 4 },
      { x: 22, y: 4 },
      { x: 24, y: 4 },
      { x: 20, y: 6 },
      { x: 22, y: 6 },
      { x: 24, y: 6 }
    ];
    let idx = 0;
    for (const s of Object.values(this.runtime.staff)) {
      if (!s.active || s.vacation) continue;
      const seat = seats[idx % seats.length];
      idx++;
      s.room = 'meeting';
      s.targetX = seat.x;
      s.targetY = seat.y;
      s.status = 'meeting';
      s.statusText = `${task.id} 착수 회의`;
      s.taskId = task.id;
    }
    this._broadcast('meeting', { taskId: task.id, title: task.title });
    this._broadcast('state', this.getSnapshot());
  }

  // 작업 전달 및 큐 관리 (긴급 지시 시 진행 중 작업을 중단하고 긴급 지시 바로 뒤에 재큐잉)
  _deliver(roleId, job, { urgent = false } = {}) {
    const st = this.runtime.staff[roleId];
    if (!st || !st.active) return;
    if (st.vacation && !job.casual) {
      // 휴가 중이면 총괄에게 알림
      this._recordMessage({
        from: roleId,
        to: 'user',
        type: 'memo',
        task: job.task || null,
        projectId: job.projectId || null,
        text: `${st.roleName} ${st.name}님은 현재 휴가 중입니다.`
      });
      return;
    }

    if (!this.runtime.queues[roleId]) this.runtime.queues[roleId] = [];
    const q = this.runtime.queues[roleId];

    if (urgent) {
      const runningProc = this.runtime.procs[roleId];
      if (runningProc && runningProc.currentJob) {
        const interruptedJob = runningProc.currentJob;
        runningProc.interruptedByUrgent = true;
        if (runningProc.kill) runningProc.kill();
        // 중단된 작업이 유실되지 않도록 긴급 작업 바로 뒤에 다시 넣음
        q.unshift(interruptedJob);
      }
      q.unshift({ ...job, urgent: true });
      this._recordActivity(roleId, '긴급 지시 수신 (기존 작업 일시 중단 후 우선 처리)');
    } else {
      q.push(job);
    }

    this._broadcast('state', this.getSnapshot());
    this._drainQueue(roleId);
  }

  async _drainQueue(roleId) {
    if (this.runtime.procs[roleId]) return;
    const q = this.runtime.queues[roleId] || [];
    if (q.length === 0) {
      const st = this.runtime.staff[roleId];
      if (st && st.status !== 'waiting_approval' && !st.vacation) {
        st.status = 'idle';
        st.statusText = '대기 중';
        this._broadcast('state', this.getSnapshot());
      }
      return;
    }

    const job = q.shift();
    const st = this.runtime.staff[roleId];
    if (!st) return;

    // 자기 자리로 이동해 작업 시작
    if (!job.casual) {
      st.room = roleId === 'pm' ? 'leader' : 'main';
      st.targetX = st.homeX;
      st.targetY = st.homeY;
      st.status = 'thinking';
      st.statusText = job.quick ? '빠른 작업 분석 중' : `${job.task || ''} 생각 중`.trim();
      st.taskId = job.task || null;
      st.startedAt = Date.now();
    } else {
      st.status = 'chatting';
      st.statusText = '사적 대화 중';
    }
    this._broadcast('state', this.getSnapshot());

    try {
      if (this.mode === 'mock') {
        await this._executeMockJob(roleId, job);
      } else {
        await this._executeLiveJob(roleId, job);
      }
    } catch (err) {
      if (st) {
        st.status = 'error';
        st.statusText = `오류: ${err.message}`;
      }
      this._recordActivity(roleId, `실행 오류: ${err.message}`);
    } finally {
      delete this.runtime.procs[roleId];
      this._broadcast('state', this.getSnapshot());
      if ((this.runtime.queues[roleId] || []).length > 0) {
        setTimeout(() => this._drainQueue(roleId), 150);
      } else if (st && st.status !== 'waiting_approval' && st.status !== 'error' && !st.vacation) {
        st.status = 'idle';
        st.statusText = '대기 중';
        st.taskId = null;
        st.startedAt = null;
        st.lastActiveAt = Date.now();
        this._broadcast('state', this.getSnapshot());
      }
    }
  }

  _waitMockStep(roleId, job, ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve(true);
      }, ms);
      this.runtime.procs[roleId] = {
        currentJob: job,
        interruptedByUrgent: false,
        kill: () => {
          clearTimeout(timer);
          resolve(false);
        }
      };
    });
  }

  // MOCK 모드 시뮬레이션 (사적 대화, 빠른 작업, git 차단 테스트, 착수~승인~테스트재시도~최종보고 완벽 재현)
  async _executeMockJob(roleId, job) {
    const st = this.runtime.staff[roleId];
    const ceoTitle = `${this.config.ceoName || '조이'}님`;
    const text = String(job.text || '');

    // 1. 사적 대화 (@이름)
    if (job.casual) {
      const ok = await this._waitMockStep(roleId, job, 900);
      if (!ok) return;
      const reply = this._buildMockCasualReply(st, text, ceoTitle);
      this._setBubble(roleId, reply, 'chat');
      this._recordMessage({
        from: roleId,
        to: 'user',
        type: 'chat',
        task: null,
        projectId: null,
        text: reply
      });
      this._recordUsage(roleId, this.config.chatModel || 'haiku', 180, 95);
      return;
    }

    // Git 명령이 텍스트에 직접 언급된 경우 정책 시뮬레이션
    const gitMatch = text.match(/\b(git\s+[^\n;]+|gh\s+[^\n;]+)/i);
    if (gitMatch) {
      const candidateCmd = gitMatch[1].trim();
      const check = checkGitCommand(candidateCmd);
      if (!check.allowed) {
        this._recordActivity(roleId, `명령 차단됨: ${candidateCmd}`, check.reason);
        this.runtime.gitWarning = {
          roleId,
          roleName: st.roleName,
          name: st.name,
          command: candidateCmd,
          reason: check.reason,
          createdAt: new Date().toISOString()
        };
        this._broadcast('git-blocked', this.runtime.gitWarning);
        const warnReply = `${ceoTitle}, 요청하신 명령(\`${candidateCmd}\`)은 사내 보안 가드에 의해 차단되었습니다. (사유: ${check.reason})`;
        this._setBubble(roleId, warnReply, 'work');
        this._recordMessage({
          from: roleId,
          to: 'user',
          type: job.quick ? 'quick' : 'report',
          task: job.task || null,
          projectId: job.projectId || null,
          text: warnReply
        });
        return;
      } else {
        this._recordActivity(roleId, `Git 조회 실행 허용됨: ${candidateCmd}`);
      }
    }

    // 2. 빠른 작업 (@역할 직결 호출 - 업무 목록에 등록하지 않고 약 2~3초 만에 바로 결론 답변)
    if (job.quick) {
      st.status = 'working';
      st.statusText = '빠른 작업 수행 중';
      this._setBubble(roleId, `${st.roleName} 빠른 확인 중...`, 'work');
      this._recordActivity(roleId, `빠른 작업 시작: ${text.slice(0, 40)}`);
      const ok = await this._waitMockStep(roleId, job, 1600);
      if (!ok) return;

      const projId = job.projectId || this.state.activeProjectId;
      const quickDir = path.join(this.rootDir, 'shared', projId, 'quick');
      fs.mkdirSync(quickDir, { recursive: true });
      const outPath = path.join(quickDir, `${roleId}-quick.md`);
      const quickAnswer = this._buildMockQuickReply(st, text, ceoTitle, projId);
      fs.writeFileSync(outPath, `# ${st.roleName}(${st.name}) 빠른 작업 요약\n\n${quickAnswer}\n`, 'utf8');
      this._recordActivity(roleId, `산출물 저장: shared/${projId}/quick/${roleId}-quick.md`);

      this._setBubble(roleId, quickAnswer.split('\n')[0], 'work');
      this._recordMessage({
        from: roleId,
        to: 'user',
        type: 'quick',
        task: null,
        projectId: projId,
        text: quickAnswer
      });
      this._recordUsage(roleId, this.config.models[roleId] || 'sonnet', 420, 210);
      return;
    }

    // 3. 정규 업무 흐름 (총괄 중심 지시형)
    const task = this.state.tasks.find((t) => t.id === job.task) || this.activeTask();
    if (!task) return;
    task.status = 'running';
    const projId = task.projectId || this.state.activeProjectId;
    const taskOutDir = path.join(this.rootDir, 'shared', projId, task.id);
    fs.mkdirSync(taskOutDir, { recursive: true });

    if (roleId === 'pm') {
      await this._runMockPmStep(st, task, job, taskOutDir, ceoTitle);
    } else if (roleId === 'analyst') {
      await this._runMockAnalystStep(st, task, job, taskOutDir, ceoTitle);
    } else if (roleId === 'reviewer') {
      await this._runMockReviewerStep(st, task, job, taskOutDir, ceoTitle);
    } else if (roleId === 'developer') {
      await this._runMockDeveloperStep(st, task, job, taskOutDir, ceoTitle);
    } else if (roleId === 'tester') {
      await this._runMockTesterStep(st, task, job, taskOutDir, ceoTitle);
    } else if (roleId === 'designer') {
      await this._runMockDesignerStep(st, task, job, taskOutDir, ceoTitle);
    }
  }

  async _runMockPmStep(st, task, job, taskOutDir, ceoTitle) {
    const stage = job.stage || 'init';
    st.status = 'working';

    if (stage === 'init') {
      st.statusText = `${task.id} 업무 배정 중`;
      this._recordActivity('pm', `업무 유형 분류: ${task.workflowType} (${task.title})`);
      const ok = await this._waitMockStep('pm', job, 1200);
      if (!ok) return;

      if (task.workflowType === 'analysis_only') {
        const noteText = `오케이 가보자고! "${task.title}" 건은 조사·정리 업무이므로 기획 담당이 핵심 시나리오를 1페이지로 정리해 보고해 주세요.`;
        this._sendNoteBetweenRoles('pm', 'analyst', 'request', task, noteText, 'after_analysis_report');
      } else if (task.workflowType === 'simple_code') {
        // 단순 코드 수정: 대표님 승인 -> 개발 -> 최종 보고
        this._requestApprovalFromCeo(task, {
          summary: `[단순 코드 수정] "${task.title}" 작업을 개발 담당에게 바로 지시하려고 합니다.`,
          scope: '관련 모듈 코드 수정 및 문법 검증 (승인 즉시 개발 착수)',
          nextStage: 'approved_to_dev'
        });
      } else {
        // 위험/복합 코드 수정: 기획 -> 개발검토 -> 대표님 승인 -> 개발 -> 테스트 -> 최종 보고
        const noteText = `오케이 가보자고! "${task.title}" 건은 중요도가 높으니 기획 담당이 먼저 요구사항과 영향 범위를 정리해 주세요.`;
        this._sendNoteBetweenRoles('pm', 'analyst', 'request', task, noteText, 'to_reviewer');
      }
      this._recordUsage('pm', this.config.models.pm, 520, 180);
      return;
    }

    if (stage === 'after_analysis_Only' || stage === 'final_report') {
      st.statusText = `${task.id} 최종 보고서 작성 중`;
      const ok = await this._waitMockStep('pm', job, 1100);
      if (!ok) return;

      const reportMd = [
        `# [${task.id}] 최종 완료 보고서`,
        `- **업무명**: ${task.title}`,
        `- **프로젝트**: ${task.projectId} (${task.projectName || ''})`,
        `- **처리 결과**: 완료 (산출물 폴더: \`shared/${task.projectId}/${task.id}/\`)`,
        ``,
        `## 핵심 요약`,
        `1. 요청하신 "${task.title}" 건에 대한 분석 및 검증을 마쳤습니다.`,
        `2. 상세 산출물은 \`shared/${task.projectId}/${task.id}/\` 아래 문서에 1페이지 요약본으로 저장되었습니다.`,
        `3. 추가 수정이나 후속 지시가 있으시면 언제든 말씀해 주세요.`
      ].join('\n');

      const reportFile = path.join(taskOutDir, 'final-report.md');
      fs.writeFileSync(reportFile, reportMd, 'utf8');
      this._recordActivity('pm', `최종 보고서 작성: shared/${task.projectId}/${task.id}/final-report.md`);

      task.status = 'done';
      task.finalReport = reportMd;
      task.updatedAt = new Date().toISOString();
      this._saveState();

      const summaryLine = `${ceoTitle}, [${task.id}] "${task.title}" 최종 보고서를 제출합니다! 산출물은 shared/${task.projectId}/${task.id}/ 에 정리해 두었습니다.`;
      this._setBubble('pm', summaryLine, 'work');
      this._recordMessage({
        from: 'pm',
        to: 'user',
        type: 'report',
        task: task.id,
        projectId: task.projectId,
        text: summaryLine + '\n\n' + reportMd
      });
      this._recordUsage('pm', this.config.models.pm, 640, 290);
      return;
    }

    if (stage === 'ready_for_approval') {
      const ok = await this._waitMockStep('pm', job, 900);
      if (!ok) return;
      this._requestApprovalFromCeo(task, {
        summary: `[개발 착수 승인 요청] "${task.title}" 기획 및 개발검토가 완료되었습니다. 승인해 주시면 개발에 착수합니다.`,
        scope: `산출물: shared/${task.projectId}/${task.id}/analysis.md, review.md 확인 완료`,
        nextStage: 'approved_to_dev'
      });
      this._recordUsage('pm', this.config.models.pm, 400, 150);
    }
  }

  async _runMockAnalystStep(st, task, job, taskOutDir, ceoTitle) {
    st.status = 'working';
    st.statusText = `${task.id} 요구사항·시나리오 기획 중`;
    this._recordActivity('analyst', `파일 읽기 및 시나리오 정리: ${task.title}`);
    const ok = await this._waitMockStep('analyst', job, 1400);
    if (!ok) return;

    const md = [
      `# [${task.id}] 기획 및 시나리오 분석 (analysis.md)`,
      `- **작성자**: 기획 ${st.name}`,
      `- **주제**: ${task.title}`,
      ``,
      `## 핵심 시나리오 및 체크포인트`,
      `- **시나리오 1 (정상 흐름)**: 요청 인입 시 라우팅 및 상태 동기화 정상 동작 확인`,
      `- **시나리오 2 (이중화/장애 전환)**: 타임아웃 및 세션 불일치 발생 가능 지점 분리`,
      `- **권고 사항**: 상태 헬스체크 주기 단축 및 페일오버 시 멱등성 보장 필요`
    ].join('\n');
    fs.writeFileSync(path.join(taskOutDir, 'analysis.md'), md, 'utf8');
    this._recordActivity('analyst', `산출물 작성: shared/${task.projectId}/${task.id}/analysis.md`);
    this._recordUsage('analyst', this.config.models.analyst, 680, 310);

    if (task.workflowType === 'analysis_only') {
      const note = `TMI인데 "${task.title}" 핵심 시나리오를 analysis.md 1페이지로 깔끔하게 정리 완료했음!`;
      this._sendNoteBetweenRoles('analyst', 'pm', 'report', task, note, 'final_report');
    } else {
      const note = `TMI인데 요구사항 기획서(analysis.md) 작성 끝났음! 개발검토 쪽에서 코드 반영 위치만 봐주시면 됨.`;
      this._sendNoteBetweenRoles('analyst', 'reviewer', 'request', task, note, 'review_code');
    }
  }

  async _runMockReviewerStep(st, task, job, taskOutDir, ceoTitle) {
    st.status = 'working';
    st.statusText = `${task.id} 개발 분석 및 검토 중`;
    this._recordActivity('reviewer', `코드 영향도 및 반영 위치 분석 중`);
    const ok = await this._waitMockStep('reviewer', job, 1300);
    if (!ok) return;

    const md = [
      `# [${task.id}] 개발 분석 및 설계 검토 (review.md)`,
      `- **작성자**: 개발검토 ${st.name}`,
      `- **검토 결과**: 적합 (승인 후 개발 착수 가능)`,
      ``,
      `## 코드 반영 가이드`,
      `- 기존 설정 및 데이터 호환성 유지 확인`,
      `- 예외 처리 누락 방지를 위한 방어 로직 추가 권고`
    ].join('\n');
    fs.writeFileSync(path.join(taskOutDir, 'review.md'), md, 'utf8');
    this._recordActivity('reviewer', `산출물 작성: shared/${task.projectId}/${task.id}/review.md`);
    this._recordUsage('reviewer', this.config.models.reviewer, 610, 260);

    const note = `이거 레전드! 개발 반영 위치 분석(review.md) 마쳤음. 총괄님이 ${ceoTitle}께 개발 착수 승인만 받으시면 됨!`;
    this._sendNoteBetweenRoles('reviewer', 'pm', 'report', task, note, 'ready_for_approval');
  }

  async _runMockDeveloperStep(st, task, job, taskOutDir, ceoTitle) {
    st.status = 'working';
    st.statusText = `${task.id} 코드 구현 및 수정 중`;
    this._recordActivity('developer', `파일 수정: changes.md 및 대상 모듈 반영`);
    this._recordActivity('developer', `문법 및 정합성 체크 실행`);
    const ok = await this._waitMockStep('developer', job, 1500);
    if (!ok) return;

    const md = [
      `# [${task.id}] 개발 변경 내역 (changes.md)`,
      `- **작성자**: 개발 ${st.name}`,
      `- **반영 횟수**: ${(task.retries || 0) + 1}차 반영`,
      ``,
      `## 주요 변경 사항`,
      `- 요청된 "${task.title}" 기능 로직 반영 완료`,
      `- 엣지 케이스 방어 코드 및 예외 처리 보강 완료`
    ].join('\n');
    fs.writeFileSync(path.join(taskOutDir, 'changes.md'), md, 'utf8');
    this._recordActivity('developer', `산출물 작성: shared/${task.projectId}/${task.id}/changes.md`);
    this._recordUsage('developer', this.config.models.developer, 820, 390);

    if (task.workflowType === 'simple_code' && !/테스트/.test(task.instruction || '')) {
      const note = `헐 대박! "${task.title}" 코드 수정 깔끔하게 끝났음! 총괄님 최종 보고 부탁해요.`;
      this._sendNoteBetweenRoles('developer', 'pm', 'report', task, note, 'final_report');
    } else {
      const note = `미쳤다! 코드 반영 완료(changes.md)! 테스트 담당님이 검증 한 번 돌려주세요.`;
      this._sendNoteBetweenRoles('developer', 'tester', 'request', task, note, 'run_test');
    }
  }

  async _runMockTesterStep(st, task, job, taskOutDir, ceoTitle) {
    st.status = 'working';
    st.statusText = `${task.id} 테스트 실행 및 검증 중`;
    this._recordActivity('tester', `통합 검증 및 엣지 케이스 테스트 실행`);
    const ok = await this._waitMockStep('tester', job, 1400);
    if (!ok) return;

    // 지시문에 "실패 테스트" 또는 "되돌림 테스트"가 포함되어 있으면 재시도 흐름 검증
    const forceAlwaysFail = /(무한\s*실패|4번\s*실패|계속\s*실패)/.test(task.instruction || '');
    const forceOnceFail = /(실패\s*테스트|되돌림)/.test(task.instruction || '') && (task.retries || 0) < 1;

    if (forceAlwaysFail || forceOnceFail) {
      task.retries = (task.retries || 0) + 1;
      this._saveState();

      if (task.retries > (task.maxRetries || 3)) {
        // 3회 초과 시 자동 되돌림을 멈추고 대표님께 판단 요청
        this._requestApprovalFromCeo(task, {
          summary: `[테스트 ${task.retries}회 연속 실패] 자동 되돌림 한도(${task.maxRetries || 3}회)를 초과했습니다. 계속 재시도할지 판단해 주세요.`,
          scope: `최근 실패 사유: 경계값 검증 불일치 (shared/${task.projectId}/${task.id}/test-report.md)`,
          nextStage: 'approved_to_dev'
        });
        const haltNote = `음... 이거 킹받는데요? 테스트가 ${task.retries}번째 실패해서 자동 되돌림을 멈추고 총괄님께 보고드림!`;
        this._setBubble('tester', haltNote, 'work');
        this._recordMessage({
          from: 'tester',
          to: 'pm',
          type: 'report',
          task: task.id,
          projectId: task.projectId,
          text: haltNote
        });
        return;
      }

      const failNote = `음... 이거 킹받는데요? 엣지 케이스 검증 실패(${task.retries}/${task.maxRetries || 3}회)! 개발 담당님 다시 수정 부탁함.`;
      this._sendNoteBetweenRoles('tester', 'developer', 'request', task, failNote, 'retry_dev');
      return;
    }

    const md = [
      `# [${task.id}] 테스트 결과 보고서 (test-report.md)`,
      `- **작성자**: 테스트 ${st.name}`,
      `- **결과**: PASS (전 항목 정상 통과)`,
      `- **재시도 횟수**: ${task.retries || 0}회`
    ].join('\n');
    fs.writeFileSync(path.join(taskOutDir, 'test-report.md'), md, 'utf8');
    this._recordActivity('tester', `테스트 통과: shared/${task.projectId}/${task.id}/test-report.md`);
    this._recordUsage('tester', this.config.models.tester, 540, 210);

    const passNote = `테스트 전부 깔끔하게 통과했음! 총괄님 최종 보고 올리셔도 됩니다.`;
    this._sendNoteBetweenRoles('tester', 'pm', 'report', task, passNote, 'final_report');
  }

  async _runMockDesignerStep(st, task, job, taskOutDir, ceoTitle) {
    st.status = 'working';
    st.statusText = `${task.id} UI/UX 시안 검토 중`;
    const ok = await this._waitMockStep('designer', job, 1200);
    if (!ok) return;

    const md = `# [${task.id}] 디자인 검토 (design.md)\n- 작성자: ${st.roleName} ${st.name}\n- 컬러 대비 및 여백 가이드 정리 완료\n`;
    fs.writeFileSync(path.join(taskOutDir, 'design.md'), md, 'utf8');
    const note = `핏이 딱 사는데요? UI 디자인 가이드(design.md) 정리 완료했음!`;
    this._sendNoteBetweenRoles('designer', 'pm', 'report', task, note, 'final_report');
  }

  _sendNoteBetweenRoles(fromRole, toRole, type, task, text, nextStage) {
    const sender = this.runtime.staff[fromRole];
    const receiver = this.runtime.staff[toRole];
    if (sender && receiver) {
      // 동료 자리로 걸어가서 말풍선 표시
      sender.room = receiver.room;
      sender.targetX = Math.max(2, receiver.homeX - 1);
      sender.targetY = receiver.homeY;
    }
    this._setBubble(fromRole, text, 'work', toRole);
    const msg = this._recordMessage({
      from: fromRole,
      to: toRole,
      type,
      task: task.id,
      projectId: task.projectId,
      text
    });
    this._deliver(toRole, { ...msg, task: task.id, projectId: task.projectId, stage: nextStage });
  }

  _requestApprovalFromCeo(task, { summary, scope, nextStage }) {
    task.status = 'waiting_approval';
    task.approval = {
      id: 'AP-' + Date.now().toString(36),
      taskId: task.id,
      projectId: task.projectId,
      title: task.title,
      summary,
      scope,
      nextStage: nextStage || 'approved_to_dev',
      requestedAt: new Date().toISOString()
    };
    const pm = this.runtime.staff.pm;
    if (pm) {
      pm.status = 'waiting_approval';
      pm.statusText = '대표님 승인 대기 중';
    }
    this._saveState();
    this._setBubble('pm', `${this.config.ceoName || '조이'}님, [${task.id}] 개발 착수 승인 부탁드립니다!`, 'work');
    this._recordMessage({
      from: 'pm',
      to: 'user',
      type: 'approve',
      task: task.id,
      projectId: task.projectId,
      text: `${summary}\n- 범위: ${scope}`
    });
    this._broadcast('approval', task.approval);
    this._broadcast('state', this.getSnapshot());
  }

  approveTask(taskId, comment = '') {
    const task = taskId
      ? this.state.tasks.find((t) => t.id === taskId)
      : this.state.tasks.find((t) => t.status === 'waiting_approval');
    if (!task || !task.approval) throw new Error('승인 대기 중인 업무가 없음.');

    task.status = 'running';
    task.approval = null;
    task.retries = 0;
    task.updatedAt = new Date().toISOString();

    const pm = this.runtime.staff.pm;
    if (pm && pm.status === 'waiting_approval') {
      pm.status = 'idle';
      pm.statusText = '대기 중';
    }

    this._recordMessage({
      from: 'user',
      to: 'pm',
      type: 'approve',
      task: task.id,
      projectId: task.projectId,
      text: comment ? `승인 완료 (${comment})` : '승인 완료. 개발 진행해 주세요.'
    });

    const note = `오케이 가보자고! 대표님 승인 떨어졌으니 개발 담당님이 바로 구현 진행해 주세요.${comment ? ' (' + comment + ')' : ''}`;
    this._sendNoteBetweenRoles('pm', 'developer', 'request', task, note, 'run_dev');
    this._saveState();
    this._broadcast('state', this.getSnapshot());
    return { ok: true, taskId: task.id };
  }

  rejectTask(taskId, reason = '') {
    const task = taskId
      ? this.state.tasks.find((t) => t.id === taskId)
      : this.state.tasks.find((t) => t.status === 'waiting_approval');
    if (!task) throw new Error('반려할 승인 대기 업무가 없음.');

    task.approval = null;
    const pm = this.runtime.staff.pm;
    if (pm && pm.status === 'waiting_approval') {
      pm.status = 'idle';
      pm.statusText = '대기 중';
    }

    if (!reason || !String(reason).trim()) {
      task.status = 'cancelled';
      this._recordMessage({
        from: 'user',
        to: 'pm',
        type: 'approve',
        task: task.id,
        projectId: task.projectId,
        text: '반려 (업무 중단)'
      });
      this._saveState();
      this._broadcast('state', this.getSnapshot());
      return { ok: true, taskId: task.id, status: 'cancelled' };
    }

    task.status = 'running';
    this._recordMessage({
      from: 'user',
      to: 'pm',
      type: 'request',
      task: task.id,
      projectId: task.projectId,
      text: `[반려 및 수정 지시] ${reason}`
    });
    this._deliver('pm', {
      from: 'user',
      to: 'pm',
      type: 'request',
      task: task.id,
      projectId: task.projectId,
      text: reason,
      stage: 'init'
    });
    this._saveState();
    this._broadcast('state', this.getSnapshot());
    return { ok: true, taskId: task.id, status: 'running' };
  }

  // 실제 Claude Code 헤드리스 실행 (LIVE 모드)
  async _executeLiveJob(roleId, job) {
    const st = this.runtime.staff[roleId];
    const roleDir = path.join(this.rootDir, 'roles', roleId);
    const bin = this.config.claudeBin || 'claude';
    const model = job.casual
      ? (this.config.chatModel || 'haiku')
      : (this.config.models && this.config.models[roleId]) || 'sonnet';
    const maxTurns = job.casual ? 1 : job.quick ? (this.config.quickMaxSteps || 15) : (this.config.maxSteps || 30);

    const proj = (this.state.projects || []).find((p) => p.id === (job.projectId || this.state.activeProjectId)) || this._ensureProject();
    const refPath = proj && proj.refPath ? proj.refPath : (this.config.projectPath || '');
    const workSessionKey = `${proj.id}:${roleId}`;

    const prompt = this._buildLivePrompt(roleId, job, proj);
    const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', model, '--max-turns', String(maxTurns)];

    if (job.casual) {
      // 사적 대화에서는 파일 읽기/명령 실행 도구를 쓰지 못하게 차단
      args.push('--disallowedTools', 'Bash,Read,Write,Edit,MultiEdit,Glob,Grep,LS,NotebookEdit');
      const chatSid = this.state.sessions.chat[roleId];
      if (chatSid) args.push('--resume', chatSid);
    } else {
      args.push('--dangerously-skip-permissions');
      args.push('--add-dir', this.rootDir);
      if (refPath && fs.existsSync(refPath)) {
        args.push('--add-dir', refPath);
      }
      const workSid = this.state.sessions.work[workSessionKey];
      if (workSid) args.push('--resume', workSid);
    }

    const accountEnv = this.accountManager ? this.accountManager.getActiveAccountEnv() : {};
    const env = {
      ...process.env,
      ...accountEnv,
      AGENT_ROLE: roleId,
      COMPANY_ROOT: this.rootDir
    };

    const runState = await new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(bin, args, {
          cwd: roleDir,
          env,
          windowsHide: true
        });
      } catch (e) {
        return reject(new Error(`실행 실패 (${bin}): ${e.message}. config.json의 claudeBin 경로를 확인해 주세요.`));
      }

      this.runtime.procs[roleId] = {
        currentJob: job,
        interruptedByUrgent: false,
        kill: () => {
          try {
            child.kill('SIGTERM');
          } catch {}
        }
      };

      let finalResultText = '';
      let buf = '';

      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const evt = JSON.parse(line);
            if (evt.session_id) {
              if (job.casual) this.state.sessions.chat[roleId] = evt.session_id;
              else this.state.sessions.work[workSessionKey] = evt.session_id;
            }
            if (evt.type === 'assistant' && evt.message && Array.isArray(evt.message.content)) {
              for (const part of evt.message.content) {
                if (part.type === 'text' && part.text) {
                  finalResultText = part.text;
                  this._setBubble(roleId, part.text.split('\n')[0], job.casual ? 'chat' : 'work');
                } else if (part.type === 'tool_use') {
                  st.status = 'working';
                  const toolSummary = `${part.name}: ${JSON.stringify(part.input || {}).slice(0, 60)}`;
                  st.statusText = toolSummary;
                  this._recordActivity(roleId, toolSummary);
                }
              }
            } else if (evt.type === 'result') {
              if (evt.result) finalResultText = evt.result;
              const u = evt.usage || {};
              this._recordUsage(roleId, model, Number(u.input_tokens || 300), Number(u.output_tokens || 150));
            }
          } catch {}
        }
      });

      let stderrText = '';
      child.stderr.on('data', (chunk) => {
        stderrText += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        reject(new Error(`실행 실패 (${bin}): ${err.message}`));
      });

      child.on('close', (code) => {
        if (this.runtime.procs[roleId] && this.runtime.procs[roleId].interruptedByUrgent) {
          return resolve('INTERRUPTED');
        }
        if (code !== 0 && !finalResultText) {
          // 기기 전환(Windows <-> MacBook) 등으로 이전 세션 ID가 현재 PC에 없을 때 자동 새 세션 복구
          if (args.includes('--resume') && !job._retriedWithoutResume) {
            if (job.casual) delete this.state.sessions.chat[roleId];
            else delete this.state.sessions.work[workSessionKey];
            this._saveState();
            return resolve('RETRY_FRESH');
          }
          return reject(new Error(stderrText.trim() || `종료 코드 ${code}`));
        }
        this._handleLiveOutput(roleId, job, finalResultText || '작업 완료');
        resolve('DONE');
      });
    });

    if (runState === 'RETRY_FRESH') {
      job._retriedWithoutResume = true;
      return this._executeLiveJob(roleId, job);
    }
  }

  // RSI (자가 개발 모드) 전용 MOCK 스텝 실행기
  async runRsiMockStep(roleId, statusText, delayMs = 1000) {
    const st = this.runtime.staff[roleId];
    if (st && !st.vacation) {
      st.room = roleId === 'pm' ? 'leader' : 'main';
      st.targetX = st.homeX;
      st.targetY = st.homeY;
      st.status = 'working';
      st.statusText = statusText;
      st.startedAt = Date.now();
      st.lastActiveAt = Date.now();
    }
    this._setBubble(roleId, statusText, 'work');
    this._recordActivity(roleId, statusText);
    this._broadcast('state', this.getSnapshot());

    await new Promise((r) => setTimeout(r, delayMs));

    const model = (this.config.models && this.config.models[roleId]) || 'sonnet';
    this._recordUsage(roleId, model, 480, 230);

    if (st && !st.vacation) {
      st.status = 'idle';
      st.statusText = '대기 중';
      st.startedAt = null;
    }
    this._broadcast('state', this.getSnapshot());
  }

  // RSI (자가 개발 모드) 전용 LIVE Claude Code 헤드리스 실행기
  async runRsiLiveStep(roleId, { cycleId, gen, stageLabel, prompt, readonlySystem = false, onAbortRegister = null }) {
    const st = this.runtime.staff[roleId];
    const roleDir = path.join(this.rootDir, 'roles', roleId);
    const bin = this.config.claudeBin || 'claude';
    const model = (this.config.models && this.config.models[roleId]) || 'sonnet';
    const maxTurns = this.config.maxSteps || 30;

    if (st && !st.vacation) {
      st.room = roleId === 'pm' ? 'leader' : 'main';
      st.targetX = st.homeX;
      st.targetY = st.homeY;
      st.status = 'working';
      st.statusText = `[🧬 Gen ${gen}] ${stageLabel} (${cycleId})`;
      st.startedAt = Date.now();
      st.lastActiveAt = Date.now();
    }
    this._setBubble(roleId, `🧬 [${cycleId}] ${stageLabel}...`, 'work');
    this._recordActivity(roleId, `[🧬 ${cycleId}] ${stageLabel} 착수`);
    this._broadcast('state', this.getSnapshot());

    const args = [
      '-p',
      prompt,
      '--output-format',
      'stream-json',
      '--verbose',
      '--dangerously-skip-permissions',
      '--model',
      model,
      '--max-turns',
      String(maxTurns),
      '--add-dir',
      this.rootDir
    ];

    const accountEnv = this.accountManager ? this.accountManager.getActiveAccountEnv() : {};
    const env = {
      ...process.env,
      ...accountEnv,
      AGENT_ROLE: roleId,
      COMPANY_ROOT: this.rootDir,
      RSI_MODE: '1',
      RSI_READONLY_SYSTEM: readonlySystem ? '1' : '0'
    };

    try {
      return await new Promise((resolve, reject) => {
        let child;
        let aborted = false;
        try {
          child = spawn(bin, args, {
            cwd: roleDir,
            env,
            windowsHide: true
          });
        } catch (e) {
          return reject(new Error(`RSI 실행 실패 (${bin}): ${e.message}`));
        }

        if (typeof onAbortRegister === 'function') {
          onAbortRegister(() => {
            aborted = true;
            try {
              child.kill('SIGTERM');
            } catch {}
          });
        }

        let finalResultText = '';
        let costUsd = 0;
        let buf = '';
        let stderrText = '';

        child.stdout.on('data', (chunk) => {
          buf += chunk.toString('utf8');
          const lines = buf.split(/\r?\n/);
          buf = lines.pop() || '';
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const evt = JSON.parse(line);
              if (evt.type === 'assistant' && evt.message && Array.isArray(evt.message.content)) {
                for (const part of evt.message.content) {
                  if (part.type === 'text' && part.text) {
                    finalResultText = part.text;
                    this._setBubble(roleId, part.text.split('\n')[0], 'work');
                  } else if (part.type === 'tool_use') {
                    const toolSummary = `[🧬] ${part.name}: ${JSON.stringify(part.input || {}).slice(0, 56)}`;
                    if (st && !st.vacation) {
                      st.status = 'working';
                      st.statusText = toolSummary;
                    }
                    this._recordActivity(roleId, toolSummary);
                  }
                }
              } else if (evt.type === 'result') {
                if (evt.result) finalResultText = evt.result;
                const u = evt.usage || {};
                costUsd = this._recordUsage(
                  roleId,
                  model,
                  Number(u.input_tokens || 350),
                  Number(u.output_tokens || 180)
                );
              }
            } catch {}
          }
        });

        child.stderr.on('data', (chunk) => {
          stderrText += chunk.toString('utf8');
        });

        child.on('error', (err) => {
          reject(new Error(`RSI 실행 실패 (${bin}): ${err.message}`));
        });

        child.on('close', (code) => {
          if (aborted) {
            return reject(new Error('대표님 요청으로 RSI 작업이 중단됨'));
          }
          if (code !== 0 && !finalResultText) {
            return reject(new Error(stderrText.trim() || `RSI 종료 코드 ${code}`));
          }
          resolve({ text: finalResultText || '작업 완료', costUsd });
        });
      });
    } finally {
      if (typeof onAbortRegister === 'function') {
        onAbortRegister(null);
      }
      if (st && !st.vacation) {
        st.status = 'idle';
        st.statusText = '대기 중';
        st.startedAt = null;
      }
      this._broadcast('state', this.getSnapshot());
    }
  }

  _buildLivePrompt(roleId, job, proj) {
    const ceoTitle = `${this.config.ceoName || '조이'}님`;
    const fileNotice = Array.isArray(job.files) && job.files.length
      ? `\n[첨부 파일 경로]:\n${job.files.map((f) => `- ${path.join(this.rootDir, f.path)} (${f.name})`).join('\n')}\n`
      : '';

    if (job.casual) {
      return `[사적 대화(잡담) 모드] ${ceoTitle}이 "${job.text}"라고 말을 걸었음.\n주의: 이 모드는 파일/명령 도구가 없는 일상 잡담 전용 세션임. 절대로 "지금 바로 만들겠다/수정하겠다/확인해보겠다"고 업무 약속을 하지 말 것! 만약 업무 지시라면 "이건 사적 대화창이라 업무 착수가 안 돼요! 멘션 없이 입력하시거나 @총괄 로 말씀해 주세요"라고 안내하고, 일상 대화라면 PERSONA.md의 말투로 1~2문장으로 답할 것.`;
    }

    // 해당 프로젝트 내 이전 업무 목록 요약 (후속 지시 시 이전 산출물 경로 파악용)
    const projTasks = (this.state.tasks || [])
      .filter((t) => t.projectId === proj.id)
      .slice(-5)
      .map((t) => `- ${t.id}: "${t.title}" (상태: ${t.status}, 산출물 폴더: shared/${proj.id}/${t.id}/)`)
      .join('\n');
    const historyNotice = projTasks ? `\n[현재 프로젝트(${proj.id}: ${proj.name})의 업무 내역]:\n${projTasks}\n(다른 프로젝트 폴더의 파일은 절대 건드리지 말고 현재 프로젝트 ${proj.id} 안에서만 작업할 것)\n` : '';

    if (job.quick) {
      return `[빠른 작업 - 직결 지시] 현재 프로젝트: ${proj.id}(${proj.name}), 참고 경로: "${proj.refPath || '없음'}", 산출물 폴더: "shared/${proj.id}/quick/".${historyNotice}\n${ceoTitle}의 질문/지시: "${job.text}"${fileNotice}\n다른 역할에게 위임하지 말고 혼자 바로 처리한 뒤 결론부터 핵심 5줄 안팎으로 답할 것.`;
    }
    return `[업무 ${job.task || ''}] 현재 프로젝트: ${proj.id}(${proj.name}), 참고 경로: "${proj.refPath || '없음'}", 이번 업무 산출물 폴더: "shared/${proj.id}/${job.task || 'general'}/".${historyNotice}\n발신자(${job.from})의 메시지:\n${job.text}${fileNotice}\nCLAUDE.md와 ../_shared/PROTOCOL.md 규칙에 따라 처리하고 맨 끝에 [NOTE to="..." type="..."]...[/NOTE] 양식을 반드시 남길 것.`;
  }

  _handleLiveOutput(roleId, job, rawOutput) {
    const clean = String(rawOutput || '').trim();
    if (job.casual) {
      this._setBubble(roleId, clean, 'chat');
      this._recordMessage({ from: roleId, to: 'user', type: 'chat', text: clean });
      return;
    }
    if (job.quick) {
      const textOnly = clean.replace(/\[NOTE[^\]]*\][\s\S]*?\[\/NOTE\]/gi, '').trim() || clean;
      this._setBubble(roleId, textOnly.split('\n')[0], 'work');
      this._recordMessage({
        from: roleId,
        to: 'user',
        type: 'quick',
        projectId: job.projectId || this.state.activeProjectId,
        text: textOnly
      });
      return;
    }

    // [NOTE ...] 블록 파싱 (속성 순서 무관, 여러 개 지원)
    const noteRegex = /\[NOTE([^\]]*)\]([\s\S]*?)\[\/NOTE\]/gi;
    const ROLE_ALIAS = { '총괄': 'pm', '기획': 'analyst', '개발검토': 'reviewer', '검토': 'reviewer', '개발': 'developer', '테스트': 'tester', '디자인': 'designer', 'ceo': 'user', '대표님': 'user', '대표': 'user' };
    const notes = [];
    let m;
    while ((m = noteRegex.exec(clean)) !== null) {
      const attrs = m[1] || '';
      const toMatch = attrs.match(/to\s*=\s*["']([^"']+)["']/i);
      const typeMatch = attrs.match(/type\s*=\s*["']([^"']+)["']/i);
      if (toMatch) {
        const rawTo = toMatch[1].trim().toLowerCase();
        notes.push({
          to: ROLE_ALIAS[rawTo] || rawTo,
          type: (typeMatch ? typeMatch[1] : 'memo').trim().toLowerCase(),
          content: (m[2] || '').trim()
        });
      }
    }

    const bodyText = clean.replace(/\[NOTE[^\]]*\][\s\S]*?\[\/NOTE\]/gi, '').trim();
    const task = this.state.tasks.find((t) => t.id === job.task) || this.activeTask();

    if (notes.length > 0) {
      for (const n of notes) {
        const noteContent = n.content || bodyText;
        if (n.type === 'approve' && task) {
          this._requestApprovalFromCeo(task, {
            summary: noteContent,
            scope: bodyText.slice(0, 240),
            nextStage: 'approved_to_dev'
          });
          continue;
        }
        if (n.to === 'user') {
          if (task && roleId === 'pm') {
            task.status = 'done';
            task.finalReport = bodyText || noteContent;
            this._saveState();
          }
          this._setBubble(roleId, noteContent.split('\n')[0], 'work');
          this._recordMessage({
            from: roleId,
            to: 'user',
            type: 'report',
            task: job.task,
            projectId: job.projectId,
            text: bodyText && bodyText !== noteContent ? `${noteContent}\n\n${bodyText}` : noteContent
          });
        } else if (this.runtime.staff[n.to] && n.to !== roleId) {
          this._sendNoteBetweenRoles(roleId, n.to, n.type, task || { id: job.task, projectId: job.projectId }, noteContent, 'live_next');
        } else {
          // RSI-0001: 수신자 불명/자기수신 NOTE는 유실 대신 대표님께 폴백 전달
          this._recordMessage({
            from: roleId,
            to: 'user',
            type: 'report',
            task: job.task,
            projectId: job.projectId,
            text: `⚠️ 수신자 불명 쪽지(to="${n.to}")\n${noteContent}`
          });
        }
      }
    } else {
      this._setBubble(roleId, clean.split('\n')[0], 'work');
      this._recordMessage({
        from: roleId,
        to: 'user',
        type: 'report',
        task: job.task,
        projectId: job.projectId,
        text: clean
      });
    }
  }

  _buildMockCasualReply(st, text, ceoTitle) {
    const id = st.id;
    if (id === 'pm') {
      return `오케이 가보자고! ${ceoTitle}, "${text}" 말씀이시죠? 오늘 팀 컨디션 아주 좋습니다 ㅎㅎ`;
    }
    if (id === 'analyst') {
      return `TMI인데 저 방금 커피 한 잔 마셔서 두뇌 풀가동 중임! "${text}" 관련해서는 언제든 편하게 물어보세요 ${ceoTitle}.`;
    }
    if (id === 'reviewer') {
      return `이거 레전드 질문이네요! ${ceoTitle}, 오늘 업무 페이스가 아주 깔끔해서 기분 좋습니다.`;
    }
    if (id === 'developer') {
      return `헐 대박! ${ceoTitle} 반가워요! 방금 키보드 손 풀고 있었는데 에너지 완전 넘침!`;
    }
    if (id === 'tester') {
      return `음... 이거 킹받는데요? 농담이고요 ㅎㅎ ${ceoTitle}, 오늘 버그는 제가 하나도 안 놓치고 다 잡아보겠습니다!`;
    }
    return `핏이 딱 사는데요? ${ceoTitle}, 오늘도 즐겁게 일해보겠습니다!`;
  }

  _buildMockQuickReply(st, text, ceoTitle, projId) {
    return [
      `**[결론 요약]** ${ceoTitle}, 요청하신 "${text}" 건을 ${st.roleName}(${st.name}) 단독으로 빠르게 확인했습니다.`,
      `1. **핵심 포인트**: 현재 프로젝트(\`${projId}\`) 기준 설정 및 구조상 즉시 적용 가능한 범위입니다.`,
      `2. **주요 확인 사항**: 병목이나 충돌 위험이 있는 지점을 우선 분리해 점검했습니다.`,
      `3. **권고 조치**: 핵심 모듈 단위로 먼저 반영한 뒤 로그를 확인하는 방식을 추천합니다.`,
      `4. **산출물**: \`shared/${projId}/quick/${st.id}-quick.md\`에 메모를 남겨두었습니다.`
    ].join('\n');
  }

  // 오브젝트 상호작용 (가장 가까운 대기 직원 선택, 한 번에 1명/테이블은 2명 제한, 에러 팝업 없이 조용히 무시)
  triggerObjectInteraction({ objectId, x, y }) {
    if (objectId === 'clock') {
      this.runtime.clockPopupUntil = Date.now() + 3000;
      const nowStr = new Date().toLocaleString('ko-KR', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
      this._broadcast('clock', { text: nowStr, expiresAt: this.runtime.clockPopupUntil });
      return { ok: true, objectId: 'clock', text: nowStr };
    }

    const busyUntil = this.runtime.busyObjects[objectId] || 0;
    if (Date.now() < busyUntil) {
      // 이미 사용 중이면 안내 팝업 없이 조용히 무시
      return { ok: true, skipped: true };
    }

    const idleList = Object.values(this.runtime.staff).filter(
      (s) => s.active && !s.vacation && s.status === 'idle'
    );

    const objX = Number(x ?? 16);
    const objY = Number(y ?? 10);
    idleList.sort((a, b) => {
      const da = Math.hypot((a.x || a.homeX) - objX, (a.y || a.homeY) - objY);
      const db = Math.hypot((b.x || b.homeX) - objX, (b.y || b.homeY) - objY);
      return da - db;
    });

    if (objectId === 'table') {
      if (idleList.length < 2) {
        // 2명이 안 되면 안내 팝업 없이 조용히 넘어감
        return { ok: true, skipped: true };
      }
      const [p1, p2] = idleList.slice(0, 2);
      const lines = this._nextTableChatSet();
      const totalMs = lines.length * 2600 + 1400;
      this.runtime.busyObjects.table = Date.now() + totalMs;

      p1.room = 'break';
      p2.room = 'break';
      p1.targetX = objX - 1;
      p1.targetY = objY;
      p2.targetX = objX + 1;
      p2.targetY = objY;

      lines.forEach((line, idx) => {
        setTimeout(() => {
          const speaker = idx % 2 === 0 ? p1 : p2;
          this._setBubble(speaker.id, line, 'chat');
        }, 700 + idx * 2600);
      });

      this._broadcast('interact', {
        objectId: 'table',
        staffIds: [p1.id, p2.id],
        speedMultiplier: 1.7,
        durationMs: totalMs
      });
      return { ok: true, objectId: 'table', staffIds: [p1.id, p2.id] };
    }

    if (idleList.length < 1) {
      return { ok: true, skipped: true };
    }

    const chosen = idleList[0];
    this.runtime.busyObjects[objectId] = Date.now() + 3500 + 1400;

    chosen.targetX = objX;
    chosen.targetY = objY;

    let line = this._nextObjectLine(objectId);
    if (objectId === 'printer' && Math.random() < 0.5) {
      const recentFile = this._findRecentOutputFile();
      if (recentFile) {
        line = `방금 뽑은 거: ${recentFile}`;
      }
    }

    setTimeout(() => {
      this._setBubble(chosen.id, line, 'chat');
    }, 650);

    this._broadcast('interact', {
      objectId,
      staffIds: [chosen.id],
      line,
      speedMultiplier: 1.7,
      durationMs: 3500
    });
    return { ok: true, objectId, staffIds: [chosen.id], line };
  }

  _findRecentOutputFile() {
    try {
      const proj = this.activeProject();
      if (!proj) return 'analysis.md';
      const dir = path.join(this.rootDir, 'shared', proj.id);
      if (!fs.existsSync(dir)) return 'analysis.md';
      const subs = fs.readdirSync(dir);
      for (const s of subs.reverse()) {
        const p = path.join(dir, s);
        if (fs.statSync(p).isDirectory()) {
          const files = fs.readdirSync(p).filter((f) => f.endsWith('.md'));
          if (files.length) return files[files.length - 1];
        }
      }
    } catch {}
    return 'analysis.md';
  }

  // 한 바퀴 다 나올 때까지 같은 대사가 반복되지 않는 셔플백
  _nextObjectLine(objectId) {
    const pool = OBJECT_LINES[objectId] || OBJECT_LINES.plant;
    if (!this.runtime.lineBags[objectId] || this.runtime.lineBags[objectId].length === 0) {
      const indices = pool.map((_, i) => i);
      for (let i = indices.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [indices[i], indices[j]] = [indices[j], indices[i]];
      }
      this.runtime.lineBags[objectId] = indices;
    }
    const idx = this.runtime.lineBags[objectId].pop();
    return pool[idx];
  }

  _nextTableChatSet() {
    if (!this.runtime.tableBag || this.runtime.tableBag.length === 0) {
      const indices = TABLE_CHATS.map((_, i) => i);
      for (let i = indices.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [indices[i], indices[j]] = [indices[j], indices[i]];
      }
      this.runtime.tableBag = indices;
    }
    const idx = this.runtime.tableBag.pop();
    return TABLE_CHATS[idx];
  }

  // 기억 초기화 (특정 직원 또는 전체 직원)
  resetMemory(roleId = null) {
    const clearRoleWorkSessions = (rid) => {
      delete this.state.sessions.work[rid];
      for (const k of Object.keys(this.state.sessions.work)) {
        if (k.endsWith(`:${rid}`)) delete this.state.sessions.work[k];
      }
    };

    if (roleId) {
      clearRoleWorkSessions(roleId);
      delete this.state.sessions.chat[roleId];
      const st = this.runtime.staff[roleId];
      if (st) {
        st.recentTools = [];
        st.activities = [];
      }
      this._saveState();
      this._broadcast('state', this.getSnapshot());
      return { reset: [roleId], skipped: [] };
    }

    const reset = [];
    const skipped = [];
    for (const st of Object.values(this.runtime.staff)) {
      if (['working', 'thinking'].includes(st.status)) {
        skipped.push(st.name);
        continue;
      }
      clearRoleWorkSessions(st.id);
      delete this.state.sessions.chat[st.id];
      st.recentTools = [];
      st.activities = [];
      reset.push(st.name);
    }
    this._saveState();
    this._broadcast('state', this.getSnapshot());
    return { reset, skipped };
  }

  // 히스토리 전체 초기화 (업무 기록, 직원 기억, 업무 산출물, 사용량 선택 삭제)
  resetData({ tasks = true, memory = true, outputs = true, usage = true } = {}) {
    this.stopAllWork('데이터 초기화 실행');
    const cleared = [];

    if (tasks) {
      this.state.tasks = [];
      this.state.messages = [];
      this.state.taskSeq = 0;
      this.state.msgSeq = 0;
      this.state.projectSeq = 1;
      this.state.projects = [
        {
          id: 'P-0001',
          name: '기본 프로젝트',
          refPath: this.config.projectPath || '',
          outputDir: 'shared/P-0001',
          createdAt: new Date().toISOString(),
          deleted: false
        }
      ];
      this.state.activeProjectId = 'P-0001';
      try {
        if (fs.existsSync(this.eventsFile)) fs.writeFileSync(this.eventsFile, '', 'utf8');
      } catch {}
      for (const st of Object.values(this.runtime.staff)) {
        st.recentTools = [];
        st.activities = [];
        st.bubble = null;
      }
      cleared.push('업무 기록');
    }

    if (memory) {
      this.state.sessions = { work: {}, chat: {} };
      cleared.push('직원 기억');
    }

    if (outputs) {
      try {
        if (fs.existsSync(this.sharedDir)) {
          for (const entry of fs.readdirSync(this.sharedDir)) {
            if (entry === 'RSI') continue; // RSI 진화 연대기 및 세대 기록 보존
            fs.rmSync(path.join(this.sharedDir, entry), { recursive: true, force: true });
          }
        }
        fs.mkdirSync(path.join(this.sharedDir, 'uploads'), { recursive: true });
        fs.mkdirSync(path.join(this.sharedDir, 'P-0001'), { recursive: true });
        fs.mkdirSync(path.join(this.sharedDir, 'RSI'), { recursive: true });
        for (const s of this.config.staff) {
          const outDir = path.join(this.rootDir, 'roles', s.id, 'outputs');
          if (fs.existsSync(outDir)) fs.rmSync(outDir, { recursive: true, force: true });
          fs.mkdirSync(outDir, { recursive: true });
        }
      } catch {}
      cleared.push('업무 산출물');
    }

    if (usage) {
      this.state.usage = {};
      cleared.push('사용량');
    }

    this._saveState();
    this._broadcast('state', this.getSnapshot());
    return { ok: true, cleared };
  }

  stopAllWork(reason = '대표님 중지 요청') {
    for (const roleId of Object.keys(this.runtime.queues)) {
      this.runtime.queues[roleId] = [];
    }
    for (const [roleId, proc] of Object.entries(this.runtime.procs)) {
      if (proc && proc.kill) proc.kill();
      delete this.runtime.procs[roleId];
    }
    for (const st of Object.values(this.runtime.staff)) {
      if (!st.vacation) {
        st.status = 'idle';
        st.statusText = '대기 중';
        st.taskId = null;
      }
    }
    this._broadcast('state', this.getSnapshot());
    return { ok: true, reason };
  }

  // 날짜·범위·태그별 사내 메신저 조회
  queryMessages({ date = '', scope = 'all', tags = [] } = {}) {
    let all = this.state.messages || [];
    if (date && date !== this._todayKey() && fs.existsSync(this.eventsFile)) {
      try {
        const lines = fs.readFileSync(this.eventsFile, 'utf8').split(/\r?\n/);
        all = [];
        for (const l of lines) {
          if (!l.trim()) continue;
          const obj = JSON.parse(l);
          if (obj.kind === 'message') all.push(obj);
        }
      } catch {}
    }

    return all.filter((m) => {
      if (date && m.date && m.date !== date) return false;
      if (scope === 'chat') {
        if (m.type !== 'chat') return false;
      } else if (scope && scope !== 'all') {
        // 프로젝트별 필터: 예전 쪽지는 업무 번호로 프로젝트를 찾아서 분류함
        let pId = m.projectId;
        if (!pId && m.task) {
          const t = (this.state.tasks || []).find((x) => x.id === m.task);
          if (t) pId = t.projectId;
        }
        if (pId !== scope) return false;
      }
      if (Array.isArray(tags) && tags.length > 0) {
        if (!tags.includes(m.type)) return false;
      }
      return true;
    });
  }

  getAvailableDates() {
    const dates = new Set([this._todayKey()]);
    for (const m of this.state.messages || []) {
      if (m.date) dates.add(m.date);
    }
    return Array.from(dates).sort().reverse();
  }

  updateStaffSettings(staffList) {
    const validated = validateStaffUpdate(staffList);
    this.saveLocalConfig({ staff: validated });
    return validated;
  }

  getSnapshot() {
    const staffArr = (this.config.staff || []).map((cfg) => {
      const rt = this.runtime.staff[cfg.id] || {};
      const qLen = (this.runtime.queues[cfg.id] || []).length;
      const todayUsage = this.getUsageSummary().byRole[cfg.id] || { tokens: 0, costUsd: 0, runs: 0 };
      return {
        ...cfg,
        status: rt.status || 'idle',
        statusText: rt.statusText || '대기 중',
        room: rt.room || (cfg.id === 'pm' ? 'leader' : 'main'),
        roomName: ROOM_NAMES[rt.room || (cfg.id === 'pm' ? 'leader' : 'main')] || '메인 사무실',
        homeX: rt.homeX ?? 11,
        homeY: rt.homeY ?? 11,
        x: rt.x ?? rt.homeX ?? 11,
        y: rt.y ?? rt.homeY ?? 11,
        targetX: rt.targetX ?? rt.homeX ?? 11,
        targetY: rt.targetY ?? rt.homeY ?? 11,
        taskId: rt.taskId || null,
        startedAt: rt.startedAt || null,
        lastActiveAt: rt.lastActiveAt || null,
        queuedCount: qLen,
        model: (this.config.models && this.config.models[cfg.id]) || 'sonnet',
        todayTokens: todayUsage.tokens,
        recentTools: rt.recentTools || [],
        activities: (rt.activities || []).slice(0, 30),
        bubble: rt.bubble && rt.bubble.expiresAt > Date.now() ? rt.bubble : null,
        flame: !!(rt.flameUntil && rt.flameUntil > Date.now())
      };
    });

    const activeTask = this.activeTask();
    const pendingApproval = (this.state.tasks || []).find((t) => t.status === 'waiting_approval' && t.approval)?.approval || null;

    return {
      mode: this.mode,
      config: this.getPublicConfig(),
      activeProjectId: this.state.activeProjectId,
      projects: this.state.projects || [],
      liveProjects: this.liveProjects(),
      activeTask,
      tasks: [...(this.state.tasks || [])].reverse().slice(0, 100),
      pendingApproval,
      staff: staffArr,
      messages: (this.state.messages || []).slice(-200),
      availableDates: this.getAvailableDates(),
      usage: this.getUsageSummary(),
      gitWarning: this.runtime.gitWarning,
      rsi: this.rsi ? this.rsi.getPublicState() : null
    };
  }
}

module.exports = { Company };
