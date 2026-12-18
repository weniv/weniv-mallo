// 사이트가 접속을 막았거나 사람인지 확인하는 화면을 알아본다.
// 막혔다고 일을 끝내지 않는다. 첫 화면부터 눌러서 다시 들어가고(한 번), 그래도 막히면 다른 곳에서 찾아 부탁을 마친다.
// 같은 주소를 되풀이해 열지는 않는다. 제한은 네트워크 단위라 길어지면 사용자가 손으로 쓰는 것까지 막힌다.
// 사람인지 확인하는 칸은 사용자가 한다. 앱이 부탁하고 기다렸다가 이어서 한다.

/** 접속을 막은 화면에 적힌 글 */
const LIMIT = /(접속|접근|이용|서비스|요청)(이|을|를|가)?\s*(일시적으로\s*)?(제한|차단)(되었|됐|하고 있|합니다|했습)|비정상적인\s*(접근|접속|요청|트래픽)|(^|\s)access denied(\s|$)|you have been blocked|too many requests|unusual traffic/i;
/** 사람이 직접 풀어야 하는 칸 */
const CHECK = /로봇이\s*아닙니다|사람인지\s*확인|자동\s*(입력|가입|등록)\s*방지|보안\s*문자|captcha|not a robot|verify (that )?you are (a )?human/i;
/** 막는 화면은 짧다. 긴 글은 제한 문구를 다룬 기사나 도움말이다 */
const SHORT = 1800;

const isCheck = (element) => !!element && /^(checkbox|edit|combobox)$/i.test(element.role || "") && CHECK.test(element.label || "");

/**
 * @param {{ elements: Map<number, object>, page: object|null }} snap 보이는 탭만 남긴 화면
 * @returns {"limit" | "check" | null} limit: 접속을 막음, check: 사람인지 확인함
 */
const wallOf = ({ elements, page }) => {
  if (!/^https?:/i.test(page?.value || "")) return null;
  const all = [...elements.values()];
  if (all.some(isCheck)) return "check";
  // 한 문장이 여러 조각으로 나뉘어 올 수 있어 이어서 본다
  const text = [page.label, ...all.filter((element) => /^text$/i.test(element.role || "")).map((element) => element.label)].filter(Boolean).join(" ").replace(/\s+/g, " ");
  return text.length <= SHORT && LIMIT.test(text) ? "limit" : null;
};

/** 막힌 곳과 같은 서비스인지 볼 때 쓰는 이름: search.shopping.naver.com → shopping.naver.com, www.a.com → a.com, search.naver.com은 그대로 */
const serviceOf = (host) => {
  const name = String(host || "").toLowerCase().replace(/^www\./, "");
  const parts = name.split(".");
  const own = /^(co|or|go|ac|ne|re|pe|com|net|org)$/.test(parts.at(-2) || "") && (parts.at(-1) || "").length === 2 ? 3 : 2;
  return parts.length > own + 1 ? parts.slice(1).join(".") : name;
};
/** 사이트의 뿌리: search.shopping.naver.com → naver.com */
const rootOf = (host) => {
  const parts = String(host || "").toLowerCase().split(".");
  const own = /^(co|or|go|ac|ne|re|pe|com|net|org)$/.test(parts.at(-2) || "") && (parts.at(-1) || "").length === 2 ? 3 : 2;
  return parts.slice(-own).join(".");
};
const sameService = (service, host) => {
  const name = String(host || "").toLowerCase();
  return name === service || name.endsWith(`.${service}`);
};

/**
 * 주소로 바로 들어오면 막는 곳의 목록. 실제로 막힌 것을 본 곳만 적는다. 여기 없는 곳은 모두 주소로 바로 연다(그쪽이 빠르다).
 * 새로 막히는 곳은 기록(logs)의 "wall" 줄에 host가 남는다. 확인한 뒤 한 줄을 더한다
 *   home: 먼저 열 첫 화면, menu: 찾은 뒤 결과에서 누를 것, seen: 막힌 것을 본 날
 */
const CLOSED = [
  { name: "네이버 쇼핑", hosts: /(^|\.)shopping\.naver\.com$|^(m\.)?(smartstore|brand)\.naver\.com$/i, home: "https://www.naver.com", menu: "쇼핑", seen: "2026-12-19" },
];
const closedOf = (host) => CLOSED.find(({ hosts }) => hosts.test(host)) || null;

const NOTES = {
  limit: "이 사이트가 접속을 막았어요. 여기서 끝내지 말고 지금 이어서 하세요. 주소로 다시 열거나 새로 고치지 말고, 첫 화면(네이버는 https://www.naver.com)을 open_url로 열어 검색창에 글을 넣고 '검색' 단추를 누른 뒤, 결과의 링크를 click으로 눌러 들어가세요.",
  again: "첫 화면부터 들어가도 막혔어요. 이 서비스에는 더 들어가지 마세요. 부탁은 다른 길로 끝내세요: 네이버 통합검색 결과(https://search.naver.com/search.naver?query=), 구글, 같은 것을 다루는 다른 사이트에서 찾아 답하고, 어디에서 찾았는지 말하세요.",
  check: "사람인지 확인하는 칸이 있는 화면이에요. 다른 칸을 먼저 채운 뒤 그 칸을 click으로 부르세요. 앱이 사용자에게 확인을 부탁하고 기다렸다가, 끝나면 이어서 해요.",
};

module.exports = { wallOf, isCheck, serviceOf, rootOf, sameService, CLOSED, closedOf, NOTES };
