// 로그인 정보 보관함. 사이트·아이디·비밀번호를 Windows 암호화(DPAPI)로 잠가 이 컴퓨터의 logins.bin 하나에만 둔다.
// 비밀번호는 AI에게도, 화면(렌더러)에도, 기록에도 주지 않는다. 책상(desk.js)이 손에게 바로 넘길 때만 꺼낸다.
const fs = require("node:fs");
const path = require("node:path");

/** 로그인 화면의 주소가 사이트 주소와 다른 곳. 사용자는 naver.com이라고 적는다 */
const LOGIN_HOSTS = {
  "naver.com": ["nid.naver.com"],
  "daum.net": ["accounts.kakao.com", "logins.daum.net"],
  "kakao.com": ["accounts.kakao.com"],
  "google.com": ["accounts.google.com"],
  "gmail.com": ["accounts.google.com"],
  "youtube.com": ["accounts.google.com"],
  "microsoft.com": ["login.microsoftonline.com", "login.live.com"],
  "outlook.com": ["login.live.com"],
};
const PREFIXES = ["www", "m", "login", "logins", "signin", "account", "accounts", "auth", "id", "member", "members", "sso", "my"];

/** 사용자가 적은 주소를 사이트 이름으로. 맞지 않으면 null */
const siteName = (value) => {
  const text = String(value || "").trim().toLowerCase();
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(text) ? text : `https://${text}`);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
    const host = url.hostname.replace(/^www\./, "");
    // com·co.kr처럼 사이트가 아닌 것과 숫자 주소는 받지 않는다
    if (!/^([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(host) || /^(co|or|go|ac|re|ne|pe|com|net|org|gov|edu)\.[a-z]{2}$/.test(host)) return null;
    return host;
  } catch {
    return null;
  }
};

/** 저장한 사이트의 로그인 화면이 맞는지. 이름이 비슷한 다른 사이트나 사이트 아래의 아무 주소나 받지 않는다 */
const matches = (site, host) => host === site || PREFIXES.some((prefix) => host === `${prefix}.${site}`) || (LOGIN_HOSTS[site] || []).includes(host);

/** 화면에 되비칠 수 있는 비밀번호의 모양들: 그대로, 주소에 실린 모양(%40), HTML·JSON으로 적은 모양. 긴 것부터 지운다 */
const shapes = (password) => {
  const html = password.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  return [...new Set([password, encodeURIComponent(password), encodeURI(password), encodeURIComponent(password).replace(/%20/g, "+"), html, JSON.stringify(password).slice(1, -1)])].filter((shape) => shape.length >= 4).sort((a, b) => b.length - a.length);
};

const createLogins = ({ file, safeStorage }) => {
  const canLock = () => safeStorage.isEncryptionAvailable();
  let items = [];
  try {
    if (canLock()) items = JSON.parse(safeStorage.decryptString(fs.readFileSync(file))).filter((item) => item && siteName(item.site) === item.site && item.password);
  } catch {
    items = [];
  }
  const save = (next) => {
    const temp = `${file}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, safeStorage.encryptString(JSON.stringify(next)), { mode: 0o600 });
    fs.renameSync(temp, file);
    items = next;
  };

  return {
    /** 비밀번호를 뺀 목록 */
    list: () => items.map(({ site, id }) => ({ site, id })),
    /** 저장하고, 못 하면 까닭을 돌려준다 */
    add({ site, id, password } = {}) {
      const name = siteName(site);
      const account = String(id || "").trim();
      const secret = String(password || "");
      if (!name) return "사이트 주소를 naver.com처럼 적어 주세요.";
      if (!account || !secret) return "아이디와 비밀번호를 모두 적어 주세요.";
      if (account.length > 200 || secret.length > 200 || /[\r\n\t]/.test(account + secret)) return "아이디나 비밀번호에 쓸 수 없는 글자가 있어요.";
      if (!canLock()) return "이 컴퓨터에서는 암호화를 쓸 수 없어서 저장하지 않았어요.";
      save([...items.filter((item) => item.site !== name), { site: name, id: account, password: secret }].sort((a, b) => a.site.localeCompare(b.site)));
      return null;
    },
    remove(site) {
      const next = items.filter((item) => item.site !== site);
      if (next.length) save(next);
      else {
        items = next;
        fs.rmSync(file, { force: true });
      }
    },
    /** 이 주소의 로그인 화면에 쓸 것. 딱 맞는 것을 먼저 고른다 */
    find: (host) => items.find((item) => item.site === host) || items.find((item) => matches(item.site, host)) || null,
    /** AI에게 갈 글에 저장한 비밀번호가 섞여 있으면 지운다 */
    hide: (text) => items.reduce((all, { password }) => (password.length >= 4 ? shapes(password).reduce((rest, shape) => rest.split(shape).join("(비밀번호)"), all) : all), String(text ?? "")),
  };
};

module.exports = { createLogins, siteName, matches };
