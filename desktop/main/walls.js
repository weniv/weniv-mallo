// 사이트가 접속을 막았거나 사람인지 확인하는 화면을 알아본다.
// 피해 가려는 것이 아니다. 되풀이해 열면 제한이 길어지므로 거기서 멈추고 사용자에게 넘긴다.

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
const sameService = (service, host) => {
  const name = String(host || "").toLowerCase();
  return name === service || name.endsWith(`.${service}`);
};

/** 주소로 바로 들어오는 것을 막는 곳. 첫 화면에서 찾아 들어가야 한다 */
const isInner = (host) => /^((m|www|search|msearch)\.)?shopping\.naver\.com$/i.test(host);

const NOTES = {
  limit: "이 사이트가 지금 접속을 제한했어요. 다시 열거나 새로 고치지 말고 같은 사이트의 다른 주소로도 들어가지 마세요. 되풀이하면 제한이 길어져요. 화면에 적힌 까닭을 사용자에게 짧게 알리고 끝내세요. 다른 사이트에서 해도 되는 부탁이면 그렇게 할지 물어보세요.",
  check: "사람인지 확인하는 칸이 있는 화면이에요. 그 칸은 누르거나 채우지 마세요. 다른 칸에 할 일이 있으면 그것까지만 하고, 확인은 사용자가 직접 해 달라고 말하고 끝내세요.",
};

module.exports = { wallOf, isCheck, serviceOf, sameService, isInner, NOTES };
