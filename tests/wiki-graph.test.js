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

test("그래프: 아무것도 없으면 빈 그물", () => {
  assert.deepEqual(buildGraph({ topics: [], pages: [] }), { nodes: [], links: [] });
});
