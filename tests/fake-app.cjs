// 시험용 가짜 위니브 앱 (표준 입출력 MCP)
const tools = [
  { name: "read_document", description: "읽는다.", inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] }, annotations: { readOnlyHint: true } },
  { name: "create_document", description: "만든다.", inputSchema: { type: "object", properties: { title: { type: "string", description: "제목" }, rows: { type: "array", items: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } } }, required: ["title"] } },
  { name: "save_document", title: "문서 저장", description: "저장한다.", inputSchema: { type: "object", properties: { path: { type: "string" }, save_as: { type: "string" } } }, annotations: { destructiveHint: true } },
  { name: "picture", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "slow", inputSchema: { type: "object", properties: {} } },
];
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  const answer = (result) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
  if (process.env.FAKE_OLD) return;
  if (method === "initialize") answer({ protocolVersion: "2025-06-18", serverInfo: { name: "fake" }, instructions: "먼저 읽는다." });
  else if (method === "tools/list") answer({ tools });
  else if (method === "tools/call" && params.name === "picture") answer({ content: [{ type: "image", data: "AA==", mimeType: "image/png" }, { type: "image", data: "BB==", mimeType: "image/png" }] });
  else if (method === "tools/call" && params.name !== "slow") answer({ content: [{ type: "text", text: `${params.name} ${JSON.stringify(params.arguments)}` }] });
});
