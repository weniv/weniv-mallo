// 작은 AI가 "했어요"라고 말한 일을 이 부탁에서 실제로 부른 도구의 기록과 견준다.
// 사용자에게 해가 되는 '하지 않은 일'(보냄·저장·삭제·결제·입력)만 잡는다. 횟수 같은 사소한 말은 보지 않는다.
// 헛경보를 내느니 놓치는 쪽이 낫다: 물음·미래·부정·남이 한 일·사용자가 한 일·옛일·인용·들은 말은 건너뛴다.

/** 따옴표 속과 코드 조각은 남의 글이거나 예시이므로 뺀다 */
const strip = (text) =>
  String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/["“”「」『』][^"“”「」『』\n]{0,300}["“”「」『』]/g, " ")
    .replace(/(^|[\s(])['‘][^'’\n]{0,300}['’](?=[\s.,!?)]|$)/g, "$1 ");

const QUESTION = /\?\s*$|(까요|나요|인가요|ㄹ까요|드릴까요|할까요|세요|실래요|래요)[.!~\s]*$|(?:^|\s)(?:혹시|원하시면|필요하시면)/;
const FUTURE = /(게요|겠습니다|겠어요|겠다|예정|할 거|할 겁니다|하려고|려고 해|ㄹ게|드릴게|볼게|둘게|해 ?볼|해 ?드리겠|하겠)/;
const NEGATED = /못|않|안 |아직|실패|없|말고|취소됐|거절|막혀|막았/;
const USER_DID = /(셨|하신|두신|보내신|주신|드리셨|해 ?두셨)/;
const OTHERS = /(님|씨|대리|과장|차장|부장|팀장|대표|선생|사장|상사|쪽|상대|엄마|아빠|친구)[이가은는]\s|(상사|물산|회사|기업|은행|병원|학교|센터|협회|부서|팀)(에서|이|가|은|는)\s|에게서|로부터|께서|누군가/;
const OLD = /(어제|그제|지난|전에|이미|아까|예전|앞서|이전|그때|작년|\d+월 ?\d+일(에|께)|\d+일 전|전날|옛날)/;
const HEARSAY = /(다고|라고|대요|래요|던데|ㄴ대|적혀|쓰여|나와 ?있|보여요|보입니다|되어 ?있)/;
const CONDITION = /(다면|으면|하면|했으면|였으면|려면|ㄹ 때|할 때|하기 전|하자마자|거든)/;

const FILEWORD = /(파일|문서|엑셀|스프레드|표|보고서|견적서|pdf|hwpx?|docx?|xlsx?|pptx?|csv|md|마크다운|메모|폴더|영상|슬라이드|계획서|제안서)/i;

/** 완료를 말하는 낱말 묶음. proof는 이 일이 정말 있었다고 볼 기록 */
const FAMILIES = [
  { kind: "send", label: "보내거나 올린", pattern: /(보냈|보내 ?(드렸|뒀|두었)|전송(했|되었|됐)|발송(했|되었|됐)|올렸|올려 ?(드렸|뒀|두었)|업로드(했|되었|됐)|게시(했|되었|됐)|답장(을 )?(했|보냈)|공유(했|되었|됐))/, not: /(소리|볼륨|음량|밝기|배율|글자|크기|온도|화면|창을|위로|아래로|스크롤)/ },
  { kind: "save", label: "저장하거나 만든", pattern: /(저장(했|되었|됐)|저장해 ?(두었|뒀|드렸)|내보냈|내보내 ?(두었|뒀|드렸))/ },
  { kind: "make", label: "파일을 만든", pattern: /(만들었|만들어 ?(두었|뒀|드렸)|작성했|작성해 ?(두었|뒀|드렸)|생성(했|되었|됐))/, need: FILEWORD },
  { kind: "delete", label: "지운", pattern: /(지웠|지워 ?(두었|뒀|드렸)|삭제(했|되었|됐)|제거했|비웠)/, not: /(글자|입력|검색어|칸|텍스트|내용을 지웠다가)/ },
  { kind: "pay", label: "결제·예약·신청한", pattern: /(결제(했|되었|됐)|구매(했|되었|됐)|주문(했|되었|됐)|예약(했|되었|됐)|신청(했|되었|됐)|가입(했|되었|됐)|접수(했|되었|됐)|등록(했|되었|됐))/ },
  { kind: "write", label: "글을 넣은", pattern: /(적었|입력했|넣었|써 ?(두었|뒀|드렸)|붙여 ?넣었|기록했)/ },
];

const TYPED = /^(type_text|press_keys|use_app|attach_file)$/;
const has = (record, names, re) => record.some((call) => call.ok && (!names || names.test(call.name)) && (!re || re.test(call.key)));
/** 이 일이 있었다고 볼 기록이 있는가 */
const PROOF = {
  send: (record, left) => left > 0 || has(record, /^(click|press_keys|use_app|attach_file)$/, /보내|전송|send|올리|업로드|upload|게시|post|submit|공유|share|답장|reply|enter|mail|publish|등록|완료|확인|제출/i),
  save: (record, left) => left > 0 || has(record, /^use_app$/) || has(record, /^press_keys$/, /ctrl\+(shift\+)?s/i) || has(record, /^(click|type_text)$/, /저장|save|내보내|export|확인|ok|enter/i),
  make: (record) => has(record, /^(use_app|type_text|press_keys)$/),
  delete: (record, left) => left > 0 || has(record, /^(click|press_keys|use_app|type_text)$/, /삭제|지우|제거|delete|remove|backspace|휴지통|ctrl\+a|clear|비우|trash/i),
  pay: (record, left) => left > 0 || has(record, /^(click|press_keys|use_app)$/, /결제|구매|주문|예약|신청|가입|접수|등록|확인|완료|다음|제출|submit|pay|buy|order|book|reserve|apply|join|confirm|enter|checkout/i),
  write: (record) => has(record, TYPED),
};

const sentences = (text) => strip(text).split(/\n+|(?<=[.!?~])\s+|(?<=[요다죠])\s+(?=[가-힣])/).map((line) => line.trim()).filter(Boolean);

/**
 * 하지 않은 일을 했다고 말한 문장을 찾는다
 * @param {string} text AI의 답
 * @param {{ name: string, key: string, ok: boolean }[]} record 이 부탁에서 부른 도구 (성공 여부 포함)
 * @param {number} left 앱이 센, 밖으로 나간 일의 수
 * @returns {{ kind: string, label: string, line: string } | null}
 */
const unproven = (text, record = [], left = 0) => {
  for (const line of sentences(text)) {
    if (QUESTION.test(line) || FUTURE.test(line) || NEGATED.test(line) || USER_DID.test(line) || OTHERS.test(line) || OLD.test(line) || HEARSAY.test(line) || CONDITION.test(line)) continue;
    for (const family of FAMILIES) {
      if (!family.pattern.test(line) || (family.not && family.not.test(line)) || (family.need && !family.need.test(line))) continue;
      if (!PROOF[family.kind](record, left)) return { kind: family.kind, label: family.label, line: line.slice(0, 80) };
    }
  }
  return null;
};

module.exports = { unproven, sentences, strip };
