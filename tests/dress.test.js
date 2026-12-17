// 새 문서에 서식 입히기: 무엇을 어디에 넣는지, 꾸미면 안 되는 글을 건드리지 않는지
const test = require("node:test");
const assert = require("node:assert/strict");
const { dress, plan, parseBlocks, folded, chartOf, laid, resultColumn } = require("../desktop/main/dress");

const REPORT = `[1] (16pt 굵게) 겨울 교육 결과보고서
[2] (14pt 굵게) 1. 요약
[3] • 사흘 동안 교육을 마쳤다.
[4] • 28명이 수료했다.
[5] (14pt 굵게) 2. 개요
[6] 표 1 (5행 × 2열)
    (1,1) 항목 | (1,2) 내용
    (2,1) 교육명 | (2,2) 겨울 교육
    (3,1) 장소 | (3,2) 3층 | 강당
    (4,1) 참석 인원 | (4,2) 29명
    (5,1) 수료 인원 | (5,2) 28명
[7] (14pt 굵게) 3. 만족도
[8] 표 2 (5행 × 2열)
    (1,1) 과목 | (1,2) 만족도
    (2,1) 문서 | (2,2) 4.8
    (3,1) 표 | (3,2) 4.6
    (4,1) 영상 | (4,2) 4.5
    (5,1) 평균 | (5,2) 4.6
[9] • 문서가 가장 높았다.`;

test("블록과 표 칸을 읽는다 (칸 글 속의 세로줄은 나누지 않는다)", () => {
  const blocks = parseBlocks(REPORT);
  assert.equal(blocks.length, 9);
  assert.deepEqual(blocks[5].rows[2], ["장소", "3층 | 강당"]);
});

test("요약·핵심 숫자·큰 제목을 가려낸다", () => {
  const { title, summary, numbers, sections } = plan(parseBlocks(REPORT));
  assert.equal(title, "겨울 교육 결과보고서");
  assert.deepEqual(summary.lines, ["사흘 동안 교육을 마쳤다.", "28명이 수료했다."]);
  assert.deepEqual(numbers, [{ title: "29명", text: "참석 인원" }, { title: "28명", text: "수료 인원" }]);
  assert.deepEqual(sections.map((section) => section.title), ["개요", "만족도"]);
});

test("핵심 숫자는 이룬 값에서만 고른다. 계획 값을 성과처럼 내세우지 않는다", () => {
  assert.equal(resultColumn(["구분", "계획", "실적", "달성률"]), 2);
  assert.equal(resultColumn(["구분", "실적", "비고"]), 1);
  assert.equal(resultColumn(["항목", "내용"]), 1);
  assert.equal(resultColumn(["항목", "목표"]), 0);
  assert.equal(resultColumn(["과목", "1일차", "2일차"]), 0);
  const { numbers } = plan(parseBlocks(`${REPORT}
[10] (14pt 굵게) 4. 실적
[11] 표 3 (3행 × 3열)
    (1,1) 구분 | (1,2) 계획 | (1,3) 실적
    (2,1) 수료율 | (2,2) 90% | (2,3) 97%
    (3,1) 예산 | (3,2) 500만 원 | (3,3) 460만 원`));
  assert.deepEqual(numbers.map(({ title }) => title), ["29명", "28명", "97%", "460만 원"]);
});

test("공문·메모·큰 제목이 하나인 글은 건드리지 않는다", async () => {
  for (const text of ["[1] 메모 한 줄", "[1] (16pt 굵게) 안내\n[2] (14pt 굵게) 하나\n[3] 글", "[1] (16pt 굵게) 협조 요청\n[2] 수신: 각 부서장\n[3] (14pt 굵게) 1. 가\n[4] (14pt 굵게) 2. 나"]) {
    const calls = [];
    assert.equal(await dress(async (tool) => (calls.push(tool), text), { date: "" }), false);
    assert.deepEqual(calls, ["read_document"]);
  }
});

test("긴 항목 표는 네 열로 접고, 평균을 뺀 숫자로 그래프를 그린다", () => {
  const [, , , , , info, , score] = parseBlocks(REPORT);
  assert.deepEqual(folded(info.rows), [["교육명", "겨울 교육", "장소", "3층 | 강당"], ["참석 인원", "29명", "수료 인원", "28명"]]);
  assert.deepEqual(chartOf(score.rows).series, [{ name: "만족도", values: [4.8, 4.6, 4.5] }]);
  assert.equal(chartOf(info.rows), null);
  assert.deepEqual(laid(score.rows), [["과목", "문서", "표", "영상", "평균"], ["만족도", "4.8", "4.6", "4.5", "4.6"]]);
  assert.equal(folded([["항목", "내용"], ["가", "나"], ["가", "나"], ["가", "나"], ["가", "이 칸의 글은 스물네 글자를 훌쩍 넘어서 접으면 좁아진다"]]), null);
});

test("아래에서 위로 고쳐 블록 번호가 밀리지 않고, 원래 글 제목은 남지 않는다", async () => {
  const calls = [];
  await dress(async (tool, args) => {
    calls.push([tool, args]);
    return tool === "read_document" ? REPORT : "넣었어요 (블록 1, 표 7).";
  }, { date: "2026. 12. 17." });
  const heads = calls.filter(([, args]) => args.kind === "heading").map(([, args]) => [args.number, args.title, args.after]);
  assert.deepEqual(heads, [["Ⅱ", "만족도", 7], ["Ⅰ", "개요", 5]]);
  assert.deepEqual(calls.filter(([tool]) => tool === "delete_blocks").map(([, args]) => [args.from, args.to]), [[8, undefined], [7, undefined], [6, undefined], [5, undefined], [2, 4], [1, undefined]]);
  assert.deepEqual(calls.filter(([, args]) => args.kind).slice(-3).map(([, args]) => args.kind), ["numbers", "summary", "title"]);
});
