// 밖으로 나가는 문은 여기 하나다. 사용자가 고른 AI의 주소로만 나간다.
// 앱의 다른 파일에서는 fetch·http·https·net.request를 쓰지 않는다 (tests/privacy.test.mjs가 확인한다).
// 사용 정보 수집, 오류 자동 보고, 업데이트 확인, 글꼴·스크립트 내려받기가 없다.
const HOSTS = {
  chatgpt: new Set(["auth.openai.com", "api.openai.com"]),
  claude: new Set(["api.anthropic.com"]),
};

/** 켜 둔 동안 나간 요청 기록 (주소와 크기만, 설정 화면에서 사용자가 본다) */
const history = [];

const createFetch = (service, impl = globalThis.fetch) => async (input, init = {}) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.protocol !== "https:" || !HOSTS[service]?.has(url.host)) throw new Error(`허락하지 않은 주소라 보내지 않았어요: ${url.host}`);
  const entry = { at: Date.now(), host: url.host, path: url.pathname, bytes: typeof init.body === "string" ? Buffer.byteLength(init.body) : init.body ? -1 : 0, status: 0 };
  history.push(entry);
  if (history.length > 300) history.shift();
  // 다른 주소로 넘겨주면 따라가지 않는다
  const response = await impl(input, { ...init, redirect: "error" });
  entry.status = response.status;
  return response;
};

module.exports = { createFetch, HOSTS, history };
