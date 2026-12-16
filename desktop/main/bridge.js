// AI 앱 통로: Claude Desktop·Claude Code가 띄운 MCP 서버(desktop/mcp/server.js)가 켜져 있는 weniv mallo에 부탁을 보내는 곳.
// 컴퓨터 안의 이름 있는 통로만 쓴다(인터넷 포트를 열지 않는다). 통로 이름과 열쇠는 켤 때마다 새로 만들어 사용자 데이터 폴더의 ai-session.json에 적는다.
// 한 줄에 JSON 하나: { id, token, method, params } → { id, result } 또는 { id, error }
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

const LINE_LIMIT = 1024 * 1024;

/** @param {{ userDataDir: string, version: string, handlers: Record<string, (params: object) => Promise<any>>, onError?: (error: Error) => void }} options */
const startBridge = ({ userDataDir, version, handlers, onError = () => {} }) => {
  const token = crypto.randomBytes(32).toString("hex");
  const name = crypto.randomBytes(16).toString("hex");
  const pipe = process.platform === "win32" ? `\\\\.\\pipe\\weniv-mallo-${name}` : path.join(userDataDir, "ai.sock");
  const sessionFile = path.join(userDataDir, "ai-session.json");
  if (process.platform !== "win32") fs.rmSync(pipe, { force: true });

  const answer = async (socket, line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const send = (body) => {
      if (!socket.destroyed) socket.write(`${JSON.stringify({ id: message.id, ...body })}\n`);
    };
    const given = Buffer.from(String(message?.token || ""));
    const wanted = Buffer.from(token);
    if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) {
      send({ error: { message: "열쇠가 맞지 않아요.", code: "AUTH" } });
      return;
    }
    if (!Object.hasOwn(handlers, message.method)) {
      send({ error: { message: `모르는 부탁이에요: ${message.method}`, code: "METHOD" } });
      return;
    }
    try {
      send({ result: await handlers[message.method](message.params || {}) });
    } catch (error) {
      send({ error: { message: error.message, code: error.code || "APP" } });
    }
  };

  const server = net.createServer((socket) => {
    socket.setEncoding("utf8");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk;
      if (buffer.length > LINE_LIMIT) {
        socket.destroy();
        return;
      }
      const lines = buffer.split("\n");
      buffer = lines.pop();
      lines.forEach((line) => answer(socket, line));
    });
    socket.on("error", () => {});
  });
  server.on("error", onError);
  // 통로를 실제로 연 뒤에만 이름과 열쇠를 적는다
  server.listen(pipe, () => {
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      const temp = `${sessionFile}.${process.pid}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ pid: process.pid, version, pipe, token }), { mode: 0o600 });
      fs.renameSync(temp, sessionFile);
    } catch (error) {
      onError(error);
    }
  });

  return {
    stop() {
      server.close();
      try {
        if (JSON.parse(fs.readFileSync(sessionFile, "utf8")).pid === process.pid) fs.rmSync(sessionFile, { force: true });
      } catch {
        // 이미 없다
      }
    },
  };
};

module.exports = { startBridge };
