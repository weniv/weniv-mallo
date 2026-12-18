// weniv mallo MCP 서버: Claude Desktop·Claude Code에서 "카톡에 적어 줘"처럼 부탁하면 weniv mallo의 손을 빌려 준다 (Model Context Protocol, 표준 입출력).
//
// AI 앱이 weniv mallo 실행 파일을 Node 모드(ELECTRON_RUN_AS_NODE=1)로 이 파일과 함께 띄운다. 따로 Node를 설치하지 않아도 된다.
//   weniv-mallo.exe <이 파일> --user-data <앱 사용자 데이터 폴더> [--app <개발 실행의 앱 폴더>] [--run <부탁 표시>]
// --run: weniv mallo가 대화 창에서 받은 부탁을 Codex·Claude Code에 넘길 때 붙인다. 앱은 이 표시로 그 부탁의 기록에 한 일을 남긴다.
// 행동은 모두 켜져 있는 weniv mallo(꺼져 있으면 켠다)가 한다. 안전 검사와 허용 창도 앱에서와 똑같이 지난다.
// 표준 출력에는 프로토콜 메시지(한 줄에 JSON 하나)만 쓴다.
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");

// 설치판에서는 이 파일만 app.asar 밖(app.asar.unpacked)에 있고 나머지는 app.asar 안에서 읽는다
const APP_ROOT = path.join(__dirname.replace(/app\.asar\.unpacked(?=[\\/]|$)/, "app.asar"), "../..");
const { onLines } = require(path.join(APP_ROOT, "desktop/main/lines.js"));
const { TOOLS, RULES, validate } = require(path.join(APP_ROOT, "desktop/main/tools.js"));
const { version } = require(path.join(APP_ROOT, "package.json"));

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS = `weniv mallo는 사용자의 Windows 컴퓨터에서 대신 손을 움직여 준다. 카카오톡·디스코드·브라우저·메모장 등 열려 있는 어떤 프로그램이든 보고, 누르고, 글을 넣는다.
${RULES}
- 허용 창은 사용자의 화면에 떠 있는 weniv mallo 위젯이나 대화 창에 뜬다. 답이 늦으면 거절로 본다.`;

const option = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 켜져 있는 앱에 부탁 하나를 보낸다 */
const ask = (session, method, params) =>
  new Promise((resolve, reject) => {
    const socket = net.connect(session.pipe);
    let buffer = "";
    let done = false;
    const finish = (action, value) => {
      if (done) return;
      done = true;
      socket.destroy();
      action(value);
    };
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify({ id: 1, token: session.token, method, params })}\n`));
    socket.on("data", (chunk) => {
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end < 0) return;
      const { result, error } = JSON.parse(buffer.slice(0, end));
      if (error) finish(reject, Object.assign(new Error(error.message), { code: error.code }));
      else finish(resolve, result);
    });
    socket.on("error", () => finish(reject, Object.assign(new Error("weniv mallo가 켜져 있지 않아요."), { code: "OFFLINE" })));
    socket.on("close", () => finish(reject, Object.assign(new Error("weniv mallo가 꺼졌어요."), { code: "CLOSED" })));
  });

const createClient = ({ userDataDir, launch, run = "" }) => {
  const readSession = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(userDataDir, "ai-session.json"), "utf8"));
    } catch {
      return null;
    }
  };
  const connect = async () => {
    const session = readSession();
    if (session && (await ask(session, "ping", {}).then(() => true, () => false))) return session;
    launch();
    for (let i = 0; i < 60; i += 1) {
      await sleep(500);
      const next = readSession();
      if (next && (await ask(next, "ping", {}).then(() => true, () => false))) return next;
    }
    throw new Error("weniv mallo를 켜지 못했어요. weniv mallo를 직접 켠 뒤 다시 부탁해 주세요.");
  };
  return async (tool, args) => ask(await connect(), "tool", { tool, args, ...(run ? { run } : {}) });
};

const launchApp = (userDataDir) => {
  if (!process.versions.electron) throw new Error("weniv mallo를 먼저 켜 주세요.");
  // 이 연결과 같은 폴더를 쓰는 앱을 켠다
  const env = { ...process.env, MALLO_USER_DATA: userDataDir };
  delete env.ELECTRON_RUN_AS_NODE;
  const appDir = option("--app");
  const child = spawn(process.execPath, [...(appDir ? [appDir] : []), "--hidden"], { detached: true, stdio: "ignore", env });
  child.on("error", () => {});
  child.unref();
};

const createServer = ({ callTool, write }) => {
  const methods = {
    initialize: ({ protocolVersion } = {}) => ({
      protocolVersion: PROTOCOL_VERSIONS.includes(protocolVersion) ? protocolVersion : PROTOCOL_VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: "weniv-mallo", title: "weniv mallo", version },
      instructions: INSTRUCTIONS,
    }),
    ping: () => ({}),
    "tools/list": () => ({
      tools: TOOLS.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.parameters,
        annotations: tool.readOnly ? { readOnlyHint: true } : { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      })),
    }),
    "tools/call": async ({ name, arguments: args = {} } = {}) => {
      const wrong = validate(name, args);
      if (wrong) return { content: [{ type: "text", text: wrong }], isError: true };
      try {
        const result = await callTool(name, args);
        return { content: [{ type: "text", text: result.text }, ...(result.image ? [{ type: "image", data: result.image.data, mimeType: result.image.mime }] : [])], ...(result.error ? { isError: true } : {}) };
      } catch (error) {
        return { content: [{ type: "text", text: error.message }], isError: true };
      }
    },
  };

  return async (message) => {
    if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") {
      write({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
      return;
    }
    const { id, method, params } = message;
    const wants = id !== undefined && id !== null;
    if (!method) return;
    if (!Object.hasOwn(methods, method)) {
      if (wants) write({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
      return;
    }
    try {
      const result = await methods[method](params);
      if (wants) write({ jsonrpc: "2.0", id, result });
    } catch (error) {
      if (wants) write({ jsonrpc: "2.0", id, error: { code: -32603, message: error.message } });
    }
  };
};

const main = () => {
  const userDataDir = option("--user-data");
  if (!userDataDir) {
    process.stderr.write("[weniv-mallo-mcp] --user-data <폴더>가 필요해요.\n");
    process.exit(2);
  }
  console.log = (...items) => process.stderr.write(`${items.join(" ")}\n`);
  process.stdout.on("error", () => process.exit(0));
  const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
  const handle = createServer({ callTool: createClient({ userDataDir: path.resolve(userDataDir), launch: () => launchApp(path.resolve(userDataDir)), run: String(option("--run") || "").slice(0, 80) }), write });
  // 손은 하나다: 온 차례대로 처리한다
  let pending = Promise.resolve();
  onLines(process.stdin, (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    // ping은 일하는 중에도 바로 답한다
    if (message?.method === "ping") handle(message);
    else pending = pending.then(() => handle(message));
  });
  process.stdin.on("end", () => pending.then(() => process.exit(0)));
};

if (require.main === module) main();

module.exports = { createServer, createClient, INSTRUCTIONS };
