// 부탁이 곧 허락: 사용자가 직접 시킨 바로 그 일이면 다시 묻지 않는다. '묻지 않고 바로 하기'를 켰을 때만 쓴다.
//
// 견주는 것은 AI의 설명이 아니라 사용자의 말과 화면에서 읽은 값이다. 시킨 일(보내 줘)과 대상(김대리)이 둘 다 부탁에 있어야 하고,
// 하나라도 어긋나거나 모르면 묻는다. 결제·명령 실행·허락하는 단추·이름을 모르는 단추는 부탁에 있어도 늘 묻는다.
const { exeBase, normalizeKeys } = require("./safety");
const { looksSecret } = require("./ease");

/** 하기 전에 알려 달라고 한 부탁 */
const ASK_FIRST = /(나한테|나에게|내게|먼저|미리|(?<!오)전에)[^.!?\n]{0,16}(물어|묻고|확인|보여|알려|허락|읽어)|(확인|허락|승인) ?(을 )?받고|(보여|읽어|들려) ?(주고|준 ?(뒤|다음|후))|초안만|써 ?(두|놓)기만/;
const SEND = /(?<![가-힣])보내 ?(줘|주세요|주라|줄래|주고|놔|둬|라|자)|(?<![가-힣])보내(고|[\s.!~]*$)|(전송|발송|전달|회신)해 ?(줘|주세요|줄래|주고|라)|(전송|발송|전달)하고|부쳐 ?(줘|주세요)|답장 ?(을 |좀 )?(해|보내|남겨) ?(줘|주세요|줄래)|남겨 ?(줘|주세요|놔|둬)|[가-힣][다라자냐]고 (좀 |꼭 |잘 )?(해|말해|얘기해|이야기해|전해|알려|물어봐?|답해|톡해) ?(줘|주세요|줄래|주고|라)/;
const NOT_SEND = /(보내|전송하|발송하|남기)지\s*(는|도|만)?\s*(마|말|않)/;
const DELETE = /지워 ?(줘|주세요|줄래|버려|라)|지우고|(삭제|제거)(해|하고|시켜)|휴지통에 ?(넣|버려|보내)|없애 ?(줘|주세요|고)|버려 ?(줘|주세요)/;
const NOT_DELETE = /(지우|삭제하|없애|버리|제거하)지\s*(는|도|만)?\s*(마|말|않)|(빼고|말고|제외하고|남기고)/;
const CLOSE = /닫아 ?(줘|주세요|줄래|라)|닫고|(?<![가-힣])꺼 ?(줘|주세요|줄래|라)|(?<![가-힣])끄고|종료(해|하고)/;
const LOGIN = /로그인(해| 해|하고|한 ?(뒤|다음|후))/;
const NOT_LOGIN = /로그인\s*(하지|은|는)?\s*(마|말|안)/;
const TURN = /켜|켠|꺼|끄|끈|바꿔|바꾸|올려|내려|높여|낮춰|줄여|키워|늘려/;

const CHATS = /^(kakaotalk|kakaotalkui|line|telegram|discord|slack)$/;
const SEND_BUTTON = /^(\d+\s*개\s*)?(전송|보내기|send)(\s*\(.*\))?$/i;
/** 창 제목이나 파일 이름에 있어도 누구·무엇인지 알려 주지 않는 말 */
const COMMON = /^(카카오톡|카톡|kakaotalk|discord|디스코드|slack|슬랙|telegram|텔레그램|line|라인|메일|mail|gmail|채팅|대화|메시지|파일|문서|사진|폴더|최종|수정|복사본|사본|copy|final|new|pdf|docx|xlsx|pptx|hwp|hwpx|png|jpe?g|txt|zip|mp4|\d{1,4})$/i;
const flat = (text) => String(text || "").normalize("NFC").toLowerCase().replace(/[^가-힣a-z0-9]/g, "");
const wordsOf = (text) => String(text || "").normalize("NFC").split(/[^가-힣A-Za-z0-9]+/).filter((word) => word.length > 1 && !COMMON.test(word));

/** 이름(창 제목·파일 이름)의 낱말이 부탁에 있는지 */
const isNamed = (name, wish) => {
  const said = flat(wish);
  return wordsOf(name).some((word) => said.includes(flat(word)));
};
const TO = /([가-힣A-Za-z0-9]{2,15}?)(?:님|씨)? ?(?:한테|에게|께)(?!서)|([가-힣A-Za-z0-9]{2,15}?) ?(?:방|채널|톡방|단톡방|대화방)에/g;
/** 부탁에서 받는 곳으로 말한 이름이 이 대화방인지. 보낼 말에 우연히 든 낱말("회의")로는 맞다고 하지 않는다 */
const isRoom = (title, wish) => {
  const room = flat(title);
  const names = [...String(wish).matchAll(TO)].map((found) => flat(found[1] || found[2])).filter((name) => name.length > 1);
  return room.length > 1 && names.length === 1 && room.includes(names[0]);
};
/** 메일의 받는 사람이 모두 부탁에 있는지 (주소 그대로이거나, 주소 앞에 적힌 이름) */
const areSaid = (people, wish) => people.length > 0 && people.every((one) => {
  const address = /[^\s<>"']+@[^\s<>"']+/.exec(one)?.[0] || "";
  return (address && wish.toLowerCase().includes(address.toLowerCase())) || isNamed(one.replace(address, ""), wish);
});

/**
 * 화면에서 하는 일 하나를 사용자가 직접 시켰는지.
 * @param {string} kind 물으려던 종류
 * @param {{ wish: string, short?: boolean, note?: string, action?: object, people?: string[]|null, body?: string, files?: string[], toggles?: boolean }} seen
 *   short: "응" 같은 짧은 대답에 앞의 부탁을 이은 것, note: 부탁과 어긋난다고 이미 알아낸 말, people: 메일의 받는 사람(메일이 아니면 null),
 *   body: 보낼 글, files: 고른 파일 이름, toggles: 그 단추가 부탁에서 말한 설정인지
 */
const isOrdered = (kind, { wish = "", short = false, note = "", action = {}, people = null, body = "", files = [], toggles = false }) => {
  if (!wish || short || note || ASK_FIRST.test(wish)) return false;
  const exe = exeBase(action.win?.app);
  const keys = action.type === "press_keys" ? normalizeKeys(action.keys).join("+") : "";
  if (kind === "send") {
    if (!SEND.test(wish) || NOT_SEND.test(wish) || !body.trim() || looksSecret(body)) return false;
    if (action.type === "press_keys" ? keys !== "return" : action.type !== "click" || !SEND_BUTTON.test(String(action.element?.label || "").trim())) return false;
    return people ? areSaid(people, wish) : CHATS.test(exe) && isRoom(action.win.title, wish);
  }
  if (kind === "delete") {
    if (/^(alt\+f4|ctrl\+w|ctrl\+q)$/.test(keys)) return CLOSE.test(wish);
    // 탐색기의 Delete는 휴지통으로 간다. Shift+Delete는 바로 지우니 묻는다
    const bin = exe === "explorer" && (keys === "delete" || (action.type === "click" && /^(삭제|delete)(\s*\(.\))?(\s+del(ete)?)?$/i.test(String(action.element?.label || "").trim())));
    return bin && DELETE.test(wish) && !NOT_DELETE.test(wish) && files.length > 0 && files.every((name) => isNamed(name, wish));
  }
  if (kind === "login") return LOGIN.test(wish) && !NOT_LOGIN.test(wish);
  if (kind === "change") return toggles && TURN.test(wish);
  return false;
};

/** 대화방이나 쓰던 메일에 붙이려는 파일이 사용자가 보내 달라고 한 그 파일인지. fresh: 이 부탁을 하면서 만든 파일 */
const isOrderedFile = ({ wish = "", short = false, note = "", win, mailing = false, name = "", fresh = false }) =>
  !!wish && !short && !note && !ASK_FIRST.test(wish) && SEND.test(wish) && !NOT_SEND.test(wish) &&
  (mailing || (CHATS.test(exeBase(win?.app)) && isRoom(win.title, wish))) && (fresh || isNamed(name, wish));

/** Codex·Claude Code가 명령으로 지우려는 파일들이 모두 사용자가 지워 달라고 한 것인지 (폴더째·여러 개 한꺼번에는 guard.js가 files를 주지 않는다) */
const isOrderedDelete = ({ kind, files }, wish = "") =>
  kind === "delete" && files?.length > 0 && !ASK_FIRST.test(wish) && DELETE.test(wish) && !NOT_DELETE.test(wish) && files.every((name) => isNamed(name, wish));

/** 이 부탁에서 이미 허락받은 대화방에 이어서 보내도 되는 글인지. 비밀처럼 보이거나, 보내기 전에 보여 달라고 했으면 또 묻는다 */
const isMore = ({ wish = "", note = "", body = "" }) => !!wish && !note && !ASK_FIRST.test(wish) && !NOT_SEND.test(wish) && !!body.trim() && !looksSecret(body);

module.exports = { isMore, isOrdered, isOrderedFile, isOrderedDelete, isRoom, ASK_FIRST, CHATS };
