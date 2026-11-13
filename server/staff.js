'use strict';

/**
 * 직원(역할) 및 컬러/스프라이트 팔레트 관리 모듈 (server/staff.js)
 * - 10가지 이름표 색상 (흰 글씨 대비 3.2 이상)
 * - 12가지 캐릭터 스프라이트 (여 6, 남 6)
 * - 직원 설정 수정, 채용(디자이너 등), 해고, 휴가 설정 지원
 */

const STAFF_COLORS = [
  { name: '코랄', hex: '#D9706A', contrast: 3.24 },
  { name: '피치', hex: '#CF7A50', contrast: 3.20 },
  { name: '머스타드', hex: '#A8862A', contrast: 3.44 },
  { name: '세이지', hex: '#579970', contrast: 3.39 },
  { name: '민트', hex: '#3A9A90', contrast: 3.38 },
  { name: '스카이', hex: '#4F94D4', contrast: 3.22 },
  { name: '라벤더', hex: '#8A7BD6', contrast: 3.57 },
  { name: '라일락', hex: '#B06FC4', contrast: 3.55 },
  { name: '로즈', hex: '#D46A92', contrast: 3.35 },
  { name: '슬레이트', hex: '#6F86A6', contrast: 3.73 }
];

const CHARACTER_SPRITES = [
  { id: 'char_01', label: '캐릭터 1 (여·단발 오피스)', gender: '여', hair: '#3B2820', top: '#E8A850', bottom: '#364152' },
  { id: 'char_02', label: '캐릭터 2 (여·롱헤어 라벤더)', gender: '여', hair: '#2B2233', top: '#8A7BD6', bottom: '#2F3640' },
  { id: 'char_03', label: '캐릭터 3 (여·포니테일 세이지)', gender: '여', hair: '#5A3825', top: '#579970', bottom: '#3A423D' },
  { id: 'char_04', label: '캐릭터 4 (여·웨이브 로즈)', gender: '여', hair: '#4A2C2A', top: '#D46A92', bottom: '#333942' },
  { id: 'char_05', label: '캐릭터 5 (여·보브컷 민트)', gender: '여', hair: '#23272E', top: '#3A9A90', bottom: '#2E383B' },
  { id: 'char_06', label: '캐릭터 6 (여·번헤어 피치)', gender: '여', hair: '#6A4028', top: '#CF7A50', bottom: '#3B3532' },
  { id: 'char_07', label: '캐릭터 7 (남·깔끔 스카이)', gender: '남', hair: '#252A34', top: '#4F94D4', bottom: '#2C333E' },
  { id: 'char_08', label: '캐릭터 8 (남·캐주얼 코랄)', gender: '남', hair: '#3E2C23', top: '#D9706A', bottom: '#343A40' },
  { id: 'char_09', label: '캐릭터 9 (남·안경 슬레이트)', gender: '남', hair: '#1E2229', top: '#6F86A6', bottom: '#2B3038' },
  { id: 'char_10', label: '캐릭터 10 (남·가르마 머스타드)', gender: '남', hair: '#4B3621', top: '#A8862A', bottom: '#32363B' },
  { id: 'char_11', label: '캐릭터 11 (남·스포츠 세이지)', gender: '남', hair: '#222629', top: '#4E8C6F', bottom: '#2A3136' },
  { id: 'char_12', label: '캐릭터 12 (남·댄디 라일락)', gender: '남', hair: '#362B38', top: '#B06FC4', bottom: '#2E2B36' }
];

const DEFAULT_STAFF = [
  {
    id: 'pm',
    roleName: '총괄',
    name: '지화자',
    gender: '여',
    sprite: 'char_01',
    color: '#A8862A',
    colorName: '머스타드',
    habit: '차분하고 단호한 팀장. "오케이 가보자고"를 즐겨 씀.',
    active: true,
    vacation: false,
    core: true
  },
  {
    id: 'analyst',
    roleName: '기획',
    name: '나갑돌',
    gender: '남',
    sprite: 'char_07',
    color: '#4F94D4',
    colorName: '스카이',
    habit: '꼼꼼하고 분석적임. "TMI인데"로 말을 꺼내는 버릇이 있음.',
    active: true,
    vacation: false,
    core: true
  },
  {
    id: 'reviewer',
    roleName: '개발검토',
    name: '이옥분',
    gender: '여',
    sprite: 'char_02',
    color: '#8A7BD6',
    colorName: '라벤더',
    habit: '직설적이지만 따뜻함. 개발 분석과 코드 검토를 맡으며 "이거 레전드"라는 말을 씀.',
    active: true,
    vacation: false,
    core: true
  },
  {
    id: 'developer',
    roleName: '개발',
    name: '마금례',
    gender: '여',
    sprite: 'char_03',
    color: '#579970',
    colorName: '세이지',
    habit: '밝고 에너지 넘침. "헐 대박", "미쳤다" 같은 감탄사를 씀.',
    active: true,
    vacation: false,
    core: true
  },
  {
    id: 'tester',
    roleName: '테스트',
    name: '임춘배',
    gender: '남',
    sprite: 'char_08',
    color: '#D9706A',
    colorName: '코랄',
    habit: '느긋하고 의심이 많음. 엣지 케이스를 찾으며 "음... 이거 킹받는데요?"라고 함.',
    active: true,
    vacation: false,
    core: true
  }
];

const HIREABLE_TEMPLATES = {
  designer: {
    id: 'designer',
    roleName: '디자인',
    name: '한소희',
    gender: '여',
    sprite: 'char_04',
    color: '#D46A92',
    colorName: '로즈',
    habit: '감각적이고 디테일에 강함. "핏이 딱 사는데요?"라는 표현을 씀.',
    active: true,
    vacation: false,
    core: false
  }
};

function normalizeStaffList(rawList) {
  const base = Array.isArray(rawList) && rawList.length ? rawList : DEFAULT_STAFF;
  return base.map((item) => {
    const def = DEFAULT_STAFF.find((d) => d.id === item.id) || HIREABLE_TEMPLATES[item.id] || {};
    const colorObj = STAFF_COLORS.find((c) => c.hex.toLowerCase() === String(item.color || def.color || '').toLowerCase()) || STAFF_COLORS[0];
    return {
      id: item.id,
      roleName: item.roleName || def.roleName || item.id,
      name: (item.name || def.name || item.id).trim(),
      gender: item.gender || def.gender || '여',
      sprite: item.sprite || def.sprite || 'char_01',
      color: colorObj.hex,
      colorName: colorObj.name,
      habit: item.habit !== undefined ? item.habit : (def.habit || ''),
      active: item.active !== undefined ? !!item.active : true,
      vacation: !!item.vacation,
      core: def.core !== undefined ? def.core : (item.id !== 'designer')
    };
  });
}

function validateStaffUpdate(staffList) {
  if (!Array.isArray(staffList) || !staffList.length) {
    throw new Error('직원 목록이 비어 있음.');
  }
  const seenNames = new Set();
  for (const s of staffList) {
    if (!s.name || !String(s.name).trim()) {
      throw new Error(`${s.roleName || s.id} 직원의 이름을 입력해 주세요.`);
    }
    const clean = String(s.name).trim();
    if (seenNames.has(clean)) {
      throw new Error(`직원 이름이 겹침: "${clean}" (서로 다른 이름으로 지정해 주세요)`);
    }
    seenNames.add(clean);
  }
  return normalizeStaffList(staffList);
}

module.exports = {
  STAFF_COLORS,
  CHARACTER_SPRITES,
  DEFAULT_STAFF,
  HIREABLE_TEMPLATES,
  normalizeStaffList,
  validateStaffUpdate
};
