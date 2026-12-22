// 끝맺음: 하다 말고 허락을 구하며 끝낸 답은 이어서 하게 하고, 다 한 뒤에 붙이는 되묻는 인사는 뗀다.
const { ASK_FIRST } = require("./orders");

const sentences = (text) => String(text || "").trim().split(/(?<=[.!?~])\s+|\n+/).filter((line) => line.trim());

/** "더 필요하신 것이 있으면 말씀해 주세요", "다른 일도 도와드릴까요?" */
const OFFERS = [
  /(더|다른|또|추가로)\s?[^.?!\n]{0,30}(드릴까요|할까요|볼까요|있으신가요|있나요|있으세요|필요하세요|필요하신가요)\s*\?$/,
  /(필요|원|궁금|바꾸고 싶|고치고 싶)[^.?!\n]{0,14}(면|언제든지?)[^.?!\n]{0,40}(말씀|알려|불러|부탁|물어)[^.?!\n]{0,8}(세요|주세요|주십시오)[.!~]*$/,
  /언제든지?\s[^.?!\n]{0,30}(말씀|불러|알려|물어)[^.?!\n]{0,8}(세요|주세요)[.!~]*$/,
  /(원하시면|필요하시면|원하면|필요하면)\s[^.?!\n]{0,60}(드릴게요|드릴까요|드리겠습니다|할게요|할까요|있어요|있습니다)\s*[.?!~]*$/,
  /^(let me know if|feel free to|would you like me to|do you want me to|is there anything else|anything else)\b.*$/i,
];
/** 답 끝의 되묻는 인사를 뗀다. 떼고 나면 아무 말도 남지 않는 답은 그대로 둔다 */
const withoutOffer = (text) => {
  let rest = String(text || "");
  for (let i = 0; i < 3; i += 1) {
    const last = sentences(rest).at(-1);
    if (!last || !OFFERS.some((pattern) => pattern.test(last.trim().replace(/^[-*]\s+/, "")))) break;
    const cut = rest.slice(0, rest.lastIndexOf(last.trim())).trimEnd();
    if (!cut) break;
    rest = cut;
  }
  return rest;
};

/** 부탁에 있던 일을 해도 되는지 되묻는 말: [부탁의 말, 답의 말] */
const SAME = [[/작성|써 ?(줘|주)/, /작성|쓸까요|써 ?드릴/], [/정리/, /정리/], [/만들/, /만들/], [/요약/, /요약/], [/찾/, /찾/], [/옮/, /옮/], [/열어/, /열/], [/바꿔|바꾸/, /바꿀|바꿔/], [/고쳐|고치|수정/, /고칠|고쳐|수정/], [/저장/, /저장/], [/번역/, /번역/], [/추가|넣어/, /추가|넣을|넣어/], [/보내|전송|답장/, /보낼|보내|전송/], [/지워|지우|삭제/, /지울|지워|삭제/]];
const MAY_I = /(까요|드릴까|될까)\s*\?$/;
const GO = /(진행|계속|시작|이어서|마저|이대로|그대로)[^.?!\n]{0,14}(까요|될까)\s*\?$|(진행|계속|시작)[^.?!\n]{0,24}(말씀해|알려|답해)\s?주(세요|시면)/;
/** 사용자만 정할 수 있는 것을 묻는 말. 이것은 되물어도 된다 */
const CHOICE = /어느|어떤|누구|몇|언제|어디|무엇|뭐|아니면|둘 중|중에|비밀번호|인증/;
const EXTRA = /(더|다른|또|추가로)\s/;
/** 하겠다고만 하고 끝낸 말 */
const VOW = /(지금|이제|바로|이어서|곧)\s[^.?!\n]{0,40}(하겠습니다|드리겠습니다|보겠습니다|할게요|볼게요|드릴게요)[.!~]*$/;

/** 시킨 일을 끝내지 않고 허락을 구하거나 하겠다고만 한 답인지 */
const isUnfinished = (text, request) => {
  const wish = String(request || "");
  if (ASK_FIRST.test(wish)) return false;
  const last = (sentences(text).at(-1) || "").trim();
  if (CHOICE.test(sentences(text).slice(-2).join(" ")) || EXTRA.test(last)) return false;
  if (GO.test(last)) return true;
  if (MAY_I.test(last)) return SAME.some(([asked, said]) => asked.test(wish) && said.test(last));
  return VOW.test(last) && !/면\s/.test(last);
};
/** 이어서 하라고 시키는 횟수 */
const MAX_PUSH = 2;
const PUSH = "사용자는 이미 이 일을 해 달라고 했다. 허락을 구하거나 하겠다는 말로 끝내지 말고, 남은 일을 지금 끝까지 한다. 고를 것이 있으면 가장 알맞은 쪽으로 정하고 무엇으로 정했는지 답에 적는다. 이미 한 일은 되풀이하지 않는다. 보내기·결제처럼 사용자에게 물어야 하는 일은 도구를 부르면 앱이 알아서 묻는다.";

module.exports = { withoutOffer, isUnfinished, PUSH, MAX_PUSH };
