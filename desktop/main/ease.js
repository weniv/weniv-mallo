// '묻지 않고 바로 하기'를 켰을 때 묻지 않고 넘길 일을 고른다. safety.js가 '묻기'라고 한 것만 여기로 온다.
//
// 넘기는 것은 되돌릴 수 있고 밖으로 나가지 않는 일뿐이다. 보내기·지우기·결제·허락·명령 실행은 여기서 넘기지 않는다.
// 화면의 글에 속아 정보가 나가는 길(주소에 값 붙이기, 모르는 페이지에 긴 글 넣기)도 그대로 묻는다.
const { TERMINALS, exeBase, BROWSERS, isOpenable, isRunnableName, isNear, carries, restOf } = require("./safety");

/** 글을 적어 달라는 부탁 */
const WRITING = /적어|적고|써 ?(줘|주|서|넣)|쓰고|작성|입력|넣어|올려|등록|번역|답장|답글|댓글|물어|질문|붙여|write|type|fill|post|reply|translate|paste/i;
const MOVING = /옮|이동|정리|move|organi[sz]e/i;

/** 비밀번호·열쇠·번호처럼 보이는 글. 클립보드에 이런 것이 있으면 무엇인지 보여 주고 묻는다 */
const looksSecret = (text) => {
  const value = String(text || "").trim();
  if (/-----BEGIN|\b(sk|pk|ghp|gho|xox[abp]|AKIA|AIza)[-_A-Za-z0-9]{12,}|(비밀\s*번호|비번|암호|인증\s*(번호|코드)|password|passwd|secret|token|api[ _-]?key)\s*[:=]/i.test(value)) return true;
  if (/(?<!\d)\d{6}-?[1-8]\d{6}(?!\d)|(?<!\d)\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}(?!\d)/.test(value)) return true;
  // 빈칸 없는 한 덩어리에 글자와 숫자(나 기호)가 섞였으면 비밀번호일 수 있다. 주소·파일 자리·메일 주소는 아니다
  if (/^\S{8,128}$/.test(value) && !/^([a-z][a-z0-9+.-]*:\/\/|[a-z]:[\\/]|[\\/]{2})/i.test(value) && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(value) && !/[가-힣]/.test(value)) return /[a-z]/i.test(value) && /[\d!@#$%^&*]/.test(value);
  return /^\d{4,8}$/.test(value); // 인증번호
};

/** 주소에 붙은 값이 모두 부탁에서 한 말이거나 흔한 영어 낱말인지. 이름·전화번호처럼 화면에서 온 값이 섞이면 아니다 */
const plainAddress = (value, wish) => {
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`); } catch { return false; }
  const said = String(wish || "").toLowerCase();
  if (isNear(url.hostname)) return !!said && said.includes(url.hostname.toLowerCase());
  if (carries(url)) return false;
  const rest = restOf(url);
  if (rest.length > 160) return false;
  return (rest.match(/[가-힣]+|\d+|[a-z0-9]+/gi) || []).every((word) => said.includes(word.toLowerCase()) || /^[a-z]{1,16}$/i.test(word) || /^\d{1,3}$/.test(word));
};

/**
 * @param {{ kind: string, reason: string }} verdict safety.judge가 준 '묻기'
 * @param {object} action 하려는 행동
 * @param {{ wish?: string, clipboard?: string, selected?: { name: string, folder: boolean }[], typed?: object|null }} seen 화면과 부탁에서 직접 읽은 것
 * @returns {boolean} 묻지 않고 해도 되는지
 */
const isEasy = (verdict, action, { wish = "", clipboard = "", selected = [], typed = null } = {}) => {
  const exe = exeBase(action.win?.app);
  if (TERMINALS.has(exe)) return false;
  switch (verdict.kind) {
    case "open":
      // 고른 것이 모두 폴더나 문서일 때만. 이름만 보고 모르면(확장자가 안 보이면) 묻는다
      return exe === "explorer" && selected.length > 0 && selected.every((item) => item.folder || isOpenable(item.name));
    case "paste": {
      // 글이 아닌 것(그림·파일)을 대화방이나 웹 페이지에 붙이면 바로 올라가기도 한다
      if (!clipboard) return exe === "explorer";
      return clipboard.length <= 20_000 && !looksSecret(clipboard) && !(BROWSERS.has(exe) && clipboard.length > 2000);
    }
    case "type":
      return WRITING.test(wish) && !looksSecret(action.text);
    case "change":
      if (exe !== "explorer") return false;
      if (action.type === "drag") return MOVING.test(wish);
      // 이름 바꾸기는 Ctrl+Z로 되돌릴 수 있다
      return !!typed?.fresh && !!typed.text && !isRunnableName(typed.text);
    case "url":
      return action.type === "open_url" && plainAddress(String(action.url || "").trim(), wish);
    default:
      return false;
  }
};

module.exports = { isEasy, looksSecret, plainAddress };
