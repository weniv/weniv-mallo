// 안전 검사. AI가 고른 행동은 하나도 빠짐없이 여기를 지난 뒤에만 손(hand)으로 간다.
//
// 판정은 셋이다.
//   allow    바로 한다
//   confirm  사용자에게 묻고, 허용을 누르면 한 번만 한다
//   deny     하지 않는다 (까닭을 AI에게 돌려준다)
//
// AI가 하는 설명은 믿지 않는다. 화면에서 직접 읽은 값(창의 프로그램 이름, 단추 이름, 입력 칸의 종류)으로 판정하고,
// AI의 설명은 더 엄하게 만드는 데만 쓴다. 이 파일은 다른 것에 기대지 않는 순수 함수라 tests/safety.test.js로 전부 시험한다.

const exeBase = (name) => String(name || "").toLowerCase().replace(/\.exe$/, "").trim();

/** AI가 볼 수도 만질 수도 없는 프로그램: 명령을 그대로 실행하는 창, 시스템 설정 도구, 비밀번호 관리자 */
const BLOCKED_EXE = new Set([
  "windowsterminal", "wt", "cmd", "powershell", "powershell_ise", "pwsh", "conhost", "openconsole", "mintty", "bash", "wsl", "wslhost", "alacritty", "wezterm-gui", "putty", "kitty", "tabby", "hyper",
  "regedit", "mmc", "taskmgr", "consent", "credentialuibroker", "logonui", "lockapp", "msconfig", "gpedit", "secpol", "diskpart", "wscript", "cscript", "mshta", "rundll32", "msiexec", "schtasks",
  "searchhost", "searchapp", "startmenuexperiencehost", "shellexperiencehost",
  "1password", "bitwarden", "keepass", "keepassxc", "lastpass", "dashlane", "enpass", "nordpass", "protonpass",
  "wehand", "wehand-hand",
]);
const BLOCKED_TITLE = /^(실행|run|windows 보안|windows security|사용자 계정 컨트롤|user account control)$/i;
/** open_app으로 열지 않는 이름 (한글 이름 포함) */
const BLOCKED_APP_NAME = /(명령\s*프롬프트|command prompt|powershell|pwsh|터미널|terminal|레지스트리|registry|regedit|작업 관리자|task manager|^cmd$|^wt$|^run$|^실행$|git bash|^bash$|^wsl|ubuntu|1password|bitwarden|keepass|lastpass|dashlane|로컬 보안|그룹 정책|컴퓨터 관리|디스크 관리)/i;

const EDITORS = new Set(["notepad", "winword", "excel", "powerpnt", "hwp", "hword", "hcell", "hshow", "wordpad", "onenote", "wenote", "wedocs", "soffice.bin", "soffice", "scalc", "swriter", "simpress"]);
const BROWSERS = new Set(["chrome", "msedge", "whale", "firefox", "brave", "opera", "vivaldi", "ego", "arc"]);

const SEND = /((?<!내)보내기|전송|발송|게시|올리기|제출|발행|답장|댓글|공유|상신|신청하기|예약하기)|\b(send|post|publish|submit|share|reply|tweet|comment)\b/i;
const DELETE = /(삭제|지우기|휴지통|비우기|제거|초기화|포맷|덮어쓰기|저장\s*안\s*함|저장하지\s*않|나가기|탈퇴|차단|폐기)|\b(delete|remove|erase|discard|empty|reset|format|uninstall|overwrite|don['’]t save|leave|block|unsubscribe)\b/i;
const PAY = /(결제|구매|주문|송금|이체|충전|구독|후원|입찰|환불|바로\s*사기)|\b(pay|buy|order|checkout|purchase|subscribe|transfer|donate|bid|refund)\b/i;
const GRANT = /(허용|동의|승인|로그인|로그아웃|권한|설치|연결하기|인증)|\b(allow|accept|agree|approve|authorize|grant|install|sign\s*in|log\s*in|log\s*out|sign\s*out)\b/i;
const SECRET = /(비밀번호|암호|인증\s*번호|인증\s*코드|보안\s*코드|보안\s*카드|카드\s*번호|주민\s*(등록)?\s*번호|계좌\s*비밀)|\b(password|passcode|passphrase|pin|otp|cvc|cvv|security code|verification code|card number|one[- ]time)\b/i;
const SEARCH = /(검색|찾기|주소창|주소\s*표시|필터)|\b(search|find|address|url|query|filter|omnibox)\b/i;

/** 열면 실행되는 파일 */
const RUNS = /\.(exe|msi|msix|msixbundle|appx|appxbundle|appinstaller|bat|cmd|com|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|scr|pif|lnk|url|reg|jar|cpl|msc|inf|py|pyw|appref-ms|ahk|settingcontent-ms|iso|img|vhdx?)(?=$|[\s"'),])/i;
/** 열어도 되는 문서·그림 (매크로가 든 문서는 뺀다) */
const DOCUMENT = /\.(txt|md|pdf|docx|xlsx|pptx|hwp|hwpx|csv|png|jpe?g|gif|webp|bmp|mp4|mov|mkv|mp3|wav|m4a)$/i;
const OPEN = /^(열기|open|실행|run)(\(.\))?$/i;

const PRESSABLE = new Set(["button", "splitbutton", "menuitem", "hyperlink", "link", "checkbox", "radiobutton", "togglebutton", "custom", "image", "group"]);

const RISKS = [
  ["pay", PAY, "돈이 나갈 수 있는 단추"],
  ["delete", DELETE, "지우거나 되돌리기 어려운 단추"],
  ["send", SEND, "밖으로 보내거나 올리는 단추"],
  ["grant", GRANT, "허락하거나 로그인 상태를 바꾸는 단추"],
];

/** 단추 이름으로 위험한 종류를 찾는다 */
const riskOfLabel = (label) => {
  const text = String(label || "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const found = RISKS.find(([, pattern]) => pattern.test(text));
  return found ? { kind: found[0], why: found[2] } : null;
};

const allow = () => ({ verdict: "allow" });
const deny = (reason) => ({ verdict: "deny", reason });
const confirm = (kind, reason) => ({ verdict: "confirm", kind, reason });

/** 창을 보거나 만져도 되는지 */
const checkWindow = (win, ownPids = []) => {
  if (!win) return deny("그 창을 찾지 못했어요. list_windows로 다시 확인하세요.");
  const exe = exeBase(win.app);
  if (ownPids.includes(win.pid) || BLOCKED_EXE.has(exe)) return deny(`${win.app}은(는) 안전을 위해 AI가 다루지 않는 프로그램이에요.`);
  if (BLOCKED_TITLE.test(String(win.title || "").trim())) return deny("Windows 보안·실행 창은 AI가 다루지 않아요.");
  return allow();
};

const isSecretField = (element) => !!element && (element.is_password === true || ((/edit|combobox|document/i.test(element.role || "")) && SECRET.test(element.label || "")));

const SEARCH_HOST = /^((www|m|search|map|shopping)\.)?(google\.(com|co\.kr)|naver\.com|daum\.net|bing\.com|youtube\.com|duckduckgo\.com)$/i;

/** 주소가 안전한지. 긴 물음 값에는 화면에서 읽은 정보가 실려 나갈 수 있어 사용자에게 보인다 */
const checkUrl = (value) => {
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`); } catch { return deny("주소 형식이 맞지 않아요."); }
  if (!["http:", "https:"].includes(url.protocol)) return deny("http·https 주소만 열 수 있어요.");
  if (url.username || url.password) return deny("아이디·비밀번호가 든 주소는 열지 않아요.");
  // 한글은 주소에서 길어지므로 풀어서 센다. 검색 사이트는 검색어가 들어가는 것이 보통이라 조금 넉넉하다
  let rest = `${url.pathname}${url.search}${url.hash}`;
  try { rest = decodeURIComponent(rest); } catch { /* 풀 수 없으면 그대로 센다 */ }
  if (rest.length > (SEARCH_HOST.test(url.hostname) ? 160 : 90) || url.hostname.length > 60) return confirm("url", "주소에 긴 값이 들어 있어요. 화면의 정보가 함께 나갈 수 있어요.");
  return allow();
};
/** 주소창에 친 글이 주소처럼 보이면 같은 검사를 한다 */
const looksLikeUrl = (text) => /^[a-z][a-z0-9+.-]*:/i.test(text.trim()) || /^[^\s]+\.[a-z]{2,}([/?#:]|$)/i.test(text.trim());

/** 파일 탐색기의 Enter. 주소창은 명령을 그대로 실행하고, 목록에서는 고른 파일을 연다(프로그램이면 실행된다) */
const checkExplorerEnter = (typed) => {
  const text = String(typed?.text || "").trim();
  if (typed?.fresh && /(주소|address)/i.test(typed.label || "")) {
    const folder = /^([a-z]:|\\\\[^\\/]+)([\\/][^\\/:*?"<>|]+)*[\\/]?$/i.test(text) && !RUNS.test(text);
    return folder ? confirm("open", `이 자리를 열어요: ${text}`) : deny("탐색기 주소창은 명령을 실행할 수 있어서 폴더 자리만 넣을 수 있어요.");
  }
  if (typed?.fresh && /(검색|search)/i.test(typed.label || "")) return allow();
  return confirm(typed?.fresh ? "change" : "open", typed?.fresh ? "이름을 정하거나 고른 것을 열어요." : "고른 파일이나 폴더를 열어요. 프로그램이면 실행돼요.");
};

/** Enter를 눌러도 되는지. 채팅·입력 양식에서 Enter는 보내기다. 편집기에서는 줄바꿈이고, 검색 칸에서는 찾기다 */
const checkEnter = ({ win, typed, tabbed }) => {
  const exe = exeBase(win.app);
  // Tab으로 옮겨 간 자리는 '저장 안 함' 같은 단추일 수 있다 (엑셀의 Tab은 옆 칸으로 가는 것이라 괜찮다)
  if (tabbed && !/^(excel|hcell|scalc)$/.test(exe)) return confirm("send", "Tab으로 옮겨 간 단추를 눌러요. 무엇인지 확인해 주세요.");
  if (EDITORS.has(exe)) return allow();
  if (exe === "explorer") return checkExplorerEnter(typed);
  if (typed?.fresh && typed.label && SEARCH.test(typed.label)) {
    if (looksLikeUrl(typed.text || "")) return checkUrl(typed.text.trim());
    return (typed.text || "").length > 200 ? confirm("url", "검색어가 아주 길어요. 화면의 정보가 함께 나갈 수 있어요.") : allow();
  }
  return confirm("send", "Enter를 누르면 내용이 보내지거나 제출될 수 있어요.");
};

const KEY_ALIAS = { enter: "return", esc: "escape", del: "delete", control: "ctrl", option: "alt", windows: "win", cmd: "win", meta: "win", super: "win", pgup: "pageup", pgdn: "pagedown", spacebar: "space", backspace: "backspace" };
const normalizeKeys = (keys) => (Array.isArray(keys) ? keys : String(keys || "").split("+")).map((key) => String(key).trim().toLowerCase()).filter(Boolean).map((key) => KEY_ALIAS[key] || key);
const MODIFIERS = new Set(["ctrl", "shift", "alt", "win"]);

const checkKeys = ({ win, keys, typed, tabbed, hasPassword }) => {
  const list = normalizeKeys(keys);
  const main = list.filter((key) => !MODIFIERS.has(key));
  const mods = list.filter((key) => MODIFIERS.has(key));
  if (main.length !== 1) return deny("키는 한 번에 하나(와 Ctrl·Shift·Alt)만 누를 수 있어요.");
  const key = main[0];
  if (mods.includes("win")) return deny("Windows 키 조합은 쓰지 않아요. 프로그램은 open_app으로 여세요.");
  if (mods.includes("ctrl") && mods.includes("alt")) return deny("Ctrl+Alt 조합은 쓰지 않아요.");
  const exe = exeBase(win.app);
  if (key === "return" || key === "space") return checkEnter({ win, typed, tabbed });
  if (hasPassword && !mods.includes("ctrl") && [...key].length === 1) return deny("비밀번호 칸이 있는 화면에서는 글자를 하나씩 누르지 않아요. 글은 type_text로 칸을 정해서 넣으세요.");
  if (key === "delete" && (exe === "explorer" || mods.includes("shift"))) return confirm("delete", "파일을 지우는 키예요.");
  if (key === "f4" && mods.includes("alt")) return confirm("delete", "창을 닫아요. 저장하지 않은 내용이 사라질 수 있어요.");
  if (mods.includes("ctrl") && (key === "w" || key === "q")) return confirm("delete", "탭이나 프로그램을 닫아요. 저장하지 않은 내용이 사라질 수 있어요.");
  if (mods.includes("ctrl") && key === "d" && exe === "explorer") return confirm("delete", "파일을 지우는 키예요.");
  if ((mods.includes("ctrl") && key === "v") || (mods.includes("shift") && key === "insert")) return confirm("paste", "클립보드에 든 것을 붙여 넣어요. 무엇이 들었는지 AI는 몰라요.");
  if (mods.includes("ctrl") && (key === "`" || key === "j") && /^(code|cursor|windsurf)$/.test(exe)) return deny("편집기 안의 터미널은 다루지 않아요.");
  if (mods.includes("alt") && key === "s" && /^(outlook|olk|hxoutlook)$/.test(exe)) return confirm("send", "메일을 보내는 키예요.");
  // Alt+글자는 이름을 읽지 않고 메뉴·단추를 바로 누른다 (예: 저장할까요? 창의 '저장 안 함')
  if (mods.includes("alt") && /^[a-z0-9]$/.test(key)) return confirm("unknown", "Alt와 글자 키는 메뉴나 단추를 바로 눌러요. 무엇인지 확인해 주세요.");
  return allow();
};

/**
 * 행동 하나를 판정한다.
 * @param {{ type: string, win?: object, element?: object|null, label?: string, text?: string, keys?: string[], url?: string, name?: string }} action
 * @param {{ ownPids?: number[], typed?: { text: string, label: string, fresh: boolean } | null, hasPassword?: boolean, sendByUser?: boolean }} context
 */
const judge = (action, context = {}) => {
  const { type, win, element } = action;
  if (type === "open_url") return checkUrl(String(action.url || "").trim());
  if (type === "open_app") {
    const name = String(action.name || "").trim();
    if (!name || /[\\/:*?"<>|]/.test(name) || /\.(exe|bat|cmd|ps1|vbs|js|msi|lnk|com|scr)$/i.test(name)) return deny("프로그램은 이름으로만 열 수 있어요 (파일 경로는 안 돼요).");
    return BLOCKED_APP_NAME.test(name) ? deny("안전을 위해 AI가 열지 않는 프로그램이에요.") : allow();
  }
  const windowVerdict = checkWindow(win, context.ownPids);
  if (windowVerdict.verdict !== "allow" || type === "look" || type === "scroll") return windowVerdict;

  if (type === "type_text") {
    const text = String(action.text ?? "");
    if (isSecretField(element) || (!element && context.hasPassword)) return deny("비밀번호·인증번호·카드 번호 칸에는 AI가 글을 넣지 않아요. 사용자가 직접 넣어야 해요.");
    if (element && /(터미널|terminal)/i.test(element.label || "")) return deny("터미널에는 글을 넣지 않아요.");
    const editor = EDITORS.has(exeBase(win.app));
    if (!editor && /\t/.test(text)) return deny("탭 글자는 다른 칸으로 넘어가서 넣지 않아요. 칸마다 따로 넣으세요.");
    if (!editor && /[\r\n]/.test(text)) {
      if (context.sendByUser) return deny("이 프로그램에서는 줄바꿈이 보내기가 될 수 있어요. 한 줄로 넣으세요.");
      return confirm("send", "줄바꿈이 Enter로 들어가 바로 보내질 수 있어요.");
    }
    return allow();
  }
  if (type === "press_keys") {
    const verdict = checkKeys({ win, keys: action.keys, typed: context.typed, tabbed: context.tabbed, hasPassword: context.hasPassword });
    if (verdict.verdict === "confirm" && verdict.kind === "send" && context.sendByUser) return deny("이 프로그램은 보내기를 사용자가 직접 눌러야 해요. 글만 넣어 두고, 사용자에게 Enter를 눌러 달라고 알려 주세요.");
    return verdict;
  }
  if (type === "click" || type === "drag") {
    const role = String(element?.role || "").toLowerCase();
    const seen = element?.label || "";
    // 목록 줄·긴 링크는 글 제목일 뿐이라(예: "결제 안내" 메일) 이름만으로 막지 않는다
    const judged = !element || (PRESSABLE.has(role) && (role !== "hyperlink" || seen.length <= 24));
    const risk = (judged && riskOfLabel(seen)) || riskOfLabel(String(action.label || "").slice(0, 40));
    if (risk) {
      if (risk.kind === "send" && context.sendByUser) return deny("이 프로그램은 보내기를 사용자가 직접 눌러야 해요. 글만 넣어 두고 사용자에게 알려 주세요.");
      return confirm(risk.kind, `${risk.why}예요${seen || action.label ? `: ${seen || action.label}` : ""}.`);
    }
    // 파일을 열면 실행될 수 있다. 확장자가 안 보이는 탐색기에서는 문서인 것이 분명할 때만 그냥 연다
    const name = `${seen} ${element?.value || ""} ${action.label || ""}`;
    if (exeBase(win.app) === "explorer") {
      if (type === "drag") return confirm("change", "파일을 옮길 수 있어요.");
      const opening = action.double || OPEN.test(seen.trim()) || OPEN.test(String(action.label || "").trim());
      if (opening && !action.folder && !(action.double && DOCUMENT.test(seen.trim()))) return confirm("open", `파일이나 폴더를 열어요. 프로그램이면 실행돼요${seen ? `: ${seen}` : ""}.`);
    } else if (RUNS.test(name)) return confirm("open", `프로그램 파일로 보여요: ${seen || action.label}.`);
    // 이름을 읽을 수 없는 곳은 무엇인지 모른다. 글을 넣어 둔 창이면 보내기 단추일 수 있다
    if (!seen && context.typed?.text) {
      return context.sendByUser ? deny("이름을 알 수 없는 곳이라 누르지 않아요. 이 프로그램의 보내기는 사용자가 직접 눌러야 해요.")
        : confirm("unknown", "이름을 읽을 수 없는 곳이에요. 글을 넣어 둔 창이라 보내기 단추일 수 있어요.");
    }
    return allow();
  }
  return deny(`모르는 행동이에요: ${type}`);
};

module.exports = { judge, checkWindow, checkUrl, riskOfLabel, isSecretField, normalizeKeys, exeBase, BLOCKED_EXE, BROWSERS, EDITORS };
