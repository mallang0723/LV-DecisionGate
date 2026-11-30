// Keep numeric fields and machine-readable failure categories identical in both languages.
const decision = (failed: string) => (failure: string, scores: string, elapsed: number, usage: string) =>
  `[decision-gate] ${failure ? `${failed}(${failure}) ` : ''}${scores} ${elapsed}ms${usage}`;

export const LOG_MESSAGES = {
  en: {
    ready: '[decision-gate] ready',
    emptyScene: (count: number) => `[decision-gate] empty scene, call skipped (entries ${count})`,
    cacheHit: (count: number) => `[decision-gate] cache hit (entries ${count})`,
    internalError: (name: string) => `[decision-gate] internal error, passed through: ${name}`,
    decision: decision('failed'),
  },
  ko: {
    ready: '[decision-gate] 준비됨',
    emptyScene: (count: number) => `[decision-gate] 빈 장면, 호출 생략 (항목 ${count}개)`,
    cacheHit: (count: number) => `[decision-gate] 캐시 적중 (항목 ${count}개)`,
    internalError: (name: string) => `[decision-gate] 내부 오류, 통과: ${name}`,
    decision: decision('실패'),
  },
};

export type Language = 'en' | 'ko';
export type LanguageSetting = Language | 'auto';
export const HOST_LANGUAGE_KEY = 'lumiverse-ui-language';
export function readHostLanguage(): string | null {
  try { return globalThis.localStorage?.getItem(HOST_LANGUAGE_KEY) ?? null; } catch { return null; }
}
export function resolveLanguage(setting: LanguageSetting, hostLanguage = readHostLanguage()): Language {
  return setting === 'auto' ? (hostLanguage === 'ko' ? 'ko' : 'en') : setting;
}
export const messages = {
  en: {
    title: 'Decision Gate', settings: 'Settings', enabled: 'Enable gate', connection: 'Decision connection',
    defaultConnection: 'Default Decision connection', history: 'Recent messages (1–50)', timeout: 'Timeout (ms)',
    failOpen: 'Keep require entries on evaluation failure', logging: 'Log decisions', logLanguage: 'Log language',
    uiLanguage: 'Interface language', auto: 'Auto', english: 'English', korean: '한국어', save: 'Save', saved: 'Saved',
    loading: 'Loading…', error: 'Could not complete the request. Check permissions and retry.',
    settingsAdminOnly: 'Only administrators can change shared settings.',
    books: 'World books', chooseBook: 'Choose a world book', entries: 'Entries', keys: 'Keys', on: 'Enabled', off: 'Disabled',
    mode: 'Mode', trigger: 'Trigger — activate when passing', require: 'Require — block when failing',
    statement: 'Condition statement', threshold: 'Threshold', remove: 'Remove gate', removed: 'Gate removed',
    empty: 'No items on this page.', previous: 'Previous', next: 'Next', refresh: 'Refresh',
    score: 'Last score in current chat', noScore: 'Not evaluated', failedScore: 'Evaluation failed',
    invalid: 'Enter a nonempty condition and a finite threshold.', pending: 'Saving…',
    unavailable: 'Saved connection (not on this page)', scoreHint: 'Refresh after evaluation to reload scores. Cleared when the extension restarts.',
    entryHint: 'Attach the book to the chat or character and enable the entry in Lumiverse. Only gate metadata is edited here.',
    page: 'Page', total: 'Total', settingsHint: 'Saved settings apply to the next evaluation. Operator installations share settings.',
  },
  ko: {
    title: '판단 게이트', settings: '설정', enabled: '게이트 사용', connection: 'Decision 연결',
    defaultConnection: '기본 Decision 연결', history: '최근 메시지 수 (1–50)', timeout: '제한 시간 (ms)',
    failOpen: '판단 실패 시 require 항목 유지', logging: '판단 로그 기록', logLanguage: '로그 언어',
    uiLanguage: '화면 언어', auto: '자동', english: 'English', korean: '한국어', save: '저장', saved: '저장됨',
    loading: '불러오는 중…', error: '요청을 완료하지 못했습니다. 권한을 확인하고 다시 시도하세요.',
    settingsAdminOnly: '공유 설정은 관리자만 바꿀 수 있어요.',
    books: '월드북', chooseBook: '월드북 선택', entries: '항목', keys: '키워드', on: '활성', off: '비활성',
    mode: '모드', trigger: 'Trigger — 통과 시 활성화', require: 'Require — 실패 시 차단',
    statement: '판단 문장', threshold: '임계값', remove: '게이트 제거', removed: '게이트 제거됨',
    empty: '이 페이지에 항목이 없습니다.', previous: '이전', next: '다음', refresh: '새로 고침',
    score: '현재 채팅의 최근 점수', noScore: '판단 기록 없음', failedScore: '판단 실패',
    invalid: '비어 있지 않은 판단 문장과 유효한 임계값을 입력하세요.', pending: '저장 중…',
    unavailable: '저장된 연결 (현재 페이지에 없음)', scoreHint: '판단 후 새로 고침으로 점수를 불러오세요. 확장 재시작 시 초기화됩니다.',
    entryHint: 'Lumiverse에서 월드북을 채팅이나 캐릭터에 연결하고 항목을 활성화하세요. 여기서는 게이트 메타데이터만 편집합니다.',
    page: '페이지', total: '전체', settingsHint: '저장한 설정은 다음 판단부터 적용됩니다. 운영자 설치는 설정을 공유합니다.',
  },
} as const;
export type MessageKey = keyof typeof messages.en;
export function translate(language: Language, key: MessageKey): string { return messages[language][key]; }
