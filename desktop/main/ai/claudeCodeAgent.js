// Claude Code에 부탁을 넘긴다. 사용자가 깔고 로그인해 둔 Claude Code를 고치지 않고 그대로 켜서(claude -p, 한 줄에 JSON 하나)
// 한 일은 대화 창의 기록 한 줄로, 허락을 묻는 것은 weniv mallo의 허락 창으로 바꿔 보여 준다.
// 로그인은 Claude Code가 직접 한다. weniv mallo는 비밀번호도 토큰도 보지 않는다.
const { spawn, execFile } = require("node:child_process");
const { onLines } = require("../lines");
const { AIError } = require("./chatgpt");
const { claudeStep, claudeAskRows, clip } = require("./steps");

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
const SIGNED_OUT = /\/login|not logged in|log ?in again|invalid api key|authentication|oauth token/i;

/**
 * @param {{ find: () => string|null, spawnClaude?: (exe: string, args: string[], options: object) => import("node:child_process").ChildProcess }} options
 */
const createClaudeCodeAgent = ({ find, spawnClaude = spawn }) => {
  let active = null; // { child, send }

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
  const run = ({ text, images = [], session = "", model = "", cwd, mcp, instructions = "", free = false, signal, onStep = () => {}, ask }) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(stopped());
      const exe = find();
      if (!exe) return reject(new AIError("Claude Code를 찾지 못했어요. 먼저 설치해 주세요.", "MISSING"));
      // free: 명령·파일 고치기를 묻지 않는다(설정에서 끌 수 있다). 끄면 사용자의 Claude Code 설정과 상관없이 weniv mallo 창에서 묻고, '계속 허락'한 것은 Claude Code가 기억한다
      const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-prompt-tool", "stdio", "--permission-mode", free ? "bypassPermissions" : "manual"];
      if (session) args.push("--resume", session);
      if (model) args.push("--model", model);
      // 사용자가 Claude Code에 붙여 둔 다른 도구는 켜지 않는다. 켜는 시간이 들고, 도구가 많으면 Claude가 도구를 찾는 데 한 번 더 묻는다
      if (mcp) args.push("--mcp-config", JSON.stringify({ mcpServers: { "weniv-mallo": { type: "stdio", command: mcp.command, args: mcp.args, env: mcp.env || {} } } }), "--strict-mcp-config");
      if (instructions) args.push("--append-system-prompt", instructions);
      const child = spawnClaude(exe, args, { cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: cleanEnv() });
      const send = (message) => {
        if (!child.stdin.destroyed) child.stdin.write(`${JSON.stringify(message)}\n`);
      };
      const job = { child, send, more: () => (notes += 1) };
      active = job;
      let sessionId = session;
      let pending = ""; // 도구를 부르기 전에 한 말인지, 마지막 답인지 아직 모르는 글
      let errors = "";
      let over = false;
      let asked = 0;
      let notes = 0; // 일하는 동안 더 넣은 말. 그 말로 한 차례 더 일할 수 있다
      let waiting = null; // 끝난 뒤 더 넣은 말로 다시 일하는지 잠깐 본다
      const finish = (error, value) => {
        if (over) return;
        over = true;
        if (active === job) active = null;
        signal?.removeEventListener("abort", onAbort);
        child.stdin.end();
        setTimeout(() => child.exitCode === null && child.kill(), 3000);
        if (error) reject(error);
        else resolve(value);
      };
      const flush = () => {
        if (pending.trim()) onStep(clip(pending, 150));
        pending = "";
      };
      const answerTool = async (message) => {
        const { tool_name: tool, input = {}, permission_suggestions: suggestions, description } = message.request;
        const { kind, rows, reason } = claudeAskRows(tool, input);
        asked += 1;
        const answer = await ask({ kind, reason: reason ? `Claude Code가 ${reason}` : description || "Claude Code가 허락을 묻고 있어요.", rows, always: Array.isArray(suggestions) && suggestions.length > 0 }).catch(() => false);
        send({
          type: "control_response",
          response: {
            subtype: "success",
            request_id: message.request_id,
            response: answer ? { behavior: "allow", updatedInput: input, ...(answer === "always" && suggestions?.length ? { updatedPermissions: suggestions } : {}) } : { behavior: "deny", message: "사용자가 허락하지 않았어요. 다른 방법을 찾거나, 못 한 일을 말하고 끝내세요." },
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
        if (message.session_id) sessionId = message.session_id;
        if (waiting && (message.type === "assistant" || message.type === "control_request")) {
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
          else send({ type: "control_response", response: { subtype: "error", request_id: message.request_id, error: "weniv mallo에서는 이 부탁을 받을 수 없어요." } });
        } else if (message.type === "result") {
          if (signal?.aborted) return finish(stopped());
          const said = String(message.result || "");
          if (message.is_error || message.subtype !== "success") {
            const why = said || (message.errors || []).join(" ") || errors;
            return finish(new AIError(SIGNED_OUT.test(why) ? "Claude Code에 로그인되어 있지 않아요. 연결 화면에서 로그인해 주세요." : `Claude Code가 끝내지 못했어요. ${clip(why, 200)}`.trim(), SIGNED_OUT.test(why) ? "SIGNED_OUT" : "CLAUDE_CODE"));
          }
          const value = { text: said.trim() || pending.trim() || "끝났어요.", session: sessionId, asked };
          pending = "";
          if (!notes) return finish(null, value);
          notes -= 1;
          clearTimeout(waiting);
          waiting = setTimeout(() => finish(null, value), 2500);
        }
      });
      child.stderr.on("data", (chunk) => {
        errors = `${errors}${chunk}`.slice(-2000);
      });
      child.stdin.on("error", () => {});
      child.on("error", (error) => finish(new AIError(`Claude Code를 켜지 못했어요. ${error.message}`, "CLAUDE_CODE")));
      child.on("exit", (code) => {
        if (signal?.aborted) return finish(stopped());
        finish(new AIError(SIGNED_OUT.test(errors) ? "Claude Code에 로그인되어 있지 않아요. 연결 화면에서 로그인해 주세요." : `Claude Code가 갑자기 끝났어요 (${code}). ${clip(errors, 200)}`.trim(), SIGNED_OUT.test(errors) ? "SIGNED_OUT" : "CLAUDE_CODE"));
      });
      const onAbort = () => {
        send({ type: "control_request", request_id: `stop-${Date.now()}`, request: { subtype: "interrupt" } });
        setTimeout(() => {
          if (!over) {
            child.kill();
            finish(stopped());
          }
        }, 6000);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      send({ type: "control_request", request_id: `init-${Date.now()}`, request: { subtype: "initialize" } });
      const content = images.length ? [...images.map((image) => ({ type: "image", source: { type: "base64", media_type: image.mime, data: image.data } })), { type: "text", text }] : text;
      send({ type: "user", message: { role: "user", content } });
    });

  /** 일하는 동안 사용자가 더 적은 말을 하던 일에 넣는다 (Claude Code가 다음 단계 전에 읽는다) */
  const note = (text) => {
    if (!active) return false;
    active.send({ type: "user", message: { role: "user", content: text } });
    active.more();
    return true;
  };

  return { status, login, run, note, models: async () => MODELS, installed: () => !!find() };
};

module.exports = { createClaudeCodeAgent, MODELS };
