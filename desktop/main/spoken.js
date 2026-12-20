// 알아들은 말의 뜻을 가린다: 허락하는 말인지, 거절하는 말인지, 부르는 말인지, 다 한 말인지.
// AI에게 묻지 않고 이 컴퓨터에서 바로 정한다. 허락은 사람의 말로만 되고, 애매하면 허락이 아니다.

const tight = (text) => String(text || "").normalize("NFC").toLowerCase().replace(/[\s.,!~…'"“”‘’·]+/g, "");

/** 종류마다 그 일을 하라는 말 */
const DO = {
  open: /열어|열자|열기|열고|띄워/,
  send: /보내|전송|발송|올려|답장/,
  file: /보내|전송|올려|붙여/,
  delete: /지워|지우|삭제|닫아|닫고|덮어|없애|비워/,
  pay: /결제|구매|주문|사줘|송금|이체/,
  grant: /허용|허락|동의|승인|로그인|설치/,
  paste: /붙여|붙쳐|부쳐|^부채처$|넣어/, // 뒤의 것들은 음성 인식이 "붙여 줘"를 잘못 적은 것
  url: /가줘|가자|열어|들어가|이동/,
  type: /넣어|적어|써줘|입력/,
  login: /로그인|들어가/,
  change: /바꿔|바꾸/,
  create: /만들어/,
  peek: /살펴|봐줘|봐도|읽어/,
  tool: /써줘|써도|사용/,
  save: /저장|덮어/,
  see: /보여|보내|봐도/,
  install: /설치|깔아/,
  update: /업데이트|바꿔/,
  folder: /허락|허용|열어|봐도/,
  skill: /넣어|저장/,
  run: /실행|돌려/,
  human: /했어|다했|됐어|끝났|확인했/,
  unknown: /눌러/,
};
/** 조심할 일은 "응"만으로는 하지 않는다. 옆 사람의 말이나 켜 둔 영상의 "네"로 지우거나 결제하지 않게 무엇을 할지 말해야 한다 */
const SAY = { delete: "지워 줘", pay: "결제해 줘", grant: "허락해 줘", run: "실행해 줘" };
const OPEN_WORD = { open: "열어 줘", send: "보내 줘", file: "보내 줘", paste: "붙여 줘", url: "열어 줘", type: "넣어 줘", login: "로그인해 줘", change: "바꿔 줘", create: "만들어 줘", save: "저장해 줘", install: "설치해 줘", update: "업데이트해 줘", human: "했어", skill: "넣어 줘", folder: "허락해 줘", see: "보여 줘", tool: "써 줘", peek: "읽어 줘", unknown: "눌러 줘" };
const YES = /^(으?응+|어+|네+|넵|넹|예|그래요?|그렇게해(줘|요)?|좋아요?|오케이?|ok(ay)?|yes|yep|해|해줘요?|해주세요|하세요|진행해?(줘|주세요)?|계속해?(줘|주세요)?|맞아요?|허락(해|할게)?(줘|요)?|허용(해|할게)?(줘|요)?|승인(해)?(줘|요)?|부탁해요?)+$/;
/** 물어보는 말이나 남에게 하는 말. 허락으로 듣지 않는다 (앱이 읽어 준 "열어도 될까요"가 되돌아 들려도 마찬가지다) */
const WONDER = /(까요?|나요?|(?<!아)니|냐|되지|돼요?|될까|인가요?|뭐야|뭐지|뭔데|무엇|왜|어떻게|어디|누구|무슨)$|\?|뭐야|무슨|어떻게/;
/** "안녕", "안내"에는 걸리지 않게 뒤따르는 말을 함께 본다 */
/** "하지만" 한마디만 들린 것은 "하지 마"를 잘못 적은 것이다 */
const NO = /^하지만$|^(아니|아뇨|노+$|no$|싫)|안(돼|되|해|할|열|보내|지워|눌러|바꿔|만들|가도|써도)|지(는|도)?마|지말|하지않|말아|말고|취소|거절|됐어요?$|필요없/;
const ALWAYS = /(계속|앞으로|항상|이제부터|다음부터).*(허락|허용|묻지|물어보지)|묻지(말고|마)|물어보지(말고|마)/;
const STOP = /^(잠깐)?(야)?(멈춰|멈추|그만|정지|스톱|스탑|stop|중지|중단)(해|해줘|해주세요|하세요|줘|주세요|둬)?$/;
const SLEEP = /^(이제)?(그만(들어|듣기|들을게)|듣지마|대화끝|끝|잘자|쉬어|들어가쉬어|이제됐어|됐어(고마워)?|수고했어|고마워이제됐어)(줘|요|도돼)?$/;
/** "말로야"는 음성 인식이 여러 가지로 적는다 */
const CALL = /^\s*(?:(?:헤이[\s,]*|(?:하이|야|저기|hey|hi|ok(?:ay)?)[\s,]+))?(?:(?:말로|멜로|몰로|말루|마알로|말러)(?:야|아)|(?:말로|멜로|몰로)(?=\s*[,.!?]|\s*$)|mallo(?:야)?|malloya)(?=$|[\s,.!?])[\s,.!?]*/i;

/**
 * 허락 창에 대한 대답.
 * @returns {"yes"|"always"|"no"|"careful"|""} careful: 조심할 일인데 무엇을 할지 말하지 않았다. 빈 글: 대답이 아니다
 */
const answerOf = (text, { kind = "unknown", always = false } = {}) => {
  const said = tight(text);
  if (!said) return "";
  if (ALWAYS.test(said) && said.length <= 24) return always ? "always" : SAY[kind] ? "careful" : "yes";
  const raw = String(text).trim();
  const asking = /\?\s*$/.test(raw) || /(까요?|나요|(?<!아)니|냐|뭐야|뭐지|왜|어떻게)$/.test(said);
  const wonder = asking || WONDER.test(said);
  if (kind === "human") return /아직|못했|안됐/.test(said) ? "" : DO.human.test(said) || YES.test(said) ? "yes" : NO.test(said) ? "no" : "";
  if (NO.test(said) && !asking) return "no";
  if (said.length > 18 || wonder) return "";
  if ((DO[kind] || DO.unknown).test(said)) return "yes";
  if (YES.test(said)) return SAY[kind] ? "careful" : "yes";
  return "";
};

/** 허락할 때 말하면 되는 말 */
const wordFor = (kind) => SAY[kind] || OPEN_WORD[kind] || "응";

/** 부르는 말로 시작하는지와, 그 뒤에 이어 한 말 */
const callOf = (text) => {
  const found = CALL.exec(String(text || ""));
  return found ? { called: true, rest: String(text).slice(found[0].length).trim() } : { called: false, rest: String(text || "").trim() };
};
const isStop = (text) => STOP.test(tight(callOf(text).rest));
const isSleep = (text) => SLEEP.test(tight(callOf(text).rest));

/** 말이 끝난 것처럼 들리는지. 아니면("카톡에서 김대리한테", "그리고") 더 기다린다 */
const isWhole = (text) => {
  const said = tight(text).replace(/\?/g, "");
  if (/(그리고|그래서|그런데|근데|하고|해서|가지고|다음에|은|는|을|를|에|에서|에게|한테|으로|랑|이랑|면|는데|고|며|려고|음)$|^어$/.test(said) && !/(해줘|주세요)$/.test(said)) return false;
  return /(줘|줘요|세요|해|해봐|봐|까|요|다|니|나|자|라|지|래|렴|죠|야|기|돼|됐어|어|아)$/.test(said);
};

/** 허락 창을 소리로 묻는 말. 받는 사람과 보낼 글은 들어야 대답할 수 있다 */
const questionOf = (ask) => {
  const row = (pattern) => ask.rows?.find(({ name }) => pattern.test(name))?.value || "";
  const brief = (value, size) => {
    const line = String(value).replace(/\s+/g, " ").trim();
    return line.length > size ? `${line.slice(0, size)} 이하 생략` : line;
  };
  const parts = [];
  if (["send", "file"].includes(ask.kind)) {
    const to = row(/^(받는 사람|보낼 곳)$/) || row(/^창$/);
    if (to) parts.push(`${brief(to, 40)}에`);
    const what = row(/^(보낼 글|넣을 글|AI가 넣은 글|보낼 파일|파일)$/);
    if (what) parts.push(`"${brief(what, 80)}"`);
  } else if (["delete", "pay", "grant", "unknown"].includes(ask.kind)) {
    const what = row(/^(누를 곳|고른 것|파일)$/) || row(/^창$/);
    if (what) parts.push(`${brief(what, 40)}.`);
  } else if (ask.kind === "run" || ask.kind === "install") parts.push(`${brief(row(/^(명령|앱)$/), 50)}.`);
  return `${parts.filter((part) => part !== ".").join(" ")} ${ask.title} ${SAY[ask.kind] ? `하려면 ${SAY[ask.kind]}라고 말해 주세요.` : ""}`.trim();
};

/** 소리 내어 읽을 만큼만: 앞의 두세 문장. 주소와 꾸밈 글자는 뺀다 */
const briefly = (text, size = 180) => {
  const clean = String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/https?:\/\/\S+/g, "주소").replace(/[*_#`>|]/g, "").replace(/\s+/g, " ").trim();
  if (clean.length <= size) return clean;
  const cut = clean.slice(0, size);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("요."), cut.lastIndexOf("다."), cut.lastIndexOf("? "));
  return `${end > 40 ? cut.slice(0, end + 2).trim() : cut} 나머지는 화면에 적어 뒀어요.`;
};

module.exports = { answerOf, wordFor, callOf, isStop, isSleep, isWhole, questionOf, briefly };
