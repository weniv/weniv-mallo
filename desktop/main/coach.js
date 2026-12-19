// 작은 AI(내 컴퓨터의 AI)를 거드는 규칙. 하다 만 답, 하지 않은 일을 했다는 답을 한 번 되돌린다.
// ChatGPT와 Claude에는 쓰지 않는다. 맞는 답을 잘못 되돌리는 손해가 더 크다.

/** 부탁을 되물을 일이 아닌, 글로만 답하면 되는 물음 */
const { unproven } = require("./claims");

const TALK = /어떻게|방법|왜|뜻|설명|번역|중국어|일본어|영어|한자/;
const SECRET = /비밀\s*번호|비번|인증\s*번호|카드/;
const last = (text) => text.trim().replace(/(?<=[?.!~])\s*\([^()\n]*\)$/, "").split(/\n+|(?<=[.!?~])\s+/).pop() || "";

/** 앱을 열어 달라고 사용자에게 미루는 답 */
const YOU_OPEN = /(could|can|would) you (please )?(open|launch|start)|please (open|launch|start)|(열어|켜) ?(주시면|주세요|주시겠어요)|먼저 (열어|켜)/i;
const I_OPEN = "열려 있지 않으면 네가 연다. 캘린더·메일·웹사이트는 open_url로(캘린더는 https://calendar.google.com/calendar/r/day), 프로그램은 open_app으로 지금 연다. 이미 본 창에 답이 있으면 그것으로 답한다.";
const READ = "연 창을 아직 읽지 않았다. 방금 연 창을 look으로 읽고, 거기 적힌 것으로 물음에 답한다. 사용자에게 확인하라고 미루지 않는다.";
/** "10분 뒤에 알려 줘". mallo에는 때가 되면 알려 주는 기능이 없는데, 작은 AI는 알겠다고 답하곤 한다 */
const REMIND = /((분|시간) ?(뒤|후|있다가)|이따(가)?|\d+ ?시( ?반| ?\d+ ?분)?에|나중에).{0,24}(알려|깨워|말해|알림|알람)|알람|리마인드|remind me|wake me/i;
const VOW = /(알려|깨워|말씀|말해|알림|알람)[^.?!\n]{0,10}(드릴게|드리겠|줄게|주겠|보내겠|맞춰 ?(두었|놓았|뒀))|설정(했|해 ?(두었|드렸))|I(['’]ll| will) (remind|wake|let you know)/i;
const NO_CLOCK = "너는 때가 되어도 스스로 말을 걸 수 없다. 알려 주겠다고 약속하지 말고, 그런 기능이 없다고 밝힌 뒤 Windows의 시계 앱이나 휴대폰 알람을 쓰라고 짧게 답한다.";
/** 이미 시킨 일을 할지 되묻는 답: "메일에 온 문서 작성해 줘" → "어떤 메일의 문서를 작성해 드릴까요?" */
const ALREADY = "사용자는 이미 그 일을 해 달라고 했다. 되묻지 말고, 방금 찾은 것을 모두 지금 한다. 받을 사람을 고를 수 없을 때처럼 정말 정할 수 없는 것만 묻는다.";
const repeats = (request, end) => ["작성", "정리", "만들", "요약"].some((verb) => request.includes(verb) && new RegExp(`${verb}[^.?!\\n]{0,8}까요\\s*\\?`).test(end));

/** 할 수 있는 일인데 해 보지도 않고 못 한다고 하는 답 */
const CANNOT = /((?<![가-힣]|알 )수 ?(가 |는 )?없(?!이|을|는)|제공하지 ?(못|않)|불가능|도와드릴 수 없|도와드리기 어렵|지원하지 않|직접 (열어|보내|하셔))/;
const CANNOT_EN = /(don['’]t|do not|no) (currently )?have (direct )?(access|the ability)|\b(unable|not able) to (access|check|open|see|view|control|send)|\bcan(no|['’])t (directly )?(access|check|open|see|view|control|send)/i;
const CAN = "너는 이 컴퓨터를 도구로 직접 움직일 수 있다. 할 수 있는 일이면 지금 list_windows부터 불러서 하고, 정말 할 수 없는 일이면 그 까닭만 짧게 답한다.";

/** 여는 일·찾는 일은 물을 것이 없다. 무엇을 고를지 묻거나 다 하고 더 할지 묻는 말은 그대로 둔다 */
const MAY_I = /(읽어|살펴|열어|여어|찾아|확인해|검색해|작성해|만들어|정리해|적어|써|시작해|진행해|실행해|로그인해|입력해|접속해|들어가) ?(드릴까요|줄까요|볼까요|드려도 될까요|봐도 될까요)\s*\?|(확인|검색|작성|정리|시작|진행|실행|로그인|입력|접속)(을 |를 )?할까요\s*\?|(열어|들어가) ?주시겠어요\s*\?/;
const WHICH = /어느|어떤|누구|몇|중에|중 |아니면|무엇을|뭘/;
/** 창을 보면 알 수 있는 부탁인데 보지도 않고 되묻는 답 ("카톡 정리" → "어떤 내용을 정리할까요?") */
const SEEN_THERE = /카톡|카카오톡|메일|디스코드|메모장|캘린더/;
const LOOK = "묻기 전에 그 창을 look으로 읽는다. 읽어서 알 수 있으면 묻지 말고 바로 한다. 읽고도 정할 수 없을 때만 무엇을 보았는지 말하며 묻는다.";
const MORE = /[가-힣]도 |더 |다른|추가|원하/;
/** 여럿을 부탁했는데 하나만 하고 "다른 것도 할까요?"라고 묻는 답 */
const ALL = /[가-힣]들(을|은|도)?\s|모두|전부|다 (해|만들|작성|정리)/;
const REST = /(다른|나머지|남은|이어서|마저)[^.?!\n]{0,40}까요\s*\?/;
const GO_ON = "부탁은 하나가 아니라 전부다. 남은 것도 묻지 말고 지금 이어서 한다. 다 하고 나서 한 일을 말한다.";
const GO = "열기·찾기·읽기는 허락을 묻지 않고 바로 한다. 주소를 알면 open_url로 연다. 보내기·지우기·로그인은 앱이 사용자에게 묻는다. 부탁한 일을 지금 이어서 한다.";

/** 하겠다고 말만 하고 도구를 부르지 않은 채 끝낸 답. 사용자에게 무엇을 달라는 말은 아니다 */
const PROMISE = /(확인|검색|찾아|살펴|읽어|열어|정리|작성|시작|시도|진행|저장|이어서|계속|보내|적어|만들어|넣어|써|눌러|추가)[^.?!\n]{0,10}(드릴게요|볼게요|할게요|드리겠습니다|보겠습니다|하겠습니다)[.!~\s]*$|잠시만? 기다려/;
/** 아무것도 하지 않고 "추천해 드릴게요"처럼 끝낸 답 */
const WILL = /(드릴|할|볼|둘)게요[.!~\s]*$|겠습니다[.!~\s]*$/;
const WAITS = /시면|면 (다시|바로|그)|다음부터|앞으로|원하|필요하/;
const DO = "하겠다는 말만 하고 끝내지 않는다. 남은 일이 있으면 지금 도구로 이어서 하고, 다 했으면 한 일과 결과만 말한다.";

/** 한국어로 부탁했는데 중국어로 답하는 작은 모델이 있다 */
const foreign = (request, text) => /[가-힣]/.test(request) && !TALK.test(request) && /[\u4e00-\u9fff]{4}/.test(text) && (text.match(/[가-힣]/g) || []).length < (text.match(/[\u4e00-\u9fff]/g) || []).length;

/** "엄마한테 김치찌개"처럼 받을 사람만 말한 부탁. "김대리한테 온 글"은 아니다 */
const TO_WHOM = /[가-힣](한테|에게|께)\s+(?!온|왔|받|보낸)/;
/** 무엇을 해 달라는 부탁. 묻는 말이면 아니다 */
const ORDER = /(정리|확인|작성|삭제|보내|보내라|전송|답해|적어|넣어|지워|열어|닫아|켜|꺼|바꿔|추가|줘|줘요|주세요|주라|해|해라|놔|둬|봐|하고|하자)[.!~:\s]*$/;
const ASKING = /\?|어디|언제|누구|왜|얼마|뭐|무엇|몇|알려|말해|설명|번역|요약/;
const isOrder = (request) => (TO_WHOM.test(request) || request.split(/(?<=[.!?~:])\s+/).some((line) => ORDER.test(line))) && !ASKING.test(request);
/** 밖으로 보내 달라는 부탁. "답장해야 하는 메일 정리해 줘"는 아니다 */
const TO_SEND = /[가-힣][다라자냐]고 (좀 |꼭 |잘 )?해 ?(줘|주|라|$)|보내 ?(줘|주(?!신|시던)|놔|둬|고)|(?<![가-힣])보내라?[\s.!~]*$|전송해|발송해|답장 ?(을 |좀 )?(해 ?(줘|주)|보내|남겨)|남겨 ?(줘|주|놔|둬)/;
const SENT = /보냈(어|습|다|고|네)|보내 ?(드렸|뒀|두었)|답(변을?)? ?했(어|습)|(전송|발송|답장)(했|해 ?(드렸|뒀|두었))|(제안|전달|말|추천|안내|권)했(어|습)|전했(어|습)|알렸(어|습)|남겼(어|습|다)|남겨 ?(드렸|뒀|두었)/;
/** "김대리가 견적서를 보냈어요"는 남이 한 일이다 */
const OTHERS = /(님|씨|대리|과장|차장|부장|팀장|대표|선생)[이가]\s/;
const saidSent = (text) => text.split(/\n+|(?<=[.!?~])\s+/).some((line) => SENT.test(line) && !OTHERS.test(line));
const DID = /(켰|껐|바꿨|줄였|높였|낮췄|적었|넣었|만들었|저장했|지웠|열었|작성했|정리했|첨부했|등록했|추가했)(어|습)|(추가해|적어|넣어|만들어|저장해|작성해|정리해|첨부해|등록해|열어|켜|꺼|바꿔|줄여|높여|낮춰|올려|내려) ?(드렸|뒀|두었)/;
const NOTHING = "이 부탁에서 실제로 움직인 일이 없다. 하지 않은 일을 했다고 말하지 않는다. 지금 list_windows부터 불러서 실제로 한다. 답 안에 글로 써 주는 것이 전부인 부탁이면 그 글을 그대로 다시 답한다.";
const UNSENT = "이 부탁에서 무엇을 보낸 기록이 앱에 없다. look으로 그 창을 확인해서, 이미 나갔으면 그대로 말하고, 안 나갔으면 지금 보내거나 보내지 못했다고 말한다.";
/** 보내 달라고 했는데 창만 보고 끝낸 답. 되묻거나 못 한 까닭을 말한 것은 아니다 */
/** 파일을 만들지 않고 만들었다고 하는 답 */
const SAVED = /저장(했|해 ?(두었|뒀|드렸)|되었|됐)/;
const MADE = /(만들|생성했|작성했|만들어 ?(두었|뒀|드렸))/;
const saysFile = (text) => !/(못|않|없)[^.\n]{0,10}$/.test(text.trim()) && (SAVED.test(text) || (MADE.test(text) && DID.test(text) && /\.(xlsx|hwpx|docx|pptx|pdf|csv)\b/i.test(text)));
const NO_FILE = "파일을 만든 기록이 없다. 했다고 말하지 말고, 지금 use_app으로 파일을 만든다(쓰는 법은 app_tools). 만들 수 없으면 만들지 못했다고 말한다.";
const NO_FILE_SAY = "파일을 만들지 못했어요. 다시 부탁해 주시거나, 설정에서 다른 AI를 골라 보세요.";
const STOPPED = /\?|못|없|안 |않|거절|직접|여럿|어느|누구/;
const UNDONE = "부탁은 보내는 것인데 아직 아무것도 하지 않았다. 지금 이어서 한다: 받을 사람의 대화방을 열고, 글을 넣고, 보낸다. 할 수 없으면 그 까닭을 말한다.";
const STILL = "아직도 아무 일도 하지 않았다. 글로 답하지 말고 지금 도구를 하나 부른다. 부탁한 일을 할 창을 look으로 보는 것부터 한다. 열린 창이 없으면 open_app으로 연다.";
const FALSE_CLAIM = "하지 못했어요. AI가 실제로는 움직이지 않고 했다고만 답했어요. 다시 부탁하거나, 설정에서 다른 모델을 골라 보세요.";
const NO_RECORD = "\n\n(앱에는 보낸 기록이 없어요. 그 창에서 한 번 확인해 주세요.)";

/** 글을 넣을 곳을 말한 부탁. "카톡에 온 거 정리해 줘"는 읽을 곳이다 */
const PLACE = /(채팅|대화방|단톡방|[가-힣]방|메모장|카톡|메일|디스코드)에(다가|다)?\s+(?!온|왔|있|받|새|도착|안 ?읽|뭐).{0,30}(적어|써|정리해|남겨|넣어|올려)/;
const UNWRITTEN = "사용자가 말한 곳에 아직 글을 넣지 않았다. 답으로만 말하지 말고, 정리한 글을 그곳에 넣는다. 사용자에게 먼저 물어야 하는 것이 있으면 그것만 묻고 끝낸다.";

const AGREED = /^(응|어|네|넵|예|그래|좋아|ㅇㅇ|ㅇㅋ|오케이|okay|ok|yes|yep|sure|부탁해)[\s.!~]*/i;
const GO_AHEAD = "사용자는 네가 물은 것에 이미 그러라고 했다. 다시 묻지 말고 지금 그 일을 한다(방을 열어 보겠다고 했으면 그 방을 두 번 눌러 열고 look으로 다 읽는다).";
/** @param {string} request 앞 부탁과 이은 말 @param {string} [said] 이번에 한 말 그대로 */
const createCoach = (request, said = request) => {
  let again = 0;
  let doubted = 0;
  let proved = 0;
  const retry = (text) => { again += 1; return { again: text }; };
  const doubt = (text) => { doubted += 1; return { again: text }; };
  /**
   * 도구를 부르지 않고 끝낸 답을 본다
   * @param {{ text: string, steps: number, calls: number, acts: number, wrote: boolean, left?: number }} now calls: 부른 도구, acts: 읽기 말고 한 일, wrote: 글을 넣었나, left: 밖으로 나갔을 일의 수
   * @returns {{ again?: string, say?: string } | null} again: 되돌리며 할 말, say: 답 대신 전할 말
   */
  return ({ text, steps, calls, acts, wrote, left, looked = true, opened = false, gap = "", record }) => {
    const short = text.length < 160;
    if (!calls && again < 2 && text.length < 500 && CANNOT_EN.test(text) && !SECRET.test(request + text)) return retry(CAN);
    if (!calls && again < 2 && (short || isOrder(request)) && text.length < 500 && CANNOT.test(text) && !TALK.test(request) && !SECRET.test(request + text)) return retry(CAN);
    if (again < 2) {
      const end = last(text);
      if (!acts && REMIND.test(request) && VOW.test(text) && !/(기능이|수 ?(가 |는 )?) ?없/.test(text)) return retry(NO_CLOCK);
      if (gap && again < 2 && steps <= 12) return retry(`아직 ${gap}`);
      if (said.length < 20 && said !== request && AGREED.test(said) && /(까요|까|겠어요|겠습니까|실래요)\s*\?/.test(end) && (!DID.test(text) || (left === 0 && /보내|전송/.test(end)))) return retry(GO_AHEAD);
      if (steps <= 3 && short && MAY_I.test(end) && !WHICH.test(text) && !MORE.test(end)) return retry(GO);
      // 검색이나 페이지를 열어만 놓고 "확인해 보세요"라고 하는 답
      if (opened && !looked && !isOrder(request) && /\?|어때|뭐|몇|얼마|언제|알려/.test(request)) return retry(READ);
      if (!looked && short && /까요\s*\?|주세요\s*[.?]?\s*$|\?\s*(\([^)]*\))?\s*$/.test(text) && SEEN_THERE.test(request) && !TO_SEND.test(request) && !TO_WHOM.test(request) && !TALK.test(request) && !SECRET.test(request + text)) return retry(LOOK);
      if (looked && (!acts || (opened && acts === 1)) && !MORE.test(end) && !/나머지|다른/.test(end) && !DID.test(text) && isOrder(request) && SEEN_THERE.test(request) && repeats(request, end)) return retry(ALREADY);
      if (text.length < 400 && !TALK.test(request) && !/\bhow (do|can|to)\b/i.test(request) && YOU_OPEN.test(text) && !SECRET.test(request + text) && !/로그인|log ?in|sign ?in|설치|install/i.test(text)) return retry(I_OPEN);
      if (isOrder(request) && ALL.test(request) && REST.test(text)) return retry(GO_ON);
      if ((PROMISE.test(end) || (isOrder(request) && WILL.test(end) && (!calls || steps <= 2))) && !WAITS.test(end)) return retry(DO);
      if (foreign(request, text)) return retry("같은 내용을 한국어로 다시 답한다.");
      if (/\p{L}{3}/u.test(request) && !/[가-힣]|korean|hangul|translat/i.test(request) && (text.match(/[가-힣]/g) || []).length > text.length / 3) return retry("Give the same answer in the language of the request, not in Korean.");
    }
    if (!isOrder(request)) return null;
    if (!wrote && !acts && /만들|작성|저장|엑셀|문서|표로/.test(request) && saysFile(text)) return doubted < 2 ? doubt(NO_FILE) : { say: NO_FILE_SAY };
    const unsent = (TO_SEND.test(request) || TO_WHOM.test(request)) && saidSent(text) && left === 0;
    const toSend = TO_SEND.test(request) || TO_WHOM.test(request);
    if (again < 2 && toSend && left === 0 && !acts && calls && !saidSent(text) && !STOPPED.test(text)) return retry(UNDONE);
    const idle = !calls && text.length < 100 && !/[:\n]/.test(text) && DID.test(text);
    if (!doubted && (unsent || idle)) return doubt(unsent && acts ? UNSENT : NOTHING);
    if (!doubted && !wrote && PLACE.test(request) && text.length > 60) return doubt(UNWRITTEN);
    // 아무것도 안 했으면 한 번 더 다그친다. 무엇을 한 뒤라면 두 번 보내게 될 수 있어 거기서 그친다
    if (doubted === 1 && (unsent || idle) && !acts) return doubt(STILL);
    if (unsent) return { say: acts ? text + NO_RECORD : FALSE_CLAIM };
    // 했다고 말한 일에 맞는 도구가 성공한 기록이 없다: 한 번 되돌려 실제로 하게 하고, 그래도 같으면 사실대로 덧붙인다
    const claim = record ? unproven(text, record, left ?? 0) : null;
    if (claim) {
      if (!proved) {
        proved += 1;
        return { again: `"${claim.line}"라고 했지만, 이 부탁에서 ${claim.label} 일에 맞는 도구를 성공시킨 기록이 없다. 하지 않은 일을 했다고 말하지 않는다. 지금 도구로 실제로 하고, 할 수 없으면 못 했다고 사실대로 말한다.` };
      }
      return { say: `${text.trim()}\n\n(앱 기록에는 ${claim.label} 일이 남아 있지 않아요. 실제로 됐는지 한 번 확인해 주세요.)` };
    }
    return null;
  };
};

/** "오늘 할 일 정리해 줘". 어디서 찾을지 말했으면 그곳만 보면 된다 */
const TODO = [/오늘.{0,12}(할\s?일|해야 할)/, /에서|캘린더에|메모에|첨부|파일|회의록|앱에|추가/];
const SOURCES = [
  ["오늘 캘린더", /캘린더|calendar/i, "열려 있지 않으면 open_url로 https://calendar.google.com/calendar/r/day 를 열고 look으로 읽는다"],
  ["새 메일 목록", /받은 ?편지함|받은 ?메일함|inbox/i, "메일 창을 look으로 읽는다"],
];
/** 할 일을 모으기도 전에 적으려 하면 한 번 돌려보낸다. 작은 AI는 보지 않고 "확인했습니다"라고 적는다 */
const createScout = (request) => {
  let on = TODO[0].test(request) && !TODO[1].test(request) && isOrder(request);
  const seen = new Set();
  let told = 0;
  const calendar = /캘린더|calendar/i.test(request) && !/(등록|추가|넣어|적어|만들|잡아|add|create|schedule a|put )/i.test(request);
  return {
    saw(name, text) {
      if (name === "look") for (const [place, sign] of SOURCES) if (sign.test(text)) seen.add(place);
    },
    /** 캘린더를 물었는데 메일만 보고 답하려 하면 어디를 봐야 하는지 (두 번까지) */
    gap() {
      if (!calendar || told > 1 || seen.has("오늘 캘린더")) return "";
      told += 1;
      if (told > 1) return "캘린더를 열지 않았다. 글로 답하지 말고 지금 도구 open_url을 url https://calendar.google.com/calendar/r/day 로 부른다. (Call open_url now.)";
      return `캘린더를 보지 않았다. ${SOURCES[0][2]}. 그 일정으로 답한다.`;
    },
    /** @returns {string} 돌려보낼 때 할 말. 그대로 해도 되면 빈 글 */
    stop(name, args = {}) {
      const writes = (name === "type_text" && String(args.text || "").length > 30) || (name === "use_app" && /^create_/.test(args.tool || ""));
      const missing = on && writes ? SOURCES.filter(([place]) => !seen.has(place)) : [];
      if (!missing.length) return "";
      on = false;
      return `하지 않았어요. 아직 보지 않은 곳이 있어요. ${missing.map(([place, , how]) => `${place}: ${how}`).join(". ")}. 거기 적힌 실제 일정과 부탁을 시각·이름까지 모은 뒤에 글을 넣으세요. '확인하기' 같은 말만 적지 마세요.`;
    },
  };
};

module.exports = { createCoach, createScout };
