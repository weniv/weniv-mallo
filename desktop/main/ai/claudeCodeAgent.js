// Claude Code에 부탁을 넘긴다. 사용자가 깔고 로그인해 둔 Claude Code를 고치지 않고 그대로 켜서(claude -p, 한 줄에 JSON 하나)
// 한 일은 대화 창의 기록 한 줄로, 허락을 묻는 것은 weniv mallo의 허락 창으로 바꿔 보여 준다.
// 로그인은 Claude Code가 직접 한다. weniv mallo는 비밀번호도 토큰도 보지 않는다.
const { spawn, execFile } = require("node:child_process");
const { onLines } = require("../lines");
const { AIError } = require("./chatgpt");
const { claudeStep, claudeAskRows, clip, reasonOf, SIGNED_OUT } = require("./steps");
const { judgeClaudeTool, GUARDED_TOOLS } = require("./guard");
const { killTree } = require("./killTree");

const MODELS = [
  { id: "opus", name: "Opus" },
  { id: "sonnet", name: "Sonnet" },
  { id: "haiku", name: "Haiku" },
];

const cleanEnv = () => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(ELECTRON_|MALLO_|HERDR_|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$)/.test(key)) delete env[key];
  return env;
};

const stopped = () => Object.assign(new Error("사용자가 멈췄어요."), { code: "STOPPED" });
const NO_SESSION = /no conversation found/i;
const OLD_CLI = /unknown option|unrecognized (?:option|argument)|unexpected argument|no such option/i;
const SIGNED_OUT_TEXT = "Claude Code에 로그인되어 있지 않아요. 연결 화면에서 로그인해 주세요.";
/** 끝나지 못한 까닭을 쉬운 한국어 오류로 만든다. 영어 원문은 보이지 않는다 */
const failure = (why, session = "") => {
  const raw = String(why || "");
  const error = NO_SESSION.test(raw)
    ? new AIError("이어 가던 Claude Code 대화를 찾지 못했어요.", "NO_SESSION")
    : SIGNED_OUT.test(raw)
      ? new AIError(SIGNED_OUT_TEXT, "SIGNED_OUT")
      : OLD_CLI.test(raw)
        ? new AIError("Claude Code가 오래된 판이에요. 새 판으로 바꿔 주세요.", "OLD")
        : new AIError(`Claude Code가 끝내지 못했어요. ${reasonOf(raw)}`, "CLAUDE_CODE");
  error.session = error.code === "NO_SESSION" ? "" : session;
  return error;
};

/**
 * @param {{ find: () => string|null, spawnClaude?: (exe: string, args: string[], options: object) => import("node:child_process").ChildProcess }} options
 */
const createClaudeCodeAgent = ({ find, spawnClaude = spawn, replay }) => {
  let active = null; // { child, send }
  const quiet = new Set(); // 위키를 정리하는 Claude Code들. 사용자의 부탁과 함께 돌 수 있다
  // 일하는 중 더 넣은 말을 Claude Code가 읽었는지 알려 주는 --replay-user-messages를 이 판이 알아듣는지
  let helpText = null;
  const knows = async (flag) => {
    if (helpText === null) {
      const exe = find();
      helpText = exe ? await new Promise((resolve) => execFile(exe, ["--help"], { timeout: 15_000, windowsHide: true, env: cleanEnv(), maxBuffer: 4_000_000 }, (error, stdout) => resolve(String(stdout || "")))) : "";
    }
    return helpText.includes(flag);
  };
  const canReplay = () => (replay ? replay() : knows("--replay-user-messages"));

  const exec = (args, limit = 20_000) =>
    new Promise((resolve, reject) => {
      const exe = find();
      if (!exe) return reject(new AIError("Claude Code를 찾지 못했어요. 먼저 설치해 주세요.", "MISSING"));
      execFile(exe, args, { timeout: limit, windowsHide: true, env: cleanEnv() }, (error, stdout) => (error && !stdout ? reject(error) : resolve(String(stdout))));
    });

  const status = async () => {
    if (!find()) return { installed: false, connected: false };
    try {
      const info = JSON.parse(await exec(["auth", "status"]));
      return { installed: true, connected: info.loggedIn === true };
    } catch {
      return { installed: true, connected: false };
    }
  };

  /** Claude Code의 로그인 창을 따로 띄운다. 브라우저에서 로그인을 마치면 참 */
  const login = async ({ signal } = {}) => {
    const exe = find();
    if (!exe) throw new AIError("Claude Code를 찾지 못했어요. 먼저 설치해 주세요.", "MISSING");
    const child = spawnClaude(exe, ["auth", "login", "--claudeai"], { detached: true, stdio: "ignore", windowsHide: false, env: cleanEnv() });
    child.on("error", () => {});
    child.unref?.();
    const until = Date.now() + 10 * 60_000;
    while (Date.now() < until && !signal?.aborted) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      if ((await status()).connected) return true;
    }
    return false;
  };

  /**
   * @param {{ text: string, images?: {mime: string, data: string}[], session?: string, model?: string, cwd: string, mcp?: { command: string, args: string[], env?: object }, instructions?: string, signal?: AbortSignal, onStep: (text: string) => void, ask: (question: object) => Promise<boolean|"always"> }} job
   * @returns {Promise<{ text: string, session: string }>}
   */
  const runOnce = async ({ text, images = [], session = "", model = "", cwd, mcp, instructions = "", free = false, bare = false, signal, onStep = () => {}, ask }) => {
    if (signal?.aborted) throw stopped();
    // bare: 글을 읽고 쓰기만 한다. 명령·파일·화면 도구를 하나도 주지 않아, 읽는 문서에 적힌 말에 속아도 할 수 있는 일이 없다
    if (bare && !(await knows("--tools"))) throw new AIError("Claude Code가 오래된 판이에요. 새 판으로 바꾸면 할 수 있어요.", "OLD");
    const acks = !bare && (await canReplay().catch(() => false));
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(stopped());
      const exe = find();
      if (!exe) return reject(new AIError("Claude Code를 찾지 못했어요. 먼저 설치해 주세요.", "MISSING"));
      // free: 명령·파일 고치기를 묻지 않는다(설정에서 끌 수 있다). 끄면 weniv mallo 창에서 묻고, '계속 허락'한 것은 weniv mallo가 그 주제에서 앱이 켜져 있는 동안 기억한다.
      // 값은 오래전부터 있던 default(묻기)를 쓴다. 새 판에서만 보이는 이름(manual)은 옛 판이 거부할 수 있다
      const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-prompt-tool", "stdio", "--permission-mode", free ? "bypassPermissions" : "default"];
      if (acks) args.push("--replay-user-messages");
      if (session) args.push("--resume", session);
      if (model) args.push("--model", model);
      // 사용자가 Claude Code에 붙여 둔 다른 도구는 켜지 않는다. 켜는 시간이 들고, 도구가 많으면 Claude가 도구를 찾는 데 한 번 더 묻는다
      if (mcp) args.push("--mcp-config", JSON.stringify({ mcpServers: { "weniv-mallo": { type: "stdio", command: mcp.command, args: mcp.args, env: mcp.env || {} } } }), "--strict-mcp-config");
      if (bare) args.push("--tools", "", "--no-session-persistence", "--strict-mcp-config", "--mcp-config", JSON.stringify({ mcpServers: {} }));
      if (instructions) args.push(bare ? "--system-prompt" : "--append-system-prompt", instructions);
      const child = spawnClaude(exe, args, { cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: cleanEnv() });
      const send = (message) => {
        if (!child.stdin.destroyed) child.stdin.write(`${JSON.stringify(message)}\n`);
      };
      const job = { child, send, more: () => { notes += 1; unread += 1; } };
      if (bare) quiet.add(child);
      else active = job;
      let sessionId = session;
      let pending = ""; // 도구를 부르기 전에 한 말인지, 마지막 답인지 아직 모르는 글
      let errors = "";
      let over = false;
      let asked = 0;
      let firstReplay = true;
      let notes = 0; // 일하는 동안 더 넣은 말
      let unread = 0; // 그중 Claude Code가 아직 읽었다고 알려 주지 않은 것
      let awaitInit = () => false;
      let waiting = null; // 끝났는데 안 읽은 말이 있으면 그 말로 다시 일하는지 잠깐 본다
      const finish = (error, value) => {
        if (over) return;
        over = true;
        clearTimeout(waiting);
        if (active === job) active = null;
        quiet.delete(child);
        signal?.removeEventListener("abort", onAbort);
        child.stdin.end();
        setTimeout(() => killTree(child), 3000);
        if (error) reject(error);
        else resolve(value);
      };
      const flush = () => {
        if (pending.trim()) onStep(clip(pending, 150));
        pending = "";
      };
      // 묻지 않고 바로 하기: Claude Code가 자기 도구를 쓰기 직전에 weniv mallo가 먼저 본다(PreToolUse).
      // 보통 일은 바로 통과시키고, 열쇠 파일 읽기·밖으로 보내기·지우기 같은 위험한 것만 묻거나 막는다
      const answerHook = async (message) => {
        const { tool_name: tool, tool_input: given = {}, cwd: at } = message.request.input || {};
        const reply = (response) => send({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response } });
        const stop = (why) => reply({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: why } });
        const verdict = judgeClaudeTool(tool, given, { cwd: at || cwd });
        if (verdict.verdict === "allow") return reply({ continue: true });
        const step = claudeStep(tool, given);
        if (verdict.verdict === "deny") {
          onStep(`막았어요 · ${clip(verdict.why, 60)}`);
          return stop(`weniv mallo가 막았어요. ${verdict.why}`);
        }
        asked += 1;
        const answer = await ask({ kind: verdict.kind, reason: `Claude Code가 ${step ? `'${clip(step, 50)}'을 하는데, ` : ""}${verdict.why}`, rows: verdict.rows, files: verdict.files, always: false }).catch(() => false);
        // 묻는 모드에서는 허락으로 돌려 보내, 같은 일을 can_use_tool로 또 묻지 않게 한다
        if (answer) return reply(free ? { continue: true } : { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "사용자가 허락했어요" } });
        stop("사용자가 허락하지 않았어요. 다른 방법을 찾거나, 못 한다고 알려 주세요.");
      };
      const answerTool = async (message) => {
        const { tool_name: tool, input = {}, permission_suggestions: suggestions, description } = message.request;
        const { kind, rows, reason } = claudeAskRows(tool, input);
        asked += 1;
        const answer = await ask({ kind, reason: reason ? `Claude Code가 ${reason}` : description || "Claude Code가 허락을 묻고 있어요.", rows, always: true }).catch(() => false);
        // 이 부탁 동안만 쓰는(session) 규칙만 넘긴다. 사용자의 설정 파일에 남는 규칙(localSettings 등)은 넘기지 않는다
        const keep = (Array.isArray(suggestions) ? suggestions : []).filter((item) => !item.destination || item.destination === "session");
        send({
          type: "control_response",
          response: {
            subtype: "success",
            request_id: message.request_id,
            response: answer ? { behavior: "allow", updatedInput: input, ...(answer === "always" && keep.length ? { updatedPermissions: keep } : {}) } : { behavior: "deny", message: "사용자가 허락하지 않았어요. 다른 방법을 찾거나, 못 한 일을 말하고 끝내세요." },
          },
        });
      };
      onLines(child.stdout, (line) => {
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          return;
        }
        if (awaitInit(message)) return;
        if (message.session_id) sessionId = message.session_id;
        // 더 넣은 말을 Claude Code가 읽으면 같은 말을 되돌려 준다 (맨 처음 부탁은 세지 않는다)
        if (message.type === "user" && message.isReplay) {
          if (firstReplay) firstReplay = false;
          else unread = Math.max(0, unread - 1);
        }
        if (waiting && (message.type === "assistant" || message.type === "control_request" || (message.type === "user" && message.isReplay))) {
          clearTimeout(waiting);
          waiting = null;
        }
        if (message.type === "assistant") {
          for (const block of message.message?.content || []) {
            if (block.type === "text") pending += block.text;
            else if (block.type === "tool_use") {
              flush();
              const step = claudeStep(block.name, block.input);
              if (step) onStep(step);
            }
          }
        } else if (message.type === "control_request") {
          if (message.request?.subtype === "can_use_tool") void answerTool(message);
          else if (message.request?.subtype === "hook_callback") void answerHook(message);
          else send({ type: "control_response", response: { subtype: "error", request_id: message.request_id, error: "weniv mallo에서는 이 부탁을 받을 수 없어요." } });
        } else if (message.type === "result") {
          if (signal?.aborted) return finish(Object.assign(stopped(), { session: sessionId }));
          const said = String(message.result || "");
          if (message.is_error || message.subtype !== "success") {
            const why = said || (message.errors || []).join(" ") || errors;
            return finish(failure(why, sessionId));
          }
          const value = { text: said.trim() || pending.trim() || "끝났어요.", session: sessionId, asked, lost: 0 };
          pending = "";
          // 더 넣은 말을 다 읽었으면 바로 끝낸다. 읽은 말이 있는지 모르는 옛 판은 잠깐만 기다린다
          if (!unread) return finish(null, value);
          clearTimeout(waiting);
          waiting = setTimeout(() => finish(null, { ...value, lost: acks ? unread : 0 }), acks ? 15_000 : 1500);
          // 안 읽은 말은 곧 다음 차례로 읽혀 새 답이 온다. 그 답을 기다리는 동안 unread를 한 번 비운다 (옛 판)
          if (!acks) unread = 0;
        }
      });
      child.stderr.on("data", (chunk) => {
        errors = `${errors}${chunk}`.slice(-2000);
      });
      child.stdin.on("error", () => {});
      child.on("error", () => finish(new AIError("Claude Code를 켜지 못했어요. 설치가 잘 되어 있는지 확인해 주세요.", "CLAUDE_CODE")));
      child.on("exit", (code) => {
        if (signal?.aborted) return finish(Object.assign(stopped(), { session: sessionId }));
        const error = failure(errors, sessionId);
        if (error.code === "CLAUDE_CODE") error.message = `Claude Code가 갑자기 끝났어요. ${reasonOf(errors, "다시 부탁해 주세요")}`;
        finish(error);
      });
      const onAbort = () => {
        send({ type: "control_request", request_id: `stop-${Date.now()}`, request: { subtype: "interrupt" } });
        setTimeout(() => {
          if (!over) {
            killTree(child);
            finish(Object.assign(stopped(), { session: sessionId }));
          }
        }, 6000);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      const initId = `init-${Date.now()}`;
      // free에서는 이 판이 훅을 받아들였는지 초기화 답으로 확인한 뒤에야 부탁을 보낸다
      let waitInit = free && !bare;
      let initTimer = null;
      const content = images.length ? [...images.map((image) => ({ type: "image", source: { type: "base64", media_type: image.mime, data: image.data } })), { type: "text", text }] : text;
      const sendFirst = () => send({ type: "user", message: { role: "user", content } });
      const noHooks = () => finish(Object.assign(new AIError("훅을 받아들이지 않는 Claude Code예요.", "NOHOOKS"), { session: sessionId }));
      awaitInit = (message) => {
        if (!waitInit || message.type !== "control_response" || message.response?.request_id !== initId) return false;
        waitInit = false;
        clearTimeout(initTimer);
        if (message.response?.subtype === "success" && message.response.response?.hooks_applied === true) sendFirst();
        else noHooks();
        return true;
      };
      const mustWait = waitInit; // 답이 보내자마자 올 수 있어, 보내기 전에 정해 둔다
      send({ type: "control_request", request_id: initId, request: { subtype: "initialize", ...(!bare ? { hooks: { PreToolUse: [{ matcher: GUARDED_TOOLS, hookCallbackIds: ["mallo-guard"] }] } } : {}) } });
      if (!mustWait) sendFirst();
      else if (waitInit) initTimer = setTimeout(() => { if (waitInit) { waitInit = false; noHooks(); } }, 20_000);
    });
  };

  /**
   * 부탁 하나를 끝까지 한다. 묻지 않고 바로 하기(free)인데 이 Claude Code가 훅을 받아들이지 않는 옛 판이면(초기화 답에 hooks_applied가 없다)
   * 위험한 일을 걸러 낼 수 없으니, 바로 하지 않고 하나씩 묻는 방식으로 낮춰 다시 한다
   */
  const run = async (options) => {
    try {
      return await runOnce(options);
    } catch (error) {
      if (error?.code !== "NOHOOKS") throw error;
      options.onStep?.("이 Claude Code는 위험한 일을 미리 걸러 내지 못해서, 하나씩 물어 가며 할게요");
      return runOnce({ ...options, free: false });
    }
  };

  /** 일하는 동안 사용자가 더 적은 말을 하던 일에 넣는다 (Claude Code가 다음 단계 전에 읽는다) */
  const note = (text) => {
    if (!active) return false;
    active.more(); // 읽었다는 답이 보내자마자 올 수 있어 먼저 센다
    active.send({ type: "user", message: { role: "user", content: text } });
    return true;
  };

  /** 앱을 끌 때: 일하던 Claude Code와 그 아래 프로세스를 끝낸다 */
  const close = () => {
    if (active) killTree(active.child);
    active = null;
    for (const child of quiet) killTree(child);
    quiet.clear();
  };

  return { status, login, run, note, close, models: async () => MODELS, installed: () => !!find() };
};

module.exports = { createClaudeCodeAgent, MODELS };
