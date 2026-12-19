const test = require("node:test");
const assert = require("node:assert/strict");
const { buildGraph, tokens } = require("../desktop/main/wiki-graph");

test("낱말: 조사와 움직임 말은 떼고 이름은 남긴다", () => {
  const words = [...tokens("바다물산에 견적서를 엑셀로 만들어 줘. 김 과장에게 보내 줘. 그대로 정리해")];
  assert.ok(words.includes("바다물산"));
  assert.ok(words.includes("견적서"));
  assert.ok(words.includes("엑셀"));
  assert.ok(words.includes("과장"));
  for (const bad of ["만들어", "보내", "그대", "정리해", "줘"]) assert.ok(!words.includes(bad), bad);
});

test("그래프: 대화·파일·낱말·위키 쪽을 잇고, 한 번만 나온 낱말은 뺀다", () => {
  const { nodes, links } = buildGraph({
    topics: [
      { id: 1, title: "바다물산 견적서 만들어 줘", text: "바다물산 견적서 만들어 줘\n", files: ["C:\\문서\\견적서.xlsx"] },
      { id: 2, title: "바다물산 메일 보내 줘", text: "바다물산 메일 보내 줘\n거래처 확인", files: ["C:\\문서\\견적서.xlsx"] },
      { id: 3, title: "날씨 알려 줘", text: "날씨 알려 줘\n", files: [] },
    ],
    pages: [
      { title: "거래처", text: "바다물산 김 과장. [[견적서 쓰는 법]]대로 보낸다." },
      { title: "견적서 쓰는 법", text: "부가세 별도" },
    ],
  });
  const ids = new Set(nodes.map((node) => node.id));
  for (const id of ["t:1", "t:2", "t:3", "p:거래처", "p:견적서 쓰는 법", "f:C:\\문서\\견적서.xlsx", "w:바다물산"]) assert.ok(ids.has(id), id);
  assert.ok(!ids.has("w:날씨"), "한 번만 나온 낱말");
  const tied = (a, b) => links.some((link) => [link.source, link.target].sort().join("|") === [a, b].sort().join("|"));
  assert.ok(tied("p:거래처", "p:견적서 쓰는 법"));
  assert.ok(tied("t:1", "f:C:\\문서\\견적서.xlsx"));
  assert.ok(tied("t:2", "p:거래처"), "대화에 위키 쪽 이름이 나오면 잇는다");
  assert.ok(tied("t:1", "w:바다물산") && tied("p:거래처", "w:바다물산"));
  assert.equal(nodes.find((node) => node.id === "f:C:\\문서\\견적서.xlsx").name, "견적서.xlsx");
  assert.equal(nodes.find((node) => node.id === "w:바다물산").degree, 3);
});

test("그래프: 쪽이 많으면 파일 자리·쪽 이름에 든 말·어디에나 나오는 말은 낱말로 세지 않는다", () => {
  const pages = Array.from({ length: 10 }, (_, index) => ({ title: `거래처${index} 결과보고서`, text: `교육 담당\n- 보고서: 900. 공통\\결과보고서 양식.hwpx\n${index < 3 ? "- 설문 엑셀" : ""}` }));
  const words = buildGraph({ pages }).nodes.filter(({ kind }) => kind === "word").map(({ name }) => name);
  assert.ok(words.includes("설문") && words.includes("엑셀"));
  for (const bad of ["교육", "결과보고서", "양식.hwpx", "양식", "공통"]) assert.ok(!words.includes(bad), bad);
});

test("그래프: 아무것도 없으면 빈 그물", () => {
  assert.deepEqual(buildGraph({ topics: [], pages: [] }), { nodes: [], links: [] });
});

test("그래프: 업무 폴더의 문서를 폴더·적은 쪽·이름에 나온 쪽과 잇는다", () => {
  const { nodes, links } = buildGraph({
    pages: [
      { title: "바다물산", text: "온라인 판매 교육을 함께 했다." },
      { title: "결과보고서 쓰는 법", text: "본보기: 900. 공통\\순서.docx" },
    ],
    docs: ["001. 바다물산 교육\\3. 결과\\교육 결과보고서.hwpx", "001. 바다물산 교육\\1. 제안\\견적서.docx", "900. 공통\\순서.docx", "900. 공통\\로고.pdf", "외딴 문서.pdf"],
  });
  const tied = (a, b) => links.some((link) => [link.source, link.target].sort().join("|") === [a, b].sort().join("|"));
  const report = "d:001. 바다물산 교육\\3. 결과\\교육 결과보고서.hwpx";
  assert.equal(nodes.find(({ id }) => id === report).name, "교육 결과보고서.hwpx");
  assert.ok(tied(report, "g:001. 바다물산 교육"), "들어 있는 폴더");
  assert.ok(tied(report, "p:바다물산"), "자리에 거래처 이름");
  assert.ok(tied(report, "p:결과보고서 쓰는 법"), "이름에 문서 종류");
  assert.ok(tied("g:001. 바다물산 교육", "p:바다물산"));
  assert.ok(tied("d:900. 공통\\순서.docx", "p:결과보고서 쓰는 법"), "쪽에 적힌 문서");
  assert.ok(!nodes.some(({ name }) => name === "외딴 문서.pdf"), "이을 곳이 없는 문서는 그리지 않는다");
});

test("낱말: 업무 위키 쪽마다 나오는 글 짜임 말(제목·차례·사례 …)은 점으로 세지 않는다", () => {
  const page = (title) => ({ title, text: `제목과 차례와 사례를 적는다. 견적서 작성 기준. 대상 현황 수치 통계 ${title}` });
  const g = buildGraph({ pages: [page("가나"), page("다라"), page("마바")] });
  const words = g.nodes.filter((node) => node.kind === "word").map((node) => node.name);
  assert.ok(words.includes("견적서"), "이름은 남는다");
  for (const plain of ["제목", "차례", "사례", "작성", "기준", "대상", "현황", "수치", "통계"]) assert.ok(!words.includes(plain), plain);
});
