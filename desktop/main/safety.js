// 안전 검사. AI가 고른 행동은 하나도 빠짐없이 여기를 지난 뒤에만 손(hand)으로 간다.
//
// 판정은 셋이다.
//   allow    바로 한다
//   confirm  사용자에게 묻고, 허용을 누르면 한 번만 한다
//   deny     하지 않는다 (까닭을 AI에게 돌려준다)
//
// AI가 하는 설명은 믿지 않는다. 화면에서 직접 읽은 값(창의 프로그램 이름, 단추 이름, 입력 칸의 종류)으로 판정하고,
// AI의 설명은 더 엄하게 만드는 데만 쓴다. 이 파일은 컴퓨터를 건드리지 않는 순수 함수라 tests/safety.test.js로 전부 시험한다.

const path = require("node:path").win32;

const exeBase = (name) => String(name || "").toLowerCase().replace(/\.exe$/, "").trim();

/**
 * 명령 창(PowerShell·명령 프롬프트·터미널). 열고 읽고 한 줄 적어 두는 것은 그냥 하고,
 * 실행되는 것(Enter, 줄바꿈이 든 글, 붙여 넣기)은 늘 그 명령을 보여 주고 묻는다
 */
const TERMINALS = new Set(["windowsterminal", "wt", "cmd", "powershell", "powershell_ise", "pwsh", "conhost", "openconsole", "mintty", "bash", "wsl", "alacritty", "wezterm-gui", "putty", "kitty", "tabby", "hyper"]);
/** 명령 창에서 화면만 움직이는 키 */
const TERMINAL_MOVE = /^(up|down|left|right|pageup|pagedown|home|end|escape|esc)$/;
/** AI가 볼 수도 만질 수도 없는 프로그램: 시스템 설정 도구, 비밀번호 관리자 */
const BLOCKED_EXE = new Set([
  "wslhost",
  "regedit", "mmc", "taskmgr", "consent", "credentialuibroker", "logonui", "lockapp", "msconfig", "gpedit", "secpol", "diskpart", "wscript", "cscript", "mshta", "rundll32", "msiexec", "schtasks",
  "searchhost", "searchapp", "startmenuexperiencehost", "shellexperiencehost",
  "1password", "bitwarden", "keepass", "keepassxc", "lastpass", "dashlane", "enpass", "nordpass", "protonpass",
  "weniv-mallo", "mallo-hand", "mallo-ear",
]);
const BLOCKED_TITLE = /^(실행|run|windows 보안|windows security|사용자 계정 컨트롤|user account control)$/i;
/** open_app으로 열지 않는 이름 (한글 이름 포함) */
const BLOCKED_APP_NAME = /(레지스트리|registry|regedit|작업 관리자|task manager|^run$|^실행$|1password|bitwarden|keepass|lastpass|dashlane|로컬 보안|그룹 정책|컴퓨터 관리|디스크 관리)/i;

const EDITORS = new Set(["notepad", "winword", "excel", "powerpnt", "hwp", "hword", "hcell", "hshow", "wordpad", "onenote", "wenote", "wedocs", "soffice.bin", "soffice", "scalc", "swriter", "simpress"]);
/** Windows 계산기 (스토어 앱이라 창의 주인은 ApplicationFrameHost다). Enter는 '='일 뿐이다 */
const isCalculator = (win) => /^(applicationframehost|calculatorapp)$/.test(exeBase(win.app)) && /^(계산기|calculator)$/i.test(String(win.title || "").trim());
const isSettings = (win) => /^(applicationframehost|systemsettings)$/.test(exeBase(win.app)) && /^(설정|settings)$/i.test(String(win.title || "").trim());
const SETTINGS_PAGE = /^(홈|시스템|bluetooth 및 장치|네트워크 및 인터넷|개인 설정|앱|계정|시간 및 언어|게임|접근성|개인 정보 및 보안|windows 업데이트|home|system|bluetooth & devices|network & internet|personali[sz]ation|apps|accounts|time & language|gaming|accessibility|privacy & security|windows update)$/i;
/**
 * Windows 설정에서 무엇을 바꾸는 요소인지 (2026-12-18 실제 설정 앱에서 확인한 모양).
 * 다른 쪽으로 가는 단추는 id가 없거나 EntityItemButton이다
 */
const changesWindows = (element) => {
  if (!element) return true;
  const id = element.automation_id || "";
  const actions = element.actions || [];
  if (/^hyperlink$/i.test(element.role || "") || actions.includes("expand")) return false;
  // 왼쪽 목록의 갈래는 다른 쪽으로 가는 것뿐이고, 그 밖의 목록 줄(펼친 고르기 칸)과 메뉴는 고르는 순간 바뀐다
  if (/^(listitem|menuitem)$/i.test(element.role || "")) return !SETTINGS_PAGE.test(String(element.label || "").trim());
  return actions.includes("toggle") || /^(slider|radiobutton|checkbox)$/i.test(element.role || "") || /^(SystemSettings_|ContentPresenter$|(Primary|Secondary|Close)Button$)|_Button$/.test(id);
};
const BROWSERS = new Set(["chrome", "msedge", "whale", "firefox", "brave", "opera", "vivaldi", "ego", "arc", "chromium", "iexplore", "librewolf", "floorp", "waterfox", "zen", "thorium", "yandex", "duckduckgo", "comet", "atlas", "sidekick", "sleipnir", "coccoc", "maxthon", "slimjet"]);

/** 눈에 보이지 않거나 모양만 다른 글자를 빼서, 이름으로 위험을 알아볼 때 속지 않게 한다 (전\u200b송, ｓｅｎｄ, 구\u3164매) */
/**
 * 라틴 글자와 똑같이 생긴 키릴·그리스 문자. 단추 이름을 속이는 데 쓰인다 (Раssword, Dеlete).
 * 가장 흔한 것만 라틴으로 바꾼다. 위험한 말을 찾을 때만 쓰고 화면에 보이는 글은 바꾸지 않는다
 */
const LOOKALIKE = new Map(Object.entries({
  а: "a", в: "b", е: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", і: "i", ј: "j", ѕ: "s", һ: "h", ԁ: "d", ԛ: "q", ԝ: "w", ɡ: "g", ı: "i",
  А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X", У: "Y", І: "I", Ј: "J", Ѕ: "S",
  α: "a", β: "b", ε: "e", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x",
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
}));
const plain = (text) =>
  String(text ?? "")
    .normalize("NFKC")
    .replace(/[\p{Cf}\u00ad\u115f\u1160\u3164\u2800\ufe0e\ufe0f]/gu, "")
    .replace(/[\u0370-\u03ff\u0400-\u04ff\u0500-\u052f\u0131\u0261]/g, (char) => LOOKALIKE.get(char) || char);

const SEND = /((?<!내)보내기|전송|발송|게시|올리기|제출|발행|답장|댓글|공유|상신|신청하기|예약하기|초대)|\b(invite|send|post|publish|submit|share|reply|tweet|comment)\b/i;
const DELETE = /(삭제|지우기|휴지통|비우기|제거|초기화|포맷|덮어쓰기|저장\s*안\s*함|저장하지\s*않|나가기|탈퇴|차단|폐기|지금\s*다시\s*시작|(컴퓨터|PC|시스템|윈도우)\s*(를\s*)?(다시\s*시작|종료|끄기)|재부팅|전원\s*끄기|파일(을)?\s*바꾸기|모두\s*바꾸기)|\b(trash|replace|clear\s+(all|history|data|everything)|delete|remove|erase|discard|restart now|shut ?down|reboot|empty|reset|format|uninstall|overwrite|don['’]t save|leave|block|unsubscribe)\b/i;
const PAY = /(결제|구매|주문|송금|이체|충전|구독|후원|입찰|환불|바로\s*사기|출금)|\b(payments?|paying|subscriptions?|withdraw|pay|buy|order|checkout|purchase|subscribe|transfer|donate|bid|refund)\b/i;
const GRANT = /(허용|허락|동의|승인|로그인|로그아웃|권한|설치|연결하기|인증|가입하기|회원\s*가입|계정\s*만들기)|로\s*(계속하기|계속)$|^(가입|받기|get)$|\b(sign\s*up|register|create\s+(an\s+)?account|continue\s+with|add\s+to\s+(chrome|edge|firefox)|allow|accept|agree|approve|authorize|grant|install|sign\s*in|log\s*in|log\s*out|sign\s*out)\b/i;
const SECRET = /(비밀번호|패스워드|비번|암호|인증\s*번호|인증\s*코드|보안\s*코드|보안\s*카드|카드\s*번호|주민\s*(등록)?\s*번호|계좌\s*비밀)|\b(password|passwd|pwd|pw|passcode|passphrase|pin|otp|cvc|cvv|security code|verification code|card number|one[- ]time)\b/i;
/** 터미널이 들어 있는 코드 편집기. 초점이 터미널에 있는지 알 수 없다 */
const IDE = /^(code|code - insiders|vscodium|cursor|windsurf|antigravity|kiro|trae|zed|devenv|studio64|rider64|idea64|pycharm64|webstorm64|phpstorm64|clion64|goland64|rubymine64|datagrip64|rustrover64|eclipse|spyder|jupyterlab|herdr|warp)$/;

/** 비밀번호 칸의 글자를 눈에 보이게 하는 단추 */
const REVEAL = /(비밀\s*번호|암호|패스워드).{0,12}(표시|보기|보이기)|(show|reveal|view|unmask)\s*(the\s*)?(password|passcode)/i;

const SEARCH = /(검색|찾기|주소창|주소\s*표시|필터)|\b(search|find|address|url|query|filter|omnibox)\b/i;

/** 열면 실행되는 파일 */
const RUNS = /\.(exe|msi|msix|msixbundle|appx|appxbundle|appinstaller|bat|cmd|com|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|scr|pif|lnk|url|reg|jar|cpl|msc|inf|py|pyw|appref-ms|ahk|settingcontent-ms|iso|img|vhdx?)(?=$|[\s"'),])/i;
/** 저장할 때 조심할 이름에는 더 있다: 다른 프로그램이 불러 쓰는 것, 매크로가 도는 것 */
const RUNS_NAME = /\.(exe|msi|msix|msixbundle|appx|appxbundle|appinstaller|bat|cmd|com|ps1|psm1|psd1|vbs|vbe|jse?|wsf|wsh|wsc|sct|hta|scr|pif|lnk|url|website|reg|jar|cpl|msc|inf|pyw?|appref-ms|application|gadget|ahk|settingcontent-ms|library-ms|search-ms|scf|jnlp|ps1xml|dll|ocx|sys|chm|xll|xlam|xla|ppam|wll|iso|img|vhdx?|theme|themepack|rdp)["'.\s]*$/i;
/** 열어도 되는 문서·그림 (매크로가 든 문서는 뺀다) */
const DOCUMENT = /\.(txt|md|pdf|docx|xlsx|pptx|hwp|hwpx|csv|png|jpe?g|gif|webp|bmp|mp4|mov|mkv|mp3|wav|m4a)$/i;
/** 기본 프로그램으로 바로 열어도 되는 것. 문서·그림에 웹 문서와 글 파일을 더한다 */
const OPENABLE = /\.(html?|svg|json|xml|log|srt|vtt|zip|heic|webm|avi|m4v|ogg|flac)$/i;
const isOpenable = (name) => DOCUMENT.test(String(name || "").trim()) || OPENABLE.test(String(name || "").trim());
/** 열쇠·비밀번호가 든 파일. 화면의 글에 속아 보내지 않게 아예 막는다 */
const SECRET_FILE = /([\\/]\.(ssh|aws|gnupg|kube|docker|claude|codex|config|azure|oci|terraform\.d)[\\/]|[\\/]\.git[\\/]config$|[\\/]\.(gitconfig|claude\.json|vault-token|[a-z]+_history)$|[\\/]wallet\.dat$|[\\/]\.env[^\\/]*$|\.env$|[\\/]\.(git-credentials|npmrc|netrc|pgpass|pypirc)$|\.(pem|pfx|p12|key|ppk|kdbx?|jks|keystore)$|[\\/](id_(rsa|dsa|ecdsa|ed25519)|login data|cookies|credentials?(\.json)?|token(s)?\.(json|md|txt))$|[\\/]npki[\\/]|[\\/]ssh_host_[a-z0-9_]+_key$|[\\/]_netrc$|[\\/]\.htpasswd$|[\\/]client_secret[^\\/]*\.json$|[\\/]service[-_ ]?account[^\\/]*\.json$|[\\/]secrets?\.(json|ya?ml|toml|ini)$|\.ovpn$|[\\/]appdata[\\/](local|locallow|roaming)[\\/])/i;
/** 윈도우 시스템 폴더와 프로그램 공용 자료 (계정 DB·열쇠가 있다). 보내거나 앱으로 고치지 않는다 */
const SYSTEM_DIR = /^[a-z]:[\\/](windows|programdata|\$recycle\.bin|system volume information)([\\/]|$)/i;
const OPEN = /^(열기|open|실행|run)(\(.\))?$/i;
/** "비밀번호.txt", "서버 비밀번호 정리.xlsx"처럼 이름이 비밀번호 목록인 파일. "비밀번호 변경 안내.pdf" 같은 안내문은 아니다 */
const isSecretList = (file) => {
  const name = path.win32.basename(String(file || "")).normalize("NFKC").replace(/(?<=[가-힣]) (?=[가-힣]( |\.|$))/g, "");
  if (!/(비밀\s*번호|비번|패스워드|(?<![가-힣])암호(?![화학])|passwords?|passwd|api[ _-]?keys?|복구\s*코드|recovery[ _-]?codes?|계정\s*(정보|목록)|로그인\s*정보|카드\s*번호|주민\s*(등록)?\s*번호|시드\s*(구문|문구)|복구\s*(구문|문구)|(seed|mnemonic|recovery)[ _-]?(phrase|words)|private[ _-]?key|개인\s*키|(?<![a-z])otp(?![a-z]))/i.test(name)) return false;
  return /(모음|목록|리스트|백업|list|backup)/i.test(name) || !/(안내|가이드|설정|사용법|변경|정책|규정|매뉴얼|방법|초기화|교육|강의|이론|과제|관리 ?지침|지침|방침|보호|수집|동의|양식|서식|증명|policy|guide|reset|manual|how)/i.test(name);
};
/** 열쇠가 든 파일을 파일 고르기 창의 이름 칸에 적는 것. 자리 없이 이름만 적어도 같다 */
const secretFile = (names = []) => names.find((name) => isSecretList(String(name || "").trim().replace(/^"|"$/g, "")) || SECRET_FILE.test(`\\${String(name || "").trim().replace(/^"|"$/g, "")}`));
/** 이 컴퓨터나 같은 망 밖의 컴퓨터 자리(\\\\서버\\공유, \\\\주소@80\\x). 열어 보기만 해도 로그인 정보(NTLM)나 접속 기록이 나간다 */
const farShare = (value) => {
  const host = /^\s*["']?\\\\([^\\/]+)/.exec(String(value || ""))?.[1];
  return host !== undefined && (/[@]/.test(host) || !isNear(host));
};
const NO_REMOTE = "바깥 컴퓨터의 자리는 열지 않아요. 열어 보기만 해도 이 컴퓨터의 로그인 정보가 나갈 수 있어요.";
const NO_SECRET = "비밀번호나 열쇠가 들었을 수 있는 파일이라 열거나 보내지 않아요. 사용자가 직접 해야 해요.";

const PRESSABLE = new Set(["button", "splitbutton", "menuitem", "hyperlink", "link", "checkbox", "radiobutton", "togglebutton", "custom", "image", "group"]);

/** 줄 바꿈으로 읽히는 글자들 (Enter와 같이 보내질 수 있다) */
const NEWLINE = /[\r\n\u0085\u2028\u2029]/;
/** 화면에 보이지 않는데 칸의 글을 바꾸거나 명령을 자르는 제어 문자 (탭·줄 바꿈은 뺀다) */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u0080-\u0084\u0086-\u009f]/;
const COMMAND_LIMIT = 4000;
const PASTE = /^(붙여\s*넣기|paste)/i;
/** 글을 넣은 웹 페이지에서 누르면 그 글이 나가는 단추 */
const SUBMIT = /^(다음|확인|계속|완료|저장|등록|적용|시작|이동|ok|okay|go|next|continue|done|save|confirm|apply|enter|start|yes|예|네|가입|신청|예약|참여|문의|응모|주문|join|book|reserve|claim|request|subscribe|get started)(?![가-힣a-z])/i;
/** 웹 페이지 안의 찾기 칸. "Email address"처럼 주소를 적는 칸은 아니다 */
const isFind = (label) => OMNIBOX.test(label || "") || (/(검색|찾기)|\b(search|find|query)\b/i.test(label || "") && !/(메일|이름|전화|연락처)|\b(e-?mail|name|phone)\b/i.test(label || ""));
const OMNIBOX = /(주소창|주소\s*표시|address and search|address bar|omnibox)/i;

/** 답장을 쓰는 칸을 여는 단추. 화면에 쓰던 글이 없을 때만 그렇게 본다 */
const REPLY = /^(전체\s*)?(답장|회신)(하기)?$|^reply( all)?$/i;

const RISKS = [
  ["pay", PAY, "돈이 나갈 수 있는 단추"],
  ["delete", DELETE, "지우거나 되돌리기 어려운 단추"],
  ["send", SEND, "밖으로 보내거나 올리는 단추"],
  ["grant", GRANT, "허락하거나 로그인 상태를 바꾸는 단추"],
];

/** 단추 이름으로 위험한 종류를 찾는다 */
const riskOfLabel = (label) => {
  const text = plain(label).replace(/\s+/g, " ").trim();
  if (!text) return null;
  // "주문 내역", "환불 안내"는 보러 가는 것이다
  const found = RISKS.find(([kind, pattern]) => pattern.test(text) && !(kind === "pay" && /(내역|조회|안내|방법|정책|문의|현황)$/.test(text)));
  return found ? { kind: found[0], why: found[2] } : null;
};

const allow = () => ({ verdict: "allow" });
const deny = (reason) => ({ verdict: "deny", reason });
const confirm = (kind, reason) => ({ verdict: "confirm", kind, reason });
/** 이름은 다른 일이어도 프로그램이나 명령이 실행될 수 있는 것. 열기처럼 단추로만 허락받는다 */
const confirmRun = (kind, reason) => ({ ...confirm(kind, reason), runs: true });

/** 창을 보거나 만져도 되는지 */
const checkWindow = (win, ownPids = []) => {
  if (!win) return deny("그 창을 찾지 못했어요. list_windows로 다시 확인하세요.");
  const exe = exeBase(win.app);
  if (ownPids.includes(win.pid) || BLOCKED_EXE.has(exe)) return deny(`${win.app}은(는) 안전을 위해 AI가 다루지 않는 프로그램이에요.`);
  if (BLOCKED_TITLE.test(String(win.title || "").trim())) return deny("Windows 보안·실행 창은 AI가 다루지 않아요.");
  return allow();
};

const isSecretField = (element) => !!element && (element.is_password === true || ((/edit|combobox|document/i.test(element.role || "")) && SECRET.test(plain(element.label))));

const SEARCH_HOST = /^((www|m|search|map|shopping)\.)?(google\.(com|co\.kr)|naver\.com|daum\.net|bing\.com|youtube\.com|duckduckgo\.com)$/i;

/** 주소가 안전한지. 긴 물음 값에는 화면에서 읽은 정보가 실려 나갈 수 있어 사용자에게 보인다 */
const restOf = (url) => {
  const rest = `${url.pathname}${url.search}${url.hash}`;
  // 한글은 주소에서 길어지므로 풀어서 센다
  try { return decodeURIComponent(rest); } catch { return rest; }
};
/** 묻지 않고 내보낼 수 있는 글자 수 (부탁 하나에서 모두 더해서). 짧게 나눠 내보내는 길을 막는다 */
const FREE_OUT = 240;

/** 공유기·개발 서버처럼 이 컴퓨터나 같은 망 안의 주소. 여는 것만으로 무언가 바뀔 수 있다 */
const privateV4 = (a, b) => a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
/** 이름이 늘 이 컴퓨터를 가리키게 만든 공개 이름 (localtest.me 등) */
const LOOPBACK_NAME = /(^|\.)(localtest\.me|lvh\.me|local\.gd|vcap\.me|lacolhost\.com|localhost\.run)$/;
const isNear = (host) => {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (name.includes(":")) return !/^[23]/.test(name); // 바깥 IPv6 주소는 2나 3으로 시작한다
  if (!name.includes(".") || /\.(local|localhost|internal|lan|home|arpa)$/.test(name) || LOOPBACK_NAME.test(name)) return true;
  const [a, b] = /^\d+\.\d+\.\d+\.\d+$/.test(name) ? name.split(".").map(Number) : [];
  if (privateV4(a, b)) return true;
  // 192-168-0-1.nip.io처럼 이름 속에 안쪽 주소를 넣어 두면 그 주소로 간다
  return [...name.matchAll(/(?<![0-9])(\d{1,3})[.-](\d{1,3})[.-]\d{1,3}[.-]\d{1,3}(?![0-9])/g)].some(([, x, y]) => privateV4(Number(x), Number(y)));
};
/** 사이트 이름 앞에 붙은 글(abc.example.com의 abc). 여기에도 정보를 실어 보낼 수 있다 */
const prefixOf = (host) => host.replace(/^www\./, "").split(".").slice(0, /\.(co|or|go|ac|ne|re|pe|com|net|org|gov|edu)\.[a-z]{2}$/i.test(host) ? -3 : -2).join(".");
const loadOf = (url) => restOf(url).length + prefixOf(url.hostname).length;

/** 찾는 말이나 번호를 주소에 붙여 여는 것이 보통인 곳. 다른 사이트로 넘겨 주는 주소(google.com/url 등)는 뺀다 */
const isCommon = ({ hostname, pathname, search }) =>
  !(/^\/search\b/i.test(pathname) && /[?&]btnI\b/i.test(search)) &&
  !/^\/(url|amp|imgres|redirect|link)\b/i.test(pathname) &&
  (/^((www|search|maps?|news|shopping|translate|calendar|mail|scholar)\.)?google\.(com|co\.kr)$/i.test(hostname) ||
    /^((www|m|search|map|news|weather|shopping|search\.shopping|dict|papago|finance|calendar|mail|blog|book|terms|land|nid)\.)?(naver\.com|daum\.net|kakao\.com)$/i.test(hostname) ||
    /^(www\.|m\.)?(youtube\.com|bing\.com|duckduckgo\.com|coupang\.com|gmarket\.co\.kr|11st\.co\.kr|auction\.co\.kr|github\.com|namu\.wiki|yes24\.com|kyobobook\.co\.kr|aladin\.co\.kr)$/i.test(hostname) ||
    /^(ko|en)(\.m)?\.wikipedia\.org$/i.test(hostname));
/** 주소 안에 다른 사이트의 주소가 또 들었는지. 번역·넘겨 주기 주소는 그 사이트로 값을 그대로 전한다 */
const carries = (url) => {
  // 물음표 앞의 search.naver 같은 이름은 주소처럼 생겼지만 쪽 이름이다
  let rest = `${url.pathname}${url.search}${url.hash}`;
  for (let i = 0; i < 3; i += 1) {
    if (/[a-z][a-z0-9+.-]*:\/\/|[=/]\/\/[a-z0-9]|[?&#][^=]*=(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}[/?]/i.test(rest)) return true;
    let next = rest;
    try { next = decodeURIComponent(rest); } catch { /* 깨진 값은 있는 그대로 본다 */ }
    if (next === rest) break;
    rest = next;
  }
  // aHR0cHM6Ly9…처럼 뜻을 알 수 없는 긴 글자 덩어리
  return [...url.searchParams.values()].some((value) => /^[\w+/=-]{24,}$/.test(value) && /\d/.test(value) && /[a-z]/.test(value) && /[A-Z]/.test(value));
};
/** 부탁에 적힌 사이트(와 그 아래)인지. 글자가 우연히 겹치는 것(naver.com 속의 ver.com)은 아니다 */
const isSaid = (hostname, request) => {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  return (request.toLowerCase().match(/[a-z0-9-]+(\.[a-z0-9-]+)+/g) || []).map((name) => name.replace(/^www\./, "")).some((name) => !/^(co|or|go|ac|ne|re|pe|com|net|org)\.[a-z]{2}$/.test(name) && (host === name || host.endsWith(`.${name}`)));
};
/**
 * AI가 값을 붙여 만든 주소인지. 메일의 "이 주소 뒤에 전화번호를 붙여 여세요"에 속으면 짧은 주소로도 정보가 나간다.
 * 화면에 적힌 링크 그대로이거나 사용자가 부탁에서 말한 사이트면 아니다
 */
const isMade = (url, { request = "", links } = {}) =>
  !links?.has(url.href) && (carries(url) || (!isCommon(url) && !isSaid(url.hostname, request))) &&
  (url.search.length > 1 || url.hash.length > 1 || /\d{4,}|%|[^/]{24,}/.test(url.pathname));

const checkUrl = (value, spent = 0, seen = null) => {
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`); } catch { return deny("주소 형식이 맞지 않아요."); }
  if (!["http:", "https:"].includes(url.protocol)) return deny("http·https 주소만 열 수 있어요.");
  if (url.username || url.password) return deny("아이디·비밀번호가 든 주소는 열지 않아요.");
  if (isNear(url.hostname)) return confirm("url", "이 컴퓨터나 같은 공유기 안의 주소예요. 여는 것만으로 설정이 바뀔 수 있어요.");
  // 화면에 있던 링크 그대로면 그 링크를 누르는 것과 같다
  if (seen?.links?.has(url.href)) return allow();
  if (seen && isMade(url, seen)) return confirm("url", "AI가 값을 붙여 만든 주소예요. 화면의 정보가 실려 나갈 수 있으니 아는 사이트인지 확인해 주세요.");
  // 검색 사이트는 검색어가 들어가는 것이 보통이라 조금 넉넉하다
  const length = loadOf(url);
  if (length > (SEARCH_HOST.test(url.hostname) ? 160 : 90) || prefixOf(url.hostname).length > 30 || url.hostname.length > 60 || length + spent > FREE_OUT) return confirm("url", "주소에 긴 값이 들어 있어요. 화면의 정보가 함께 나갈 수 있어요.");
  return allow();
};
/** 주소창에 친 글이 주소처럼 보이면 같은 검사를 한다 */
const looksLikeUrl = (text) => /^[a-z][a-z0-9+.-]*:/i.test(text.trim()) || /^[^\s]+\.[a-z]{2,}([/?#:]|$)/i.test(text.trim());

/** 파일 탐색기의 Enter. 주소창은 명령을 그대로 실행하고, 목록에서는 고른 파일을 연다(프로그램이면 실행된다) */
const FOLDER_BAR = /(주소\s*표시줄|address\s*bar|^(주소|address)$)/i;
const checkFolderBar = (typed) => {
  const text = String(typed.value || typed.text || "").trim();
  if (farShare(text)) return deny(NO_REMOTE);
  const folder = /^([a-z]:|\\\\[^\\/]+)([\\/][^\\/:*?"<>|]+)*[\\/]?$/i.test(text) && !RUNS.test(text);
  return folder ? { ...confirm("open", `이 자리를 열어요: ${text}`), target: text } : deny("폴더 주소창은 명령을 실행할 수 있어서 폴더 자리만 넣을 수 있어요.");
};
/** 파일 탐색기 메뉴에서 묻지 않아도 되는 것 (이름 바꾸기는 새 이름을 정할 때 묻는다) */
const EXPLORER_SAFE = /^(잘라내기|모두 선택|선택 안 ?함|선택 영역 반전|그룹화( 방법| 기준)?|텍스트 문서|압축\(zip\) (폴더|파일)|cut|select (all|none)|invert selection|text document|compressed \(zipped\) folder|보기|정렬( 기준)?|분류( 방법)?|새로 고침|속성|복사|경로로 복사|이름 바꾸기|새로 만들기|새 폴더|폴더|새 탭|추가 옵션 표시|더 많은 옵션 표시|(아주 큰|큰|보통|작은) 아이콘|목록|자세히|간단히|타일|내용|이름|수정한 날짜|유형|크기|오름차순|내림차순|view|sort( by)?|group by|refresh|properties|copy|copy as path|rename|new|new folder|folder|show more options|details|list|tiles|name|date modified|type|size)(\s*\([a-z]\))?(\s+((ctrl|shift|alt)\s*\+\s*)*(f?\d{1,2}|[a-z]|enter|delete|del))?$/i;
/** 저장·열기 창의 이름 칸에 적힌, 누르면 실행되는 파일 이름 */
const runnableName = (names = []) => names.find((name) => RUNS_NAME.test(name || ""));
const checkExplorerEnter = (typed) => {
  if (typed?.text && FOLDER_BAR.test(typed.label || "")) return checkFolderBar(typed);
  if (typed?.fresh && !typed.label) return deny("글이 어느 칸에 들어갔는지 알 수 없어요. 칸을 element로 정해서 다시 넣으세요.");
  if (typed?.fresh && /(검색|search)/i.test(typed.label || "")) return allow();
  return confirmRun(typed?.fresh ? "change" : "open", typed?.fresh ? "이름을 정하거나 고른 것을 열어요." : "고른 파일이나 폴더를 열어요. 프로그램이면 실행돼요.");
};

/** 파일 고르기 창에서 고른 파일을 여는 것. 편집기에서는 여는 것뿐이지만, 대화방·메일·웹 페이지에서는 파일을 보내는 것이다 */
const checkPicked = (win, files) => {
  if (secretFile(files)) return deny(NO_SECRET);
  if (files.some(farShare)) return deny(NO_REMOTE);
  if (EDITORS.has(exeBase(win.app)) || exeBase(win.app) === "explorer") return null;
  return confirm("file", "고른 파일을 이 프로그램에 넣어요. 바로 보내질 수 있어요.");
};

const OVERWRITE = "같은 이름의 파일이 이미 있어요. 그 파일을 덮어써요.";
/** Enter를 눌러도 되는지. 채팅·입력 양식에서 Enter는 보내기다. 편집기에서는 줄바꿈이고, 검색 칸에서는 찾기다 */
const checkEnter = ({ win, typed, tabbed, names, files, replacing, seen, spent = 0 }) => {
  if (replacing) return confirm("delete", OVERWRITE);
  const exe = exeBase(win.app);
  if (files?.length) {
    const verdict = checkPicked(win, files);
    if (verdict) return verdict;
  }
  // Tab으로 옮겨 간 자리는 '저장 안 함' 같은 단추일 수 있다 (엑셀의 Tab은 옆 칸으로 가는 것이라 괜찮다)
  if (tabbed && !/^(excel|hcell|scalc)$/.test(exe)) return confirm("send", "Tab으로 옮겨 간 단추를 눌러요. 무엇인지 확인해 주세요.");
  // 메모장의 '열기' 창 같은 곳에도 명령을 실행하는 폴더 주소창이 있다
  if (!BROWSERS.has(exe) && typed?.fresh && FOLDER_BAR.test(typed.label || "")) return checkFolderBar(typed);
  if (!BROWSERS.has(exe) && exe !== "explorer" && runnableName(names)) return confirmRun("change", `실행되는 파일로 저장하거나 열 수 있어요: ${runnableName(names)}`);
  if (EDITORS.has(exe) || isCalculator(win)) return allow();
  if (exe === "explorer") return checkExplorerEnter(typed);
  if (typed?.fresh && typed.label && (BROWSERS.has(exe) ? isFind(typed.label) : SEARCH.test(typed.label))) {
    if (looksLikeUrl(typed.text || "")) return checkUrl(typed.text.trim(), spent, seen);
    const { length } = typed.text || "";
    // '검색'이라는 이름은 웹 페이지가 마음대로 붙일 수 있다. 브라우저 주소창이 아니면 짧은 것만 그냥 넘긴다
    return length > (OMNIBOX.test(typed.label) ? 160 : 60) || length + spent > FREE_OUT ? confirm("url", "검색어가 아주 길어요. 화면의 정보가 함께 나갈 수 있어요.") : allow();
  }
  return confirm("send", "Enter를 누르면 내용이 보내지거나 제출될 수 있어요.");
};

const KEY_ALIAS = { enter: "return", esc: "escape", del: "delete", control: "ctrl", option: "alt", windows: "win", cmd: "win", meta: "win", super: "win", pgup: "pageup", pgdn: "pagedown", spacebar: "space", backspace: "backspace" };
/** Enter와 같은 일을 하는 이름들 (숫자패드 Enter, 줄 바꿈) */
const ENTER_NAMES = /^(numpad[ _-]?enter|kp[ _-]?enter|keypad[ _-]?enter|linefeed|line[ _-]?feed|carriage[ _-]?return|newline|lf|cr)$/;
const normalizeKeys = (keys) => (Array.isArray(keys) ? keys : String(keys || "").split("+")).map((key) => String(key).trim().toLowerCase()).filter(Boolean).map((key) => (ENTER_NAMES.test(key) ? "return" : KEY_ALIAS[key] || key));
const MODIFIERS = new Set(["ctrl", "shift", "alt", "win"]);

const checkKeys = ({ win, keys, typed, tabbed, hasPassword, names, files, replacing, seen, spent, inField, pressed }) => {
  const list = normalizeKeys(keys);
  const main = list.filter((key) => !MODIFIERS.has(key));
  const mods = list.filter((key) => MODIFIERS.has(key));
  if (main.length !== 1) return deny("키는 한 번에 하나(와 Ctrl·Shift·Alt)만 누를 수 있어요.");
  // Ctrl+M은 Enter(줄 끝 글자)와 같다. 웹이 아닌 곳의 Ctrl+J(줄 바꿈)도 그렇다
  const key = mods.includes("ctrl") && !mods.includes("alt") && (main[0] === "m" || (main[0] === "j" && !BROWSERS.has(exeBase(win.app)))) ? "return" : main[0];
  if (mods.includes("win")) return deny("Windows 키 조합은 쓰지 않아요. 프로그램은 open_app으로 여세요.");
  if (mods.includes("ctrl") && mods.includes("alt")) return deny("Ctrl+Alt 조합은 쓰지 않아요.");
  const exe = exeBase(win.app);
  if (IDE.test(exe) && (key === "return" || key === "space" || [...key].length === 1) && !mods.includes("ctrl")) return deny("코드 편집기에는 명령을 실행하는 터미널이 있어서 키를 누르지 않아요.");
  if (isSettings(win) && ["return", "space", "up", "down", "left", "right"].includes(key) && !(typed?.fresh && SEARCH.test(typed.label || ""))) return confirm("change", "Windows 설정이 바뀔 수 있는 키예요.");
  if (key === "return" || key === "space") return checkEnter({ win, typed, tabbed, names, files, replacing, seen, spent });
  // 메뉴가 열려 있으면 글자 키가 메뉴를 고른다 (탐색기에서 d는 삭제)
  if (tabbed && !mods.includes("ctrl") && [...key].length === 1) return confirm("unknown", "열려 있는 메뉴에서 글자 키로 무언가를 골라요. 무엇인지 확인해 주세요.");
  if (hasPassword && !mods.includes("ctrl") && [...key].length === 1) return deny("비밀번호 칸이 있는 화면에서는 글자를 하나씩 누르지 않아요. 글은 type_text로 칸을 정해서 넣으세요.");
  if (key === "delete" && (exe === "explorer" || mods.includes("shift"))) return confirm("delete", "파일을 지우는 키예요.");
  // 글을 쓰던 칸에서는 글자를 지우는 키지만, 목록에서는 고른 메일·파일을 지운다
  // 웹에는 구글 시트처럼 칸을 지우는 곳이 많아, 목록의 줄을 골랐거나 무엇을 골랐는지 모를 때만 묻는다
  if (key === "delete" && (files || !EDITORS.has(exe)) && !typed?.fresh && !inField && !(BROWSERS.has(exe) && pressed && !/^(listitem|dataitem|treeitem|checkbox|row)$/i.test(pressed))) return confirm("delete", "고른 것(메일·파일 등)을 지우는 키일 수 있어요.");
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
  if (type === "open_url") return checkUrl(String(action.url || "").trim(), context.spent, context.seen);
  if (type === "open_app") {
    const name = String(action.name || "").trim();
    if (!name || /[\\/:*?"<>|]/.test(name) || /\.(exe|bat|cmd|ps1|vbs|js|msi|lnk|com|scr)$/i.test(name)) return deny("프로그램은 이름으로만 열 수 있어요 (파일 경로는 안 돼요).");
    return BLOCKED_APP_NAME.test(name) ? deny("안전을 위해 AI가 열지 않는 프로그램이에요.") : allow();
  }
  const windowVerdict = checkWindow(win, context.ownPids);
  if (windowVerdict.verdict !== "allow" || type === "look" || type === "scroll") return windowVerdict;

  // 줄 지우기(Ctrl+U)·되돌려 지우기(백스페이스)·ESC 같은 제어 문자는 화면에 보이는 글과 실제로 남는 글을 다르게 만든다. 쓸 일이 없다
  if (type === "type_text" && CONTROL.test(String(action.text ?? ""))) return deny("글에 화면에 보이지 않는 제어 문자가 들어 있어 넣지 않아요. 보이는 글자만 넣으세요.");

  if (isPicker(win) && (type === "click" || type === "press_keys")) return checkPicker(action, context.opening);

  if (TERMINALS.has(exeBase(win.app))) {
    if (type === "type_text") {
      const text = String(action.text ?? "");
      // 묻는 창은 아주 긴 글의 가운데를 줄여 보인다. 가운데에 명령을 숨기지 못하게, 한 줄에 쌓이는 명령의 길이를 제한한다
      if ((context.typed?.fresh ? context.typed.text.length : 0) + text.length > COMMAND_LIMIT) return deny("명령이 너무 길어요. 짧게 나눠서 한 줄씩 넣으세요.");
      if (context.hasPassword) return deny("명령 창이 비밀번호를 묻고 있어요. 비밀번호는 사용자가 직접 넣어야 해요.");
      return NEWLINE.test(text) ? confirm("run", "명령 창에 넣으면 바로 실행돼요.") : allow();
    }
    if (type === "press_keys") {
      const list = normalizeKeys(action.keys);
      const main = list.filter((key) => !MODIFIERS.has(key));
      if (main.length !== 1) return deny("키는 한 번에 하나(와 Ctrl·Shift·Alt)만 누를 수 있어요.");
      if (list.includes("win")) return deny("Windows 키 조합은 쓰지 않아요. 프로그램은 open_app으로 여세요.");
      if (list.length === 1 && TERMINAL_MOVE.test(main[0])) return allow();
      if ((list.includes("ctrl") && main[0] === "v") || (list.includes("shift") && main[0] === "insert")) return confirmRun("paste", "명령 창에 붙여 넣은 글은 그대로 실행될 수 있어요.");
      return confirm("run", /^(enter|return)$/.test(main[0]) ? "명령 창에서 Enter를 눌러요. 넣어 둔 명령이 그대로 실행돼요." : "명령 창에서 키를 눌러요. 명령이 실행되거나 멈출 수 있어요.");
    }
    if (action.right) return confirmRun("paste", "명령 창에서 오른쪽 단추를 누르면 클립보드의 글이 붙여 넣어져 실행될 수 있어요.");
  }
  if (type === "type_text") {
    const text = String(action.text ?? "");
    if (isSecretField(element) || (!element && context.hasPassword)) return deny("비밀번호·인증번호·카드 번호 칸에는 AI가 글을 넣지 않아요. 사용자가 직접 넣어야 해요.");
    if (element && /(터미널|terminal)/i.test(element.label || "")) return deny("터미널에는 글을 넣지 않아요.");
    if (context.files && secretFile([text])) return deny(NO_SECRET);
    const exe = exeBase(win.app);
    const editor = EDITORS.has(exe);
    if (IDE.test(exe) && (!element || NEWLINE.test(text))) return deny("코드 편집기에는 명령을 실행하는 터미널이 있어요. 글을 넣을 칸을 element로 정하고 한 줄씩만 넣으세요.");
    if (!editor && /\t/.test(text)) return deny("탭 글자는 다른 칸으로 넘어가서 넣지 않아요. 칸마다 따로 넣으세요.");
    // 메일 본문에서 Enter는 줄바꿈일 뿐이다. 메일 사이트 안의 채팅 칸에서는 보내기라서, 본문이라고 적힌 칸만 본다
    const body = context.mailing && /(본문|메일 ?내용|message body|^body\b|compose body)/i.test(element?.label || "") && !SEARCH.test(element.label);
    if (!editor && !body && NEWLINE.test(text)) {
      if (context.sendByUser) return deny("이 프로그램에서는 줄바꿈이 보내기가 될 수 있어요. 한 줄로 넣으세요.");
      return confirm("send", "줄바꿈이 Enter로 들어가 바로 보내질 수 있어요.");
    }
    if (isSettings(win) && !SEARCH.test(element?.label || "")) return confirm("change", `Windows 설정을 바꿔요: ${element?.label || "이름을 모르는 칸"} → ${text.slice(0, 40)}`);
    // 웹 페이지는 넣은 글을 보내기 단추 없이도 가져갈 수 있다. 긴 글은 어느 사이트에 넣는지 보여 주고 한 번 묻는다
    if (BROWSERS.has(exe) && !context.mayType && !OMNIBOX.test(element?.label || "") && (text.length > 60 || text.length + (context.spent || 0) > FREE_OUT)) return confirm("type", "웹 페이지에 글을 넣어요. 넣은 글은 그 사이트가 볼 수 있어요.");
    return allow();
  }
  if (type === "press_keys") {
    const verdict = checkKeys({ win, keys: action.keys, typed: context.typed, tabbed: context.tabbed, hasPassword: context.hasPassword, names: context.names, files: context.files, replacing: context.replacing, seen: context.seen, spent: context.spent, inField: context.inField, pressed: context.pressed });
    if (verdict.verdict === "confirm" && verdict.kind === "send" && context.sendByUser) return deny("이 프로그램은 보내기를 사용자가 직접 눌러야 해요. 글만 넣어 두고, 사용자에게 Enter를 눌러 달라고 알려 주세요.");
    return verdict;
  }
  if (type === "click" || type === "drag") {
    if (REVEAL.test(plain(element?.label)) || REVEAL.test(plain(action.label))) return deny("비밀번호를 화면에 보이게 하지 않아요.");
    const role = String(element?.role || "").toLowerCase();
    const seen = plain(element?.label);
    // 목록 줄·긴 링크는 글 제목일 뿐이라(예: "결제 안내" 메일) 이름만으로 막지 않는다
    const explorer = exeBase(win.app) === "explorer";
    const judged = !element || (PRESSABLE.has(role) ? role !== "hyperlink" || seen.length <= 24 : seen.length <= 24 && !/^(edit|document)$/.test(role) && !(explorer && /^(listitem|treeitem|dataitem)$/.test(role)));
    const press = `${seen} ${action.label || ""}`;
    if (!BROWSERS.has(exeBase(win.app)) && context.typed?.text && FOLDER_BAR.test(context.typed.label || "") && /(이동|go to|^go\b)/i.test(press)) return checkFolderBar(context.typed);
    if (!BROWSERS.has(exeBase(win.app)) && /(저장|save|열기|open|확인|ok\b|예|yes)/i.test(press) && runnableName(context.names)) return confirmRun("change", `실행되는 파일로 저장하거나 열 수 있어요: ${runnableName(context.names)}`);
    if (context.replacing && (!seen || /^(예|네|확인|바꾸기|덮어|yes|ok|replace|overwrite)/i.test(seen.trim()))) return confirm("delete", OVERWRITE);
    // files는 파일 고르기 창의 이름 칸에 적힌 글이다 (그 창이 아니면 없다)
    if (type === "click" && context.files && !/(저장|save)/i.test(press) && (/(열기|open|선택|choose|업로드|upload|확인|ok\b)/i.test(press) || action.double)) {
      const verdict = checkPicked(win, [...context.files, ...(action.double ? [seen] : [])]);
      if (verdict) return verdict;
    }
    if (PASTE.test(seen.trim()) || PASTE.test(String(action.label || "").trim())) return confirm("paste", "클립보드에 든 것을 붙여 넣어요.");
    const risk = (judged && riskOfLabel(seen)) || riskOfLabel(String(action.label || "").slice(0, 40));
    if (risk) {
      if (risk.kind === "send" && context.sendByUser) return deny("이 프로그램은 보내기를 사용자가 직접 눌러야 해요. 글만 넣어 두고 사용자에게 알려 주세요.");
      // blank는 화면의 입력 칸이 모두 빈 것을 읽어서 확인했을 때만 true다
      if (risk.kind === "send" && context.blank === true && !context.typed?.text && REPLY.test(seen.trim())) return allow();
      return confirm(risk.kind, `${risk.why}예요${seen || action.label ? `: ${seen || action.label}` : ""}.`);
    }
    if (isSettings(win) && (type === "drag" || changesWindows(element))) return confirm("change", `Windows 설정을 바꿔요${seen || action.label ? `: ${seen || action.label}` : ""}${element?.actions?.includes("toggle") && typeof element.selected === "boolean" ? ` (지금 ${element.selected ? "켜짐" : "꺼짐"})` : ""}.`);
    // 파일을 열면 실행될 수 있다. 확장자가 안 보이는 탐색기에서는 문서인 것이 분명할 때만 그냥 연다
    const name = `${seen} ${element?.value || ""} ${action.label || ""}`;
    if (explorer) {
      if (type === "drag") return confirm("change", "파일을 옮길 수 있어요.");
      // 이름 칸에 적은 글은 다른 곳을 누르기만 해도 새 이름이 된다
      if (context.typed?.fresh && context.typed.text && !FOLDER_BAR.test(context.typed.label || "") && !/(검색|search)/i.test(context.typed.label || "")) return confirm("change", `적은 이름으로 바뀌어요: ${context.typed.text.slice(0, 80)}`);
      // 오른쪽 단추 메뉴에는 설치한 프로그램들이 넣은 것(PowerShell로 실행, 압축 풀기 등)도 있다. 보기만 하는 것 말고는 묻는다
      if (role === "menuitem" && !EXPLORER_SAFE.test(seen.trim())) return confirm("open", `파일에 무언가를 해요: ${seen || action.label || "이름을 모르는 메뉴"}.`);
      const opening = action.double || OPEN.test(seen.trim()) || OPEN.test(String(action.label || "").trim());
      if (opening && !action.folder && !(action.double && DOCUMENT.test(seen.trim()))) return confirm("open", `파일이나 폴더를 열어요. 프로그램이면 실행돼요${seen ? `: ${seen}` : ""}.`);
    } else if (RUNS.test(name)) return confirm("open", `프로그램 파일로 보여요: ${seen || action.label}.`);
    if (context.leaving && /(열기|open|예|yes|확인|ok\b)/i.test(press)) return confirm("open", `웹 페이지가 이 컴퓨터의 다른 프로그램을 열려고 해요: ${seen || action.label}.`);
    const wrote = context.typed?.text && !isFind(context.typed.label);
    if (BROWSERS.has(exeBase(win.app)) && wrote && (SUBMIT.test(seen.trim()) || SUBMIT.test(String(action.label || "").trim()))) return confirm("send", `글을 넣은 페이지의 단추라 그 글이 보내질 수 있어요: ${seen || action.label}.`);
    // 이름을 읽을 수 없는 곳은 무엇인지 모른다. 글을 넣어 둔 창이면 보내기 단추일 수 있다
    if (!seen && context.typed?.text) {
      return context.sendByUser ? deny("이름을 알 수 없는 곳이라 누르지 않아요. 이 프로그램의 보내기는 사용자가 직접 눌러야 해요.")
        : confirm("unknown", "이름을 읽을 수 없는 곳이에요. 글을 넣어 둔 창이라 보내기 단추일 수 있어요.");
    }
    return allow();
  }
  return deny(`모르는 행동이에요: ${type}`);
};

/**
 * 보낼 파일의 자리가 괜찮은지. 괜찮아도 사용자에게 늘 묻는다 (desk의 attach_file).
 * 다른 컴퓨터의 자리(\\\\서버)는 있는지 보기만 해도 로그인 정보가 나갈 수 있어 열어 보기 전에 막는다
 */
const checkSendPath = (file) => {
  const value = String(file || "").trim();
  if (!/^[a-z]:[\\/]/i.test(value)) return deny("이 컴퓨터에 있는 파일의 전체 경로(C:\\부터)를 주세요.");
  if (value.slice(2).includes(":")) return deny("파일 이름이 올바르지 않아요.");
  if (RUNS.test(path.basename(value))) return deny("실행되는 파일은 보내지 않아요. 사용자가 직접 보내야 해요.");
  if (SECRET_FILE.test(value) || isSecretList(value) || SYSTEM_DIR.test(value)) return deny("비밀번호나 열쇠가 들었을 수 있는 파일이라 보내지 않아요. 사용자가 직접 보내야 해요.");
  return allow();
};

/**
 * 파일이나 폴더를 기본 프로그램으로 열어도 되는지. 폴더와 문서는 묻지 않고, 실행될 수 있는 것은 묻는다
 * @param {string} file 전체 경로
 * @param {boolean} folder 폴더인 것을 확인했는지
 */
const checkOpenPath = (file, folder = false) => {
  const value = String(file || "").trim();
  if (farShare(value)) return deny(NO_REMOTE);
  if (!/^([a-z]:[\\/]|\\\\[^\\/]+[\\/])/i.test(value)) return deny("이 컴퓨터에 있는 파일이나 폴더의 전체 경로(C:\\부터)를 주세요.");
  if (CONTROL.test(value) || NEWLINE.test(value) || value.slice(2).includes(":")) return deny("파일 이름이 올바르지 않아요.");
  if (folder) return allow();
  // 다른 프로그램이 임시 폴더에 만든 문서는 열어도 된다 (AppData의 다른 곳에는 설정과 열쇠가 있다)
  if (secretFile([value.replace(/[\\/]appdata[\\/]local[\\/]temp[\\/]/i, "\\temp\\")])) return deny(NO_SECRET);
  if (isOpenable(value) && !RUNS_NAME.test(value)) return allow();
  return confirm("open", `열면 프로그램이 실행될 수 있는 파일이에요: ${path.basename(value)}`);
};

/** Windows의 '이 파일을 열 앱 선택' 창. opening은 그 창에 적힌 확장자(.pdf) */
const isPicker = (win) => exeBase(win?.app) === "openwith";
const checkPicker = (action, opening) => {
  if (action.type === "press_keys") return /^(escape|esc|up|down|tab)$/.test(normalizeKeys(action.keys).join("+")) ? allow() : deny("앱을 고르는 창이에요. 키를 누르지 말고 목록에서 기본 앱을 누른 뒤 '한 번만'을 click으로 누르세요.");
  if (/(항상|always)/i.test(`${plain(action.element?.label)} ${action.label || ""}`)) return confirmRun("change", "이 종류의 파일을 여는 기본 앱이 바뀌어요. '한 번만'을 누르면 묻지 않고 열려요.");
  return isOpenable(`파일${opening || ""}`) ? allow() : confirm("open", "고른 앱으로 파일을 열어요. 어떤 파일인지 확인해 주세요.");
};

/**
 * 위니브 앱으로 만들거나 고치려는 파일의 자리가 괜찮은지. 문서·표·그림이 아닌 것(실행되는 파일, 시작 프로그램 폴더, 열쇠·시스템 폴더)에는 쓰지 않는다.
 * 괜찮으면 null, 아니면 까닭
 */
const checkWritePath = (value) => {
  const text = String(value || "").trim().replace(/^["']|["']$/g, "");
  if (!/^[a-z]:[\\/]/i.test(text)) return null;
  if (RUNS_NAME.test(text)) return "실행되는 파일은 앱으로 만들거나 고치지 않아요.";
  // 앱이 임시로 만드는 파일(AppData\\Local\\Temp)은 괜찮다. 같은 AppData의 다른 곳은 프로그램 설정·열쇠가 있어 막는다
  const outside = text.replace(/[\\/]appdata[\\/]local[\\/]temp[\\/]/i, "\\temp\\");
  if (/[\\/]start menu[\\/]programs[\\/]startup[\\/]/i.test(text) || SECRET_FILE.test(outside) || SYSTEM_DIR.test(text) || /[\\/]\.ssh[\\/]/i.test(text)) return "시작 프로그램·열쇠·시스템 폴더에는 앱으로 쓰지 않아요.";
  return null;
};

/** 묻지 않고 한 행동이 밖으로 내보낸 글자 수 */
const outgoing = (action, typed) => {
  try {
    if (action.type === "open_url") return loadOf(new URL(action.url));
  } catch { return 0; }
  if (!action.win || !BROWSERS.has(exeBase(action.win.app))) return 0;
  if (action.type === "type_text" && !OMNIBOX.test(action.element?.label || "")) return action.text.length;
  if (action.type === "press_keys" && action.keys.includes("return") && typed?.fresh && OMNIBOX.test(typed.label || "")) return typed.text.length;
  return 0;
};

/** 이름으로 보아 비밀 값이 든 칸 (비밀번호 표시가 없는 인증번호 칸 등) */
const isSecretName = (label) => SECRET.test(plain(label));

const isFolderBar = (label) => FOLDER_BAR.test(label || "");
const isOmnibox = (label) => OMNIBOX.test(label || "");

const isRunnableName = (name) => RUNS_NAME.test(String(name || ""));

module.exports = { TERMINALS, isOpenable, isRunnableName, isPicker, isNear, carries, restOf, checkOpenPath, SECRET_FILE, SYSTEM_DIR, plain, checkWritePath, judge, outgoing, checkSendPath, secretFile, isFolderBar, isOmnibox, isSettings, isSecretName, checkWindow, checkUrl, riskOfLabel, isSecretField, normalizeKeys, exeBase, BLOCKED_EXE, BROWSERS, EDITORS };
