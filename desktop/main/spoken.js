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
const NO = /^하지만$|^(아니|아뇨|노+$|no$|싫)|안(돼|되|해|할|합|열|보내|지워|눌러|바꿔|만들|가도|써도)|지(는|도)?마|지말|하지않|말아|말고|취소|거절|됐어요?$|필요없/;
/** 하고 나면 되돌리기 어려운 일. 문장 전체가 아는 말일 때만 허락으로 듣는다 ("보내기 전에 읽어 줘", "김대리가 보내 줘", "그거 빼고 지워 줘"는 허락이 아니다) */
const FIRM = new Set(["send", "file", "delete", "pay", "grant", "login", "install", "update", "save", "folder", "run", "unknown"]);
/** 되돌리기 어려운 일에서 하라는 낱말 앞에 올 수 있는 말 */
const HEAD = /^(으?응|네|어|그래|좋아|오케이|알았어|그럼|이제|지금|바로|빨리|그냥|좀|이거|그거|이것|이|그|원래|파일|메일|메시지|문자|글|답장|버튼|단추|명령|앱|계정|폴더|을|를|에|로|으로)*$/;
/** 하라는 낱말 뒤에 올 수 있는 말. 다른 말이 이어지면 다른 부탁이거나 옮긴 말이다. "쳐"는 음성 인식이 "줘"를 잘못 적은 것 */
const TAIL = /^(버튼|단추|으로|을|를|눌러|진행|시켜|처리|넣어|써|버려|해|줘|쳐$|주세요|주십시오|봐$|라$|요|으?응|네|그래|좋아|고마워|부탁|빨리|바로|지금)*$/;
/** 이름만으로는 하라는 말이 아니다: "결제", "삭제" */
const NOUN = /^(전송|발송|답장|삭제|결제|구매|주문|송금|이체|허용|허락|동의|승인|로그인|설치|저장|실행|업데이트|입력|이동|사용|지우|닫고|바꾸)$/;
const URGES = /해|줘|쳐|주세요|주십시오|시켜|눌러/;
/** 지금 하라는 말이 아니다 */
const LATER = /나중|이따|다음에|내일|모레|아직|기전|끝나고|확인하고|보고나서|(하|되|오|끝나|으)면|잠깐|잠시|기다려/;
const NOT_NOW = /(못|왜|누가|절대|그만|내가|제가|직접)$/;
/** 하려는 일을 다시 들려 달라는 말 */
const AGAIN = /(읽어|말해|말씀해|얘기해|들려|알려)(줘|줘요|주세요|줄래|봐)$|^(뭐라고|못들었어|다시)/;
const ALWAYS = /(계속|앞으로|항상|이제부터|다음부터).*(허락|허용)(해|할게)?(줘|줘요|주세요|요)?$|(묻지|물어보지)(말고|마|마세요|말아줘|말아주세요|말고계속해줘)$/;
const STOP = /^(잠깐)?(야)?(멈춰|멈추|그만|정지|스톱|스탑|stop|중지|중단)(해|해줘|해주세요|하세요|줘|주세요|둬)?$/;
const SLEEP = /^(이제)?(그만(들어|듣기|들을게)|듣지마|대화끝|끝|잘자|쉬어|들어가쉬어|이제됐어|됐어(고마워)?|수고했어|고마워이제됐어)(줘|요|도돼)?$/;
/** "말로야"는 음성 인식이 여러 가지로 적는다 */
const CALL = /^\s*(?:(?:헤이[\s,]*|(?:하이|야|저기|hey|hi|ok(?:ay)?)[\s,]+))?(?:(?:말로|멜로|몰로|말루|마알로|말러)(?:야|아)|(?:말로|멜로|몰로)(?=\s*[,.!?]|\s*$)|mallo(?:야)?|malloya)(?=$|[\s,.!?])[\s,.!?]*/i;

/** 그 일을 지금 하라는 말인지. firm이면 앞말까지 모두 아는 말이어야 한다 */
const orders = (text, word, firm) => {
  if (LATER.test(text)) return false;
  const said = text.replace(/^(.+?)\1+$/, "$1"); // "보내 줘. 보내 줘."
  return [...said.matchAll(new RegExp(word.source, "g"))].some((found) => {
    const head = said.slice(0, found.index);
    const tail = said.slice(found.index + found[0].length);
    if (firm ? !HEAD.test(head) : NOT_NOW.test(head)) return false;
    if (/^(허용|허락|동의|승인)$/.test(found[0]) && /^(할게|해줄게)요?$/.test(tail)) return true;
    return TAIL.test(tail) && (!NOUN.test(found[0]) || URGES.test(tail));
  });
};

/**
 * 허락 창에 대한 대답.
 * @returns {"yes"|"always"|"no"|"careful"|"again"|""} careful: 무엇을 할지 말해야 하는 일인데 "응"이라고만 했다. again: 다시 들려 달라고 한다. 빈 글: 대답이 아니다
 */
const answerOf = (text, { kind = "unknown", always = false, runs = false } = {}) => {
  const said = tight(text);
  if (!said) return "";
  const strict = !!SAY[kind] || (runs && kind !== "open");
  const raw = String(text).trim();
  const asking = /\?["'”’\s]*$/.test(raw) || /(까요?|나요|(?<!아)니|냐|뭐야|뭐지|왜|어떻게)$/.test(said);
  if (ALWAYS.test(said) && said.length <= 24 && !asking) return always ? "always" : strict ? "careful" : "yes";
  const wonder = asking || WONDER.test(said);
  if (kind === "human") return asking || /아직|못했|안됐/.test(said) ? "" : DO.human.test(said) || YES.test(said) ? "yes" : NO.test(said) ? "no" : "";
  if (NO.test(said) && !asking) return "no";
  const word = DO[kind] || DO.unknown;
  const firm = FIRM.has(kind) || !DO[kind];
  const brief = said.length <= 18 && !wonder;
  if (brief && orders(said, word, firm)) return "yes";
  if (AGAIN.test(said) && said.length <= 24) return "again";
  // "어…" 하고 망설이는 소리로 되돌리기 어려운 일을 하지 않는다
  if (!brief || (firm && /^어+$/.test(said))) return "";
  if (YES.test(said)) return strict ? "careful" : "yes";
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
const detailsOf = (ask) => {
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
  else if (ask.kind === "open") parts.push(`${brief(row(/^(고른 것|파일)$/) || row(/^(누를 곳|넣어 둔 글)$/), 60)}.`);
  else if (ask.kind === "url") parts.push(`${brief(row(/^주소$/), 60)}.`);
  else if (FIRM.has(ask.kind)) parts.push(`${brief(row(/파일|폴더|앱|사이트|자리/), 50)}.`);
  return parts.filter((part) => part !== ".").join(" ");
};
const questionOf = (ask) => `${detailsOf(ask)} ${ask.title} ${SAY[ask.kind] ? `하려면 ${SAY[ask.kind]}라고 말해 주세요.` : ""}`.trim();

/** 읽을 글: 주소와 꾸밈 글자는 뺀다 */
const plain = (text) => String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/https?:\/\/\S+/g, "주소").replace(/[*_#`>|]/g, "").replace(/\s+/g, " ").trim();
/** 한 번에 읽을 만큼만: 앞의 두세 문장과, 남은 글 */
const portion = (text, size = 180) => {
  const clean = plain(text);
  if (clean.length <= size) return { now: clean, later: "" };
  const cut = clean.slice(0, size);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("요."), cut.lastIndexOf("다."), cut.lastIndexOf("? "));
  const at = end > 40 ? end + 2 : size;
  return { now: clean.slice(0, at).trim(), later: clean.slice(at).trim() };
};

/**
 * 일을 시키는 말이 아니라 mallo에게 바로 하는 말. 그 말만 했을 때만 알아듣는다 ("메일 다시 읽어 줘"는 시키는 일이다).
 * status 어디까지 했는지 / again 다시 말하기 / more 이어서 읽기 / unfold·fold 대화 펴고 접기 / bigger·smaller 글씨 크게·원래대로
 */
const PLEASE = "(줘|줘요|주세요|줄래|봐|봐요)";
const WANTS = {
  status: /^(지금)?(일)?(어디까지(했어|됐어|왔어|하고있어)|얼마나(했어|됐어|남았어|더걸려|걸려)|뭐하고있어|뭐해|뭐하는중이야|뭐하는거야|잘(돼가|되고있어|하고있어)|아직(이야|멀었어|도해|도하고있어|안끝났어|안됐어)|다(했어|됐어)|끝났어)요?$/,
  again: new RegExp(`^((방금|아까)(한말|한거|거)?|그거)?(다시|한번더|한번만더|다시한번)(말해|말씀해|얘기해|읽어|들려)${PLEASE}$|^(뭐라고(했어|그랬어|했지)?|못들었어|잘못들었어|안들렸어)요?$`),
  more: new RegExp(`^(계속|이어서|마저|나머지|나머지도|끝까지|더|전부|다)(계속|마저|다|더)?(읽어|말해|들려|얘기해)${PLEASE}$`),
  unfold: new RegExp(`^(대화|대화창|창|답|화면)?(을|를|좀)?(펼쳐|펴)${PLEASE}$`),
  fold: new RegExp(`^(대화|대화창|창|답|화면)?(을|를|좀)?접어${PLEASE}$`),
  bigger: new RegExp(`^(글씨|글자)(를|좀|더)*(크게(해|보여)?|키워)${PLEASE}?$|^크게(보기|보여${PLEASE}|보기켜${PLEASE})$`),
  smaller: new RegExp(`^(글씨|글자)(를|좀|다시)*(작게|원래대로|줄여)(해|보여)?${PLEASE}?$|^(작게보여${PLEASE}|크게보기꺼${PLEASE})$`),
};
const wantOf = (text) => {
  const said = tight(callOf(text).rest).replace(/\?/g, "");
  return Object.keys(WANTS).find((name) => WANTS[name].test(said)) || "";
};

/** 일하는 중에 어디까지 했는지 물으면 하는 말 */
const statusLine = ({ step = "", at = 0 } = {}, now = Date.now()) => {
  const minutes = at ? Math.floor((now - at) / 60_000) : 0;
  return `${plain(step) || "생각하고 있어요"}. ${minutes ? `시작한 지 ${minutes}분 됐어요.` : ""}`.trim();
};

module.exports = { answerOf, wordFor, callOf, isStop, isSleep, isWhole, questionOf, portion, wantOf, statusLine };
