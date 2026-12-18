// Codex(OpenAI)에 부탁을 넘긴다. 사용자가 깔아 둔 Codex를 고치지 않고, Codex가 공식으로 여는 앱 서버(codex app-server)와
// 한 줄에 JSON 하나로 이야기한다. 로그인은 Codex가 직접 한다(ChatGPT 계정). weniv mallo는 비밀번호도 토큰도 보지 않는다.
// 한 일은 대화 창의 기록 한 줄로, 허락을 묻는 것은 weniv mallo의 허락 창으로 바꿔 보여 준다.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { onLines } = require("../lines");
const { AIError } = require("./chatgpt");
const { codexStep, shortCommand, clip } = require("./steps");

const IDLE = 10 * 60_000; // 이만큼 쓰지 않으면 앱 서버를 끈다
const CALL_LIMIT = 60_000;

/** codex.exe. npm으로 깐 것(@openai/codex)과 PATH에서 찾는다. .cmd·.ps1은 셸을 거쳐야 해서 쓰지 않는다 */
const findCodex = (env = process.env, platform = process.platform, arch = process.arch) => {
  const home = env.USERPROFILE || env.HOME || os.homedir();
  const name = platform === "win32" ? "codex.exe" : "codex";
  const triple = arch === "arm64" ? ["arm64", "aarch64-pc-windows-msvc"] : ["x64", "x86_64-pc-windows-msvc"];
  const npm = path.join(env.APPDATA || path.join(home, "AppData", "Roaming"), "npm", "node_modules", "@openai", "codex");
  const folders = [
    path.join(npm, "node_modules", "@openai", `codex-win32-${triple[0]}`, "vendor", triple[1], "bin"),
    path.join(npm, "vendor", triple[1], "codex"),
    ...(env.PATH || env.Path || "").split(path.delimiter),
    path.join(home, ".local", "bin"),
  ];
  return folders.filter(Boolean).map((folder) => path.join(folder, name)).find((file) => fs.existsSync(file)) || null;
};

/** 앱이 쓰는 값(Electron·weniv mallo의 것)은 Codex에 넘기지 않는다 */
const cleanEnv = () => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(ELECTRON_|MALLO_|HERDR_)/.test(key)) delete env[key];
  return env;
};

const writeImages = (folder, images = []) => {
  if (!images.length) return [];
  fs.mkdirSync(folder, { recursive: true });
  return images.map((image, index) => {
    const file = path.join(folder, `codex-${Date.now()}-${index}.${/png/.test(image.mime) ? "png" : /webp/.test(image.mime) ? "webp" : /gif/.test(image.mime) ? "gif" : "jpg"}`);
    fs.writeFileSync(file, Buffer.from(image.data, "base64"), { mode: 0o600 });
    return file;
  });
};

const stopped = () => Object.assign(new Error("사용자가 멈췄어요."), { code: "STOPPED" });

/**
 * @param {{ find?: () => string|null, openBrowser: (url: string) => void, version: string, tempDir: string, spawnServer?: (exe: string) => import("node:child_process").ChildProcess }} options
 */
const createCodex = ({ find = () => findCodex(), openBrowser, version = "0.0.0", tempDir = os.tmpdir(), spawnServer = (exe) => spawn(exe, ["app-server"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: cleanEnv() }) }) => {
  let server = null;
  let idle = null;
  let active = null; // 지금 하는 부탁 { threadId, turnId }

  const start = async () => {
    clearTimeout(idle);
    if (server) return server.ready;
    const exe = find();
    if (!exe) throw new AIError("Codex를 찾지 못했어요. 먼저 Codex를 설치해 주세요.", "MISSING");
    const child = spawnServer(exe);
    let next = 0;
    const waiting = new Map();
    const listeners = new Set();
    const me = {
      child,
      listeners,
      request(method, params, limit = CALL_LIMIT) {
        return new Promise((resolve, reject) => {
          const id = (next += 1);
          const timer = limit ? setTimeout(() => {
            waiting.delete(id);
            reject(new AIError("Codex가 답하지 않아요.", "TIMEOUT"));
          }, limit) : null;
          waiting.set(id, { resolve, reject, timer });
          child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
        });
      },
      notify: (method, params) => child.stdin.write(`${JSON.stringify({ method, params })}\n`),
      respond: (id, result) => child.stdin.write(`${JSON.stringify({ id, result })}\n`),
      refuse: (id, message) => child.stdin.write(`${JSON.stringify({ id, error: { code: -32601, message } })}\n`),
    };
    const gone = () => {
      if (server === me) server = null;
      for (const { reject, timer } of waiting.values()) {
        clearTimeout(timer);
        reject(new AIError("Codex가 멈췄어요. 다시 부탁해 주세요.", "CODEX"));
      }
      waiting.clear();
      for (const listen of [...listeners]) listen({ method: "mallo/exit" });
    };
    child.stdin.on("error", () => {});
    child.stderr.on("data", () => {});
    child.on("error", gone);
    child.on("exit", gone);
    onLines(child.stdout, (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (message.id !== undefined && message.id !== null && !message.method) {
        const wait = waiting.get(message.id);
        if (!wait) return;
        waiting.delete(message.id);
        clearTimeout(wait.timer);
        if (message.error) wait.reject(new AIError(`Codex: ${message.error.message || "답하지 못했어요"}`, "CODEX"));
        else wait.resolve(message.result);
        return;
      }
      for (const listen of [...listeners]) listen(message);
      // 아무도 받지 않는 물음에는 거절로 답해 Codex가 멈춰 서지 않게 한다
      if (message.id !== undefined && message.method && !listeners.size) me.refuse(message.id, "weniv mallo가 지금 받을 수 없어요.");
    });
    server = me;
    me.ready = me
      .request("initialize", { clientInfo: { name: "weniv_mallo", title: "weniv mallo", version }, capabilities: null })
      .then(() => {
        me.notify("initialized", {});
        return me;
      })
      .catch((error) => {
        child.kill();
        throw error;
      });
    return me.ready;
  };
  const rest = () => {
    clearTimeout(idle);
    idle = setTimeout(() => {
      if (!active && server) server.child.kill();
    }, IDLE);
  };

  const status = async () => {
    if (!find()) return { installed: false, connected: false, email: "" };
    try {
      const s = await start();
      const { account } = await s.request("account/read", {});
      rest();
      return { installed: true, connected: !!account, email: account?.email || "", plan: account?.planType || "" };
    } catch (error) {
      return { installed: true, connected: false, email: "", error: error.message };
    }
  };

  /** 브라우저에서 ChatGPT 계정으로 로그인한다. 끝나면 참 */
  const login = async ({ signal } = {}) => {
    const s = await start();
    const answer = await s.request("account/login/start", { type: "chatgpt" });
    if (answer?.authUrl) openBrowser(answer.authUrl);
    return new Promise((resolve) => {
      const done = (value) => {
        s.listeners.delete(listen);
        clearTimeout(timer);
        resolve(value);
      };
      const listen = (message) => {
        if (message.method === "mallo/exit") done(false);
        if (message.method === "account/login/completed") done(!!message.params?.success);
      };
      const timer = setTimeout(() => {
        s.request("account/login/cancel", { loginId: answer?.loginId }).catch(() => {});
        done(false);
      }, 10 * 60_000);
      signal?.addEventListener("abort", () => done(false), { once: true });
      s.listeners.add(listen);
    });
  };
  const logout = async () => {
    const s = await start();
    await s.request("account/logout", {});
  };

  const models = async () => {
    const s = await start();
    const { data = [] } = await s.request("model/list", {});
    rest();
    return data.filter((model) => !model.hidden).map((model) => ({ id: model.model || model.id, name: model.displayName || model.model }));
  };

  /**
   * 부탁 하나를 끝까지 한다.
   * @param {{ text: string, images?: {mime: string, data: string}[], session?: string, model?: string, cwd: string, mcp?: { command: string, args: string[], env?: object }, instructions?: string, signal?: AbortSignal, onStep: (text: string) => void, ask: (question: object) => Promise<boolean|"always"> }} job
   * @returns {Promise<{ text: string, session: string }>}
   */
  const run = async ({ text, images = [], session = "", model = "", cwd, mcp, instructions = "", free = false, signal, onStep = () => {}, ask }) => {
    if (signal?.aborted) throw stopped();
    const s = await start();
    const config = mcp ? { mcp_servers: { "weniv-mallo": { command: mcp.command, args: mcp.args, env: mcp.env || {} } } } : undefined;
    const common = { cwd, approvalPolicy: free ? "never" : "on-request", sandbox: free ? "danger-full-access" : "workspace-write", ...(config ? { config } : {}), ...(instructions ? { developerInstructions: instructions } : {}), ...(model ? { model } : {}) };
    let threadId = "";
    if (session) {
      try {
        threadId = (await s.request("thread/resume", { threadId: session, ...common, excludeTurns: true })).thread.id;
      } catch {
        threadId = "";
      }
    }
    if (!threadId) threadId = (await s.request("thread/start", common)).thread.id;
    const files = writeImages(tempDir, images);
    const cleanup = () => files.forEach((file) => fs.rmSync(file, { force: true }));
    const job = { threadId, turnId: "" };
    active = job;

    return new Promise((resolve, reject) => {
      let final = "";
      let last = "";
      let failure = "";
      let over = false;
      const finish = (error, value) => {
        if (over) return;
        over = true;
        s.listeners.delete(listen);
        signal?.removeEventListener("abort", onAbort);
        if (active === job) active = null;
        cleanup();
        rest();
        if (error) reject(error);
        else resolve(value);
      };
      const decide = async (message, question, yes) => {
        const answer = await ask(question).catch(() => false);
        s.respond(message.id, yes(answer));
      };
      const listen = (message) => {
        const params = message.params || {};
        if (message.method === "mallo/exit") return finish(new AIError("Codex가 갑자기 끝났어요. 다시 부탁해 주세요.", "CODEX"));
        if (params.threadId && params.threadId !== threadId) return;
        // Codex가 묻는 것
        if (message.id !== undefined && message.method) {
          const always = (answer) => (answer === "always" ? "acceptForSession" : answer ? "accept" : "decline");
          if (message.method === "item/commandExecution/requestApproval") {
            return void decide(message, { kind: "run", reason: params.reason || "Codex가 이 컴퓨터에서 명령을 돌리려고 해요.", rows: [{ name: "명령", value: shortCommand(params.command || "") || "(명령)" }, ...(params.cwd ? [{ name: "폴더", value: String(params.cwd) }] : [])], always: true }, (answer) => ({ decision: always(answer) }));
          }
          if (message.method === "item/fileChange/requestApproval") {
            return void decide(message, { kind: "change", reason: params.reason || "Codex가 파일을 고치려고 해요.", rows: params.grantRoot ? [{ name: "폴더", value: String(params.grantRoot) }] : [{ name: "하려는 일", value: "파일 고치기" }], always: true }, (answer) => ({ decision: always(answer) }));
          }
          if (message.method === "item/permissions/requestApproval") {
            const wants = [params.permissions?.network ? "인터넷" : "", params.permissions?.fileSystem ? "파일" : ""].filter(Boolean).join("·") || "권한";
            return void decide(message, { kind: "grant", reason: params.reason || `Codex가 ${wants}을 더 쓰려고 해요.`, rows: [{ name: "더 쓰려는 것", value: wants }, ...(params.cwd ? [{ name: "폴더", value: String(params.cwd) }] : [])], always: true }, (answer) => ({ permissions: answer ? { ...(params.permissions?.network ? { network: params.permissions.network } : {}), ...(params.permissions?.fileSystem ? { fileSystem: params.permissions.fileSystem } : {}) } : {}, scope: answer === "always" ? "session" : "turn" }));
          }
          if (message.method === "mcpServer/elicitation/request") return void s.respond(message.id, { action: "decline", content: null, _meta: null });
          return void s.refuse(message.id, "weniv mallo에서는 이 물음에 답할 수 없어요.");
        }
        switch (message.method) {
          case "turn/started":
            if (!job.turnId) job.turnId = params.turn?.id || "";
            break;
          case "item/started": {
            const step = codexStep(params.item);
            if (step) onStep(step);
            break;
          }
          case "item/completed": {
            const { item } = params;
            if (item?.type !== "agentMessage" || !String(item.text || "").trim()) break;
            if (item.phase === "final_answer") final = item.text;
            else if (item.phase === "commentary") onStep(clip(item.text, 150));
            else last = item.text;
            break;
          }
          case "error":
            if (!params.willRetry) failure = params.error?.message || failure;
            break;
          case "turn/completed": {
            const turn = params.turn || {};
            if (job.turnId && turn.id && turn.id !== job.turnId) break;
            if (turn.status === "interrupted" || signal?.aborted) return finish(stopped());
            if (turn.status === "failed") return finish(new AIError(`Codex가 끝내지 못했어요. ${turn.error?.message || failure}`.trim(), "CODEX"));
            return finish(null, { text: final || last || "끝났어요.", session: threadId });
          }
          default:
        }
        return undefined;
      };
      const onAbort = () => {
        if (job.turnId) s.request("turn/interrupt", { threadId, turnId: job.turnId }).catch(() => finish(stopped()));
        else finish(stopped());
        // 끊는다고 했는데 답이 없으면 기다리지 않는다
        setTimeout(() => finish(stopped()), 8000);
      };
      s.listeners.add(listen);
      signal?.addEventListener("abort", onAbort, { once: true });
      const input = [{ type: "text", text, text_elements: [] }, ...files.map((file) => ({ type: "localImage", path: file }))];
      s.request("turn/start", { threadId, input })
        .then((answer) => {
          if (!job.turnId) job.turnId = answer?.turn?.id || "";
          if (signal?.aborted) onAbort();
        })
        .catch((error) => finish(error));
    });
  };

  /** 일하는 동안 사용자가 더 적은 말을 하던 일에 넣는다 */
  const note = (text) => {
    if (!active?.turnId || !server) return false;
    server.request("turn/steer", { threadId: active.threadId, input: [{ type: "text", text, text_elements: [] }], expectedTurnId: active.turnId }).catch(() => {});
    return true;
  };

  const close = () => {
    clearTimeout(idle);
    server?.child.kill();
    server = null;
  };

  return { status, login, logout, models, run, note, close, installed: () => !!find() };
};

module.exports = { createCodex, findCodex };
