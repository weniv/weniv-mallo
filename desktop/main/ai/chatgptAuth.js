// ChatGPT 로그인 (Sign in with ChatGPT, 오픈소스·내 컴퓨터용 흐름).
// 시스템 브라우저에서 로그인하고, 이 컴퓨터 안의 주소(127.0.0.1)로 답을 받는다. 비밀번호는 앱이 보지 않는다.
// 받은 열쇠는 secrets(Windows 계정으로 잠근 파일)에만 둔다. 기록·화면·주소에 남기지 않는다.
// 공식 설명: https://developers.openai.com/siwc/token-sharing-open-source/sign-in
const crypto = require("node:crypto");
const http = require("node:http");

const ISSUER = "https://auth.openai.com";
const AUTHORIZE = `${ISSUER}/api/accounts/authorize`;
const TOKEN = `${ISSUER}/api/accounts/oauth/token`;
const RESOURCE = "https://api.openai.com/v1";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
const NEW_CLIENT = "dynamic_agent_client";
const APP_NAME = "weniv mallo";
const SIGN_IN_TIMEOUT = 5 * 60_000;

class AuthError extends Error {
  constructor(message, code = "AUTH") {
    super(message);
    this.code = code;
  }
}

/** 인터넷이 끊기면 fetch는 영어 TypeError("fetch failed")를 던진다. 쉬운 말로 바꾼다 */
const online = async (call) => {
  try {
    return await call();
  } catch (error) {
    if (error?.name === "TypeError" || error?.cause) throw new AuthError("ChatGPT에 연결하지 못했어요. 인터넷을 확인하고 다시 해 주세요.", "NETWORK");
    throw error;
  }
};

const random = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
const decode = (part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

/** ID 토큰의 서명·발급자·받는 앱·기한·nonce를 확인한다 */
const verifyIdToken = (token, { keys, clientId, nonce, now = Date.now() }) => {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new AuthError("로그인 답이 올바르지 않아요.");
  const header = decode(parts[0]);
  const claims = decode(parts[1]);
  if (header.alg !== "RS256" && header.alg !== "ES256") throw new AuthError("로그인 답의 서명 방식을 알 수 없어요.");
  const jwk = keys.find((key) => key.kid === header.kid);
  if (!jwk) throw new AuthError("로그인 답의 서명 열쇠를 찾지 못했어요.");
  const key = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const valid = crypto.verify("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), header.alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key, Buffer.from(parts[2], "base64url"));
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const seconds = now / 1000;
  if (!valid) throw new AuthError("로그인 답의 서명이 맞지 않아요.");
  if (claims.iss !== ISSUER) throw new AuthError("로그인 답을 보낸 곳이 맞지 않아요.");
  if (!audience.includes(clientId)) throw new AuthError("다른 앱에 준 로그인 답이에요.");
  if (!(claims.exp > seconds - 60) || (claims.nbf && claims.nbf > seconds + 60)) throw new AuthError("로그인 답의 기한이 지났어요. 컴퓨터 시계를 확인해 주세요.");
  if (nonce !== undefined && claims.nonce !== nonce) throw new AuthError("로그인 요청과 답이 짝이 맞지 않아요.");
  if (!claims.sub) throw new AuthError("로그인 답에 계정이 없어요.");
  return claims;
};

const page = (title, body) => `<!doctype html><html lang="ko"><meta charset="utf-8"><title>weniv mallo</title><style>body{font-family:Pretendard,"Malgun Gothic",sans-serif;display:grid;place-items:center;height:90vh;margin:0;color:#121314}div{text-align:center}p{color:#6c7074}</style><div><h2>${title}</h2><p>${body}</p></div></html>`;

/**
 * @param {{ fetch: Function, secrets: { get, set }, openBrowser: (url: string) => void, now?: () => number }} options
 */
const createChatGPTAuth = ({ fetch, secrets, openBrowser, now = Date.now }) => {
  let refreshing = null;
  let active = null;

  const saved = () => secrets.get("chatgpt") || null;
  const hostId = () => {
    let id = secrets.get("hostId");
    if (!id) {
      id = `urn:uuid:${crypto.randomUUID()}`;
      secrets.set("hostId", id);
    }
    return id;
  };

  const json = async (url) => {
    const response = await online(() => fetch(url, { headers: { Accept: "application/json" } }));
    if (!response.ok) throw new AuthError(`OpenAI가 답하지 않아요 (${response.status}).`, "NETWORK");
    return response.json();
  };
  const discovery = () => json(`${ISSUER}/.well-known/openid-configuration`);
  const signingKeys = async () => {
    const { jwks_uri: uri } = await discovery();
    return (await json(uri)).keys || [];
  };

  const postForm = async (url, values) => {
    const response = await online(() => fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: new URLSearchParams(values).toString() }));
    const text = await response.text();
    let body = {};
    try {
      body = JSON.parse(text);
    } catch {
      // 글이 JSON이 아니면 상태 번호만 쓴다
    }
    if (!response.ok) {
      const code = typeof body.error === "string" ? body.error : body.error?.code || "";
      throw Object.assign(new AuthError(`ChatGPT 로그인을 끝내지 못했어요 (${response.status}${code ? ` ${code}` : ""}).`, code || "TOKEN"), { status: response.status });
    }
    return body;
  };

  const record = (body, claims, clientId, old) => ({
    clientId,
    subject: claims?.sub ?? old?.subject,
    email: claims?.email ?? old?.email ?? "",
    idToken: body.id_token || old?.idToken,
    accessToken: body.access_token,
    refreshToken: body.refresh_token || old?.refreshToken,
    scopes: body.scope ? String(body.scope).split(/\s+/) : old?.scopes || [],
    expiresAt: now() + (Number(body.expires_in) || 3600) * 1000,
  });

  /** 브라우저로 로그인한다. 끝나면 { email, planEnabled } */
  const signIn = () => {
    if (active) {
      openBrowser(active.url);
      return active.promise;
    }
    const state = random();
    const nonce = random();
    const verifier = random(48);
    const account = saved();
    // 앞서 이 앱에 준 번호가 있으면 그것을 다시 쓴다
    const known = account?.clientId || secrets.get("chatgptClient") || null;
    const clientId = known || NEW_CLIENT;
    const own = { url: "", promise: null, cancel: () => {} };

    own.promise = new Promise((resolve, reject) => {
      let settled = false;
      let shown = null;
      const server = http.createServer(async (request, response) => {
        const url = new URL(request.url, "http://127.0.0.1");
        const reply = (status, title, body) => {
          response.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", Connection: "close", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" });
          response.end(page(title, body));
        };
        if (request.method === "GET" && url.pathname === "/done" && shown) return reply(...shown);
        if (request.method !== "GET" || url.pathname !== "/auth/callback") return reply(404, "없는 주소예요", "");
        const given = Buffer.from(url.searchParams.get("state") || "");
        const wanted = Buffer.from(state);
        if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) return reply(400, "로그인 요청과 답이 달라요", "weniv mallo에서 다시 눌러 주세요.");
        // 주소창과 방문 기록에 로그인 코드가 남지 않게 깨끗한 주소로 넘긴다
        const finishPage = (...content) => {
          shown = content;
          response.writeHead(303, { Location: "/done", "Cache-Control": "no-store", Connection: "close" });
          response.end();
        };
        if (settled) return finishPage(200, "이미 처리했어요", "이 창은 닫아도 돼요.");
        settled = true;
        try {
          const refused = url.searchParams.get("error");
          if (refused) throw new AuthError(refused === "access_denied" ? "로그인을 취소했어요." : `로그인하지 못했어요 (${refused}).`, refused);
          const code = url.searchParams.get("code");
          const issued = url.searchParams.get("client_id") || known;
          if (!code || !issued || issued === NEW_CLIENT) throw new AuthError("로그인 답이 올바르지 않아요.");
          const body = await postForm(TOKEN, { grant_type: "authorization_code", client_id: issued, code, code_verifier: verifier, redirect_uri: own.redirect, resource: RESOURCE });
          const claims = verifyIdToken(body.id_token, { keys: await signingKeys(), clientId: issued, nonce, now: now() });
          const next = record(body, claims, issued, null);
          secrets.set("chatgptClient", issued);
          secrets.set("chatgpt", next);
          const planEnabled = next.scopes.includes(PLAN_SCOPE);
          finishPage(200, planEnabled ? "연결했어요" : "로그인했지만 ChatGPT 요금제 사용은 꺼져 있어요", "이 창을 닫고 weniv mallo로 돌아가세요.");
          done(null, { email: next.email, planEnabled });
        } catch (error) {
          finishPage(400, "연결하지 못했어요", "weniv mallo로 돌아가 다시 시도해 주세요.");
          done(error);
        }
        return undefined;
      });
      const timer = setTimeout(() => done(new AuthError("로그인 시간이 지났어요. 다시 눌러 주세요.", "TIMEOUT")), SIGN_IN_TIMEOUT);
      const done = (error, value) => {
        settled = true;
        clearTimeout(timer);
        active = null;
        // 마지막 화면을 보여 줄 때까지만 열어 둔다
        setTimeout(() => server.close(), 5000).unref();
        if (error) reject(error);
        else resolve(value);
      };
      own.cancel = () => done(new AuthError("로그인을 취소했어요.", "CANCELED"));
      server.on("error", (error) => done(new AuthError(`로그인 답을 받을 자리를 열지 못했어요: ${error.message}`)));
      server.listen(0, "127.0.0.1", () => {
        own.redirect = `http://127.0.0.1:${server.address().port}/auth/callback`;
        const url = new URL(AUTHORIZE);
        const values = {
          client_id: clientId,
          ext_agent_host_id: hostId(),
          response_type: "code",
          redirect_uri: own.redirect,
          scope: SCOPES,
          resource: RESOURCE,
          state,
          nonce,
          code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
          code_challenge_method: "S256",
          // 앱 이름은 처음 등록할 때만 보낸다
          ...(known ? {} : { agent_name_hint: APP_NAME }),
          ...(known && account?.idToken ? { id_token_hint: account.idToken } : {}),
          ...(known && account?.email ? { login_hint: account.email } : {}),
        };
        for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
        own.url = url.href;
        openBrowser(own.url);
      });
    });
    active = own;
    return own.promise;
  };

  /** 쓸 수 있는 열쇠를 준다. 기한이 다 되면 새로 받는다 (한 번에 하나만) */
  const accessToken = async ({ force = false } = {}) => {
    const account = saved();
    if (!account?.accessToken) throw new AuthError("ChatGPT에 먼저 연결해 주세요.", "SIGNED_OUT");
    if (!force && account.expiresAt - now() > 120_000) return account.accessToken;
    refreshing ||= (async () => {
      try {
        const body = await postForm(TOKEN, { grant_type: "refresh_token", client_id: account.clientId, refresh_token: account.refreshToken, resource: RESOURCE });
        const next = record(body, null, account.clientId, account);
        secrets.set("chatgpt", next);
        return next.accessToken;
      } catch (error) {
        if (["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"].includes(error.code)) {
          secrets.set("chatgpt", null);
          throw new AuthError("ChatGPT 연결이 풀렸어요. 설정에서 다시 연결해 주세요.", "SIGNED_OUT");
        }
        throw error;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  };

  /** 연결을 끊는다. OpenAI에도 끊었다고 알리고, 답이 없으면 그 사실을 돌려준다 */
  const signOut = async () => {
    const account = saved();
    let revoked = true;
    if (account?.refreshToken) {
      try {
        const { revocation_endpoint: endpoint } = await discovery();
        await postForm(endpoint, { token: account.refreshToken, token_type_hint: "refresh_token", client_id: account.clientId });
      } catch {
        revoked = false;
      }
    }
    secrets.set("chatgpt", null);
    return { revoked };
  };

  const status = () => {
    const account = saved();
    return { connected: !!account?.accessToken, email: account?.email || "", planEnabled: !!account?.scopes?.includes(PLAN_SCOPE) };
  };

  return { signIn, cancel: () => active?.cancel(), signOut, accessToken, status };
};

module.exports = { createChatGPTAuth, verifyIdToken, AuthError, PLAN_SCOPE };
