// 밖으로 나가는 문은 여기 하나다. 사용자가 고른 AI의 주소로만 나간다.
// 사용자가 켜거나 허락했을 때만 쓰는 길이 둘 더 있다:
//   phone     설정에서 '휴대폰에서 쓰기'를 켰을 때, 내 휴대폰과 주고받는 잠긴 봉투를 중계 서버에 맡긴다 (phone.js)
//   download  위니브 앱 설치를 허락했을 때, 공식 설치 파일을 GitHub에서 받기만 한다
// 로컬 AI를 골랐을 때는 이 컴퓨터 안의 주소로만 이야기한다 (밖으로 나가지 않는다).
// 앱의 다른 파일에서는 fetch·http·https·net.request를 쓰지 않는다 (tests/privacy.test.mjs가 확인한다).
// 사용 정보 수집, 오류 자동 보고, 업데이트 확인, 글꼴·스크립트 내려받기가 없다.
const HOSTS = {
  chatgpt: new Set(["auth.openai.com", "api.openai.com"]),
  claude: new Set(["api.anthropic.com"]),
  phone: new Set(["mallo.wenivops.co.kr"]),
};

/** 켜 둔 동안 나간 요청 기록 (주소와 크기만, 설정 화면에서 사용자가 본다) */
const history = [];

const createFetch = (service, impl = globalThis.fetch) => async (input, init = {}) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.protocol !== "https:" || !HOSTS[service]?.has(url.host)) throw new Error(`허락하지 않은 주소라 보내지 않았어요: ${url.host}`);
  const entry = { at: Date.now(), host: url.host, path: url.pathname, bytes: typeof init.body === "string" ? Buffer.byteLength(init.body) : init.body ? -1 : 0, status: 0, times: 1 };
  // 휴대폰과는 자주 주고받으므로 같은 곳은 한 줄에 더한다
  const same = service === "phone" ? history.findIndex((item) => item.host === entry.host && item.path === entry.path) : -1;
  if (same >= 0) {
    const [before] = history.splice(same, 1);
    entry.bytes += before.bytes;
    entry.times += before.times;
  }
  history.push(entry);
  if (history.length > 300) history.shift();
  // 다른 주소로 넘겨주면 따라가지 않는다
  const response = await impl(input, { ...init, redirect: "error" });
  entry.status = response.status;
  return response;
};

/** 이 컴퓨터 안의 AI 프로그램과 이야기한다. 다른 컴퓨터의 주소는 받지 않는다 */
const createLocalFetch = (impl = globalThis.fetch) => async (input, init = {}) => {
  const url = new URL(input);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error(`이 컴퓨터 안의 주소가 아니라 보내지 않았어요: ${url.host}`);
  return impl(input, { ...init, redirect: "error" });
};

/** 설치 파일이 있는 곳. GitHub는 파일을 자기 저장 서버의 주소로 넘겨준다 */
const RELEASES = "https://github.com/weniv/wenote-releases/releases/download/";
const FILE_HOSTS = new Set(["release-assets.githubusercontent.com", "objects.githubusercontent.com"]);

/** 공식 설치 파일을 받는다. 주소 말고는 아무것도 보내지 않는다 */
const download = async (address, { signal } = {}, impl = globalThis.fetch) => {
  let url = new URL(address);
  if (!url.href.startsWith(RELEASES)) throw new Error("위니브의 설치 파일 주소가 아니에요.");
  for (let hop = 0; hop < 3; hop += 1) {
    const entry = { at: Date.now(), host: url.host, path: url.pathname, bytes: 0, status: 0 };
    history.push(entry);
    const response = await impl(url.href, { method: "GET", redirect: "manual", credentials: "omit", signal });
    entry.status = response.status;
    if (response.status === 200) return response.body;
    const next = response.headers.get("location");
    if (response.status < 300 || response.status > 399 || !next) throw new Error(`설치 파일을 받지 못했어요 (${response.status}).`);
    url = new URL(next, url);
    if (url.protocol !== "https:" || !FILE_HOSTS.has(url.host)) throw new Error(`허락하지 않은 주소라 받지 않았어요: ${url.host}`);
  }
  throw new Error("설치 파일을 받지 못했어요.");
};

/** 휴대폰 중계 서버. 개발할 때만 이 컴퓨터 안의 서버로 바꿀 수 있다 */
const phoneRelay = ({ packaged, local }) => {
  if (!packaged && /^http:\/\/127\.0\.0\.1:\d+$/.test(local || "")) return { origin: local, fetch: globalThis.fetch };
  return { origin: `https://${[...HOSTS.phone][0]}`, fetch: createFetch("phone") };
};

module.exports = { createFetch, createLocalFetch, download, phoneRelay, HOSTS, history };
