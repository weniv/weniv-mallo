// 브라우저는 뒤에 숨은 탭의 글까지 함께 내준다. 지금 보이는 탭만 남기려고, 브라우저 자신의 주소창과 맞는 페이지를 찾는다.
// 주소창은 페이지 밖에 있어서 페이지가 꾸며 낼 수 없다.
const strip = (value) => {
  const text = String(value || "").trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
  try { return decodeURIComponent(text); } catch { return text; }
};
const hostOf = (value) => {
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`).hostname.replace(/^www\./, ""); } catch { return ""; }
};

/**
 * @param {Map<number, object>} elements 손이 읽어 온 요소 (번호 → 요소)
 * @returns {{ page: object|null, sure: boolean, hidden: Set<number> }} page: 보이는 페이지, sure: 주소창의 사이트와 같은지, hidden: 숨은 탭에 든 요소의 번호
 */
const visibleTab = (elements, title = "") => {
  const rootOf = new Map();
  /** 요소가 든 가장 바깥 페이지의 번호. 페이지 밖이면 null */
  const root = (index, depth = 0) => {
    if (rootOf.has(index)) return rootOf.get(index);
    const element = elements.get(index);
    if (!element || depth > 400) return null;
    const own = root(element.parent_index, depth + 1) ?? (element.role === "Document" ? index : null);
    rootOf.set(index, own);
    return own;
  };
  const all = [...elements.values()];
  const pages = all.filter((element) => element.role === "Document" && root(element.element_index) === element.element_index);
  const bars = all.filter((element) => /^(edit|combobox)$/i.test(element.role || "") && root(element.element_index) === null && element.value);
  const bar = bars.find((element) => pages.some((page) => strip(page.value) === strip(element.value))) || bars.find((element) => pages.some((page) => hostOf(page.value) && hostOf(page.value) === hostOf(element.value))) || null;

  const titled = (page) => !!page.label && title.startsWith(page.label);
  // 안내창이 페이지를 가리면 보이는 탭의 글은 빠지고 숨은 탭의 글만 온다. 맞는 것이 하나도 없으면 모두 숨은 탭이다
  let left = pages.length > 1 && !bar && !pages.some(titled) ? [] : pages;
  const narrow = (test) => {
    if (left.length < 2) return;
    const next = left.filter(test);
    if (next.length) left = next;
  };
  if (bar) {
    narrow((page) => hostOf(page.value) === hostOf(bar.value));
    narrow((page) => strip(page.value) === strip(bar.value));
  }
  narrow(titled);
  // 같은 주소를 두 탭에 열어 둔 때: 보이는 페이지만 주소창 아래에 자리 잡고 있다
  if (bar?.frame) narrow((page) => page.frame && page.frame.y >= bar.frame.y + bar.frame.h / 2);
  const page = left.length === 1 ? left[0] : null;
  const hidden = new Set();
  if (page || !left.length) for (const { element_index: index } of all) if (root(index) !== null && root(index) !== page?.element_index) hidden.add(index);
  return { page, sure: !!page && !!bar && hostOf(page.value) === hostOf(bar.value), hidden };
};

module.exports = { visibleTab };
