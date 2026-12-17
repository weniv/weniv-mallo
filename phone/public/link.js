// 줄: 중계 서버와 잇는다. 받는 쪽은 끊기지 않는 응답 하나(event-stream), 보내는 쪽은 POST다.
// 여기로 지나가는 글은 모두 seal.js로 잠근 봉투다. 휴대폰 화면과 앱 본체가 함께 쓴다.
((root) => {
  const QUIET = 50_000; // 서버는 20초마다 신호를 보낸다. 이만큼 조용하면 끊긴 줄이다
  const SLOWEST = 60_000;

  /**
   * @param {{ fetch: typeof fetch, origin: string, room: string, peer: string, token: string,
   *   prepare?: (call: Function) => Promise<void>, onEvent: (event: object) => void, onState: (state: "on" | "off" | "refused") => void }} options
   */
  const createLink = ({ fetch, origin, room, peer, token, prepare, onEvent, onState }) => {
    const headers = { authorization: `Bearer ${token}`, "x-mallo-room": room, "x-mallo-peer": peer };
    let running = false;
    let current = null;
    let timer = null;
    let wait = 1000;

    const call = async (method, path, body, signal = AbortSignal.timeout(20_000)) => {
      const response = await fetch(`${origin}/v1/${path}`, { method, headers: body ? { ...headers, "content-type": "application/json" } : headers, body: body ? JSON.stringify(body) : undefined, signal, cache: "no-store", credentials: "omit" });
      const answer = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(answer.error || `연결하지 못했어요 (${response.status}).`), { status: response.status });
      return answer;
    };

    const listen = async (own) => {
      let last = Date.now();
      const watch = setInterval(() => Date.now() - last > QUIET && own.abort(), 5000);
      try {
        await prepare?.(call);
        const response = await fetch(`${origin}/v1/stream`, { headers, signal: own.signal, cache: "no-store", credentials: "omit" });
        if (!response.ok) throw Object.assign(new Error("연결하지 못했어요."), { status: response.status });
        wait = 1000;
        onState("on");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let rest = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return null;
          last = Date.now();
          rest += decoder.decode(value, { stream: true });
          for (let end = rest.indexOf("\n\n"); end >= 0; end = rest.indexOf("\n\n")) {
            const part = rest.slice(0, end);
            rest = rest.slice(end + 2);
            if (part.startsWith("data: ") && current === own) onEvent(JSON.parse(part.slice(6)));
          }
        }
      } catch (error) {
        return error;
      } finally {
        clearInterval(watch);
        own.abort();
      }
    };

    const open = async () => {
      clearTimeout(timer);
      const own = new AbortController();
      current = own;
      const error = await listen(own);
      if (current !== own) return;
      current = null;
      const refused = error?.status === 401;
      onState(refused ? "refused" : "off");
      if (!running) return;
      wait = refused ? SLOWEST : Math.min(SLOWEST, wait * 2);
      timer = setTimeout(open, wait * (0.7 + Math.random() * 0.6));
    };

    return {
      call,
      start() {
        if (running) return;
        running = true;
        open();
      },
      /** 잠에서 깼거나 화면을 다시 열었을 때 기다리지 않고 바로 잇는다 */
      again() {
        if (!running) return;
        wait = 1000;
        const old = current;
        open();
        old?.abort();
      },
      stop() {
        running = false;
        clearTimeout(timer);
        const old = current;
        current = null;
        old?.abort();
      },
      send: (data, { to, keep, id } = {}) => call("POST", "send", { to, keep, id, d: data }),
    };
  };

  if (typeof module === "object" && module.exports) module.exports = { createLink };
  else root.Link = { createLink };
})(globalThis);
