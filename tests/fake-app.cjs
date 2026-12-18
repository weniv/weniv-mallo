// 시험용 가짜 위니브 앱 (표준 입출력 MCP)
const tools = [
  { name: "read_document", description: "읽는다.", inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] }, annotations: { readOnlyHint: true } },
  { name: "create_document", description: "만든다.", inputSchema: { type: "object", properties: { title: { type: "string", description: "제목" }, rows: { type: "array", items: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } } }, required: ["title"] } },
  { name: "create_workbook", description: "표를 만든다.", inputSchema: { type: "object", properties: {} } },
  { name: "save_document", title: "문서 저장", description: "저장한다.", inputSchema: { type: "object", properties: { path: { type: "string" }, save_as: { type: "string" } } }, annotations: { destructiveHint: true } },
  { name: "get_open_documents", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "picture", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "open_far", description: "허락한 폴더만 연다.", inputSchema: { type: "object", properties: { path: { type: "string" } } } },
  { name: "request_folder_access", description: "폴더를 허락해 달라고 묻는다.", inputSchema: { type: "object", properties: { path: { type: "string" } } } },
  { name: "slow", inputSchema: { type: "object", properties: {} } },
];
const allowed = [];
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  const answer = (result) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
  if (process.env.FAKE_OLD) return;
  if (method === "initialize") answer({ protocolVersion: "2025-06-18", serverInfo: { name: "fake" }, instructions: "먼저 읽는다." });
  else if (method === "tools/list") answer({ tools });
  else if (method === "tools/call" && params.name === "picture") answer({ content: [{ type: "image", data: "AA==", mimeType: "image/png" }, { type: "image", data: "BB==", mimeType: "image/png" }] });
  else if (method === "tools/call" && params.name === "create_document" && params.arguments.title === "새 보고서") answer({ content: [{ type: "text", text: "새 문서를 만들었어요: C:\\문서\\새 보고서.hwpx\n앱에서 열었어요 (tab:3)." }] });
  else if (method === "tools/call" && params.name === "create_document" && params.arguments.at) {
    require("node:fs").writeFileSync(params.arguments.at, "처음");
    answer({ content: [{ type: "text", text: `새 문서를 만들었어요: ${params.arguments.at}` }] });
  }
  else if (method === "tools/call" && params.name === "request_folder_access") {
    allowed.push(params.arguments.path.toLowerCase());
    answer({ content: [{ type: "text", text: `허락했어요: ${params.arguments.path}` }] });
  } else if (method === "tools/call" && params.name === "open_far" && !allowed.some((folder) => params.arguments.path.toLowerCase().startsWith(folder))) answer({ isError: true, content: [{ type: "text", text: `AI가 볼 수 있는 폴더 밖의 파일이에요: ${params.arguments.path}` }] });
  else if (method === "tools/call" && params.name === "get_open_documents") answer({ content: [{ type: "text", text: "- C:\\문서\\계약서.hwpx (tab:2)\n- [지금 보는 탭] C:\\문서\\새 보고서.hwpx (tab:3) (저장하지 않은 고친 내용 있음)\n- tab:4 (저장 안 한 새 문서 '메모')" }] });
  else if (method === "tools/call" && params.name !== "slow") answer({ content: [{ type: "text", text: `${params.name} ${JSON.stringify(params.arguments)}` }] });
});
