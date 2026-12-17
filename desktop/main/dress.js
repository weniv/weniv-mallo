// 문서에 서식 입히기: AI가 글과 표로 새로 쓴 보고서·계획서·이력서에, 제목 틀·요약 상자·띠 제목·표 색·막대그래프를 wedocs 도구로 넣는다.
// AI에게 맡기면 할 때마다 모양이 다르고 건너뛸 때도 많아(2026-12-17 확인) mallo가 늘 같은 차례로 한다. 내용은 바꾸지 않는다.
// 흑백으로 인쇄해도 읽히게 바탕은 옅게, 글자와 선만 짙게
const NAVY = "#1F3F7A";
const PALE = "#E9EFFA";
const LINE = { type: "solid", width_mm: 0.12, color: "#8A97B0" };
const PADDING = { top: 1.1, bottom: 1.1, left: 2, right: 2 };
const ROMAN = ["Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ", "Ⅵ", "Ⅶ", "Ⅷ", "Ⅸ", "Ⅹ"];
const TOTAL = /^(평균|합계|총계|소계|계|전체)$/;
const AMOUNT = /^약?\s*[\d,]+(\.\d+)?\s?(명|%|점|건|회|시간|일|개|원|만원|만 원|억원|억 원)$/;

/** read_document의 글을 블록으로 나눈다 */
const parseBlocks = (text) => {
  const blocks = [];
  for (const line of String(text).split("\n")) {
    const head = /^\[(\d+)(?:~\d+)?\] (?:\((\d+(?:\.\d+)?)pt 굵게[^)]*\) )?(.*)$/.exec(line);
    if (head) {
      const [, number, size, rest] = head;
      const table = /^표 (\d+) \(/.exec(rest);
      blocks.push({ number: Number(number), size: Number(size) || 0, text: rest.trim(), table: table ? Number(table[1]) : 0, rows: [] });
    } else if (/^ {4}\(\d+,\d+\) /.test(line) && blocks.at(-1)?.table) {
      blocks.at(-1).rows.push(line.trim().split(/ \| (?=\(\d+,\d+\) )/).map((cell) => cell.replace(/^\(\d+,\d+\) ?/, "").trim()));
    }
  }
  return blocks;
};

const bare = (text) => text.replace(/^(\d+(\.\d+)*[.)]?|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ][.)]?|[가-하][.)]|제\s?\d+\s?[장절]\.?)\s+/, "").trim();
const bullet = (text) => text.replace(/^[•\-·○▪■□ㅇ*]\s*/, "").trim();
const numeric = (text) => Number(String(text).replace(/,/g, "").replace(/\s?(점|명|%|건|회|시간|개|원)$/, ""));

/** 이룬 값이 적힌 열. 계획·목표 값을 성과처럼 내세우지 않도록, 어느 열인지 모르면 0(쓰지 않음) */
const resultColumn = (head = []) => {
  const named = head.findIndex((text, index) => index && /^(실적|결과|실제|성과|운영 결과)/.test(text));
  if (named > 0) return named;
  return head.length === 2 && !/계획|목표|예정|기준/.test(head[1]) ? 1 : 0;
};

/** 무엇을 어디에 넣을지 정한다. 꾸밀 문서가 아니면(공문·메모·짧은 글) null */
const plan = (blocks) => {
  const [first] = blocks;
  if (!first || first.table || first.size < 15) return null;
  if (blocks.some(({ text }) => /^(수신|수신자|경유)\s*[:：]/.test(text))) return null;
  const heads = blocks.filter(({ size, table }) => !table && size >= 13 && size < 15);
  if (heads.length < 2 || heads.length > ROMAN.length + 1) return null;
  const sections = heads.map((head, index) => {
    const end = heads[index + 1]?.number || blocks.at(-1).number + 1;
    return { head, title: bare(head.text), body: blocks.filter(({ number }) => number > head.number && number < end) };
  });
  const lines = sections[0].body.filter(({ text }) => text && text !== "(빈 문단)");
  const summary = /요약/.test(sections[0].title) && lines.length && lines.length <= 6 && lines.every(({ table, text }) => !table && text.length < 200) ? sections.shift() : null;
  if (sections.length > ROMAN.length) return null;
  const numbers = [];
  for (const { body } of sections) {
    for (const { rows } of body) {
      const column = resultColumn(rows[0]);
      for (const row of column ? rows.slice(1) : []) {
        const [name, value] = [row[0], row[column]];
        if (value && value.length <= 10 && name.length <= 12 && !TOTAL.test(name) && !/^(미|불참)/.test(name) && AMOUNT.test(value) && !numbers.some((item) => item.title === value)) numbers.push({ title: value, text: name });
      }
    }
  }
  return { title: first.text, sections, summary: summary && { section: summary, lines: lines.map(({ text }) => bullet(text)) }, numbers: numbers.length >= 2 ? numbers.slice(0, 4) : [] };
};

/** 항목·값 두 열이 길게 늘어선 표는 네 열로 접는다 */
const folded = (rows) => {
  const body = rows.slice(1);
  if (rows[0]?.length !== 2 || body.length < 4 || !/^(항목|구분)$/.test(rows[0][0]) || !/^내용$/.test(rows[0][1]) || body.some((row) => row.length !== 2 || row[1].length > 21 || row[0].length > 8)) return null;
  return Array.from({ length: Math.ceil(body.length / 2) }, (_, index) => [...body[index * 2], ...(body[index * 2 + 1] || ["", ""])]);
};
/** 그래프로 그린 표는 눕혀 두 줄로 줄인다 (쪽 끝에서 끊기지 않게) */
const laid = (rows) => (rows.length <= 7 && rows.every((row) => row.length === 2 && row[0].length <= 8) ? [0, 1].map((j) => rows.map((row) => row[j])) : null);
/** 이름과 숫자로 된 표면 막대그래프로 그릴 값 */
const chartOf = (rows) => {
  if (rows[0]?.length !== 2) return null;
  const body = rows.slice(1).filter(([name]) => !TOTAL.test(name));
  const values = body.map(([, value]) => numeric(value));
  if (body.length < 3 || body.length > 8 || values.some((value) => !Number.isFinite(value) || value < 0)) return null;
  return { type: "barh", labels: body.map(([name]) => name), series: [{ name: rows[0][1], values }], width_mm: 108, align: "center" };
};
const cellsOf = (rows, isHead, left = false) => {
  // 글이 긴 칸이 하나라도 있는 열은 모두 왼쪽에 맞춘다 (한 열에서 정렬이 섞이지 않게)
  const wide = rows[0].map((_, j) => left || rows.some((row, i) => !isHead(i, j) && (row[j] || "").length > 8));
  return rows.flatMap((row, i) =>
    row.map((_, j) => {
      const head = isHead(i, j);
      return { row: i + 1, col: j + 1, format: { size: 10, padding_mm: PADDING, vertical_align: "center", align: head || !wide[j] ? "center" : "left", border: { all: LINE }, ...(head ? { bold: true, background: PALE } : {}) } };
    }),
  );
};

/**
 * @param {(tool: string, args: object) => Promise<string>} call wedocs 도구를 부르고 답의 글을 받는다. 실패하면 던진다
 * @param {{ date: string }} options 제목 틀에 적을 날짜
 * @returns {Promise<boolean>} 서식을 입혔는지
 */
const dress = async (call, { date }) => {
  const work = plan(parseBlocks(await call("read_document", {})));
  if (!work) return false;
  const tableIn = (text) => Number(/표 (\d+)/.exec(text)?.[1]);
  const blockIn = (text) => Number(/블록 (\d+)/.exec(text)?.[1]);
  // 아래에서 위로 고쳐, 위쪽 블록 번호가 밀리지 않게 한다
  for (const [index, { head, title, body }] of [...work.sections.entries()].reverse()) {
    // 띠 제목이나 표 바로 아래 글은 붙어 보여 위를 조금 띄운다
    for (const [at, { number, table, text }] of body.entries()) {
      if (!table && text !== "(빈 문단)" && (!at || body[at - 1].table)) await call("format_paragraphs", { from: number, space_before: 7 });
    }
    for (const { number, table, rows } of body.filter((block) => block.table && block.rows.length).reverse()) {
      const pairs = folded(rows);
      if (pairs) {
        const made = tableIn(await call("insert_table", { after: number, rows: pairs, header: false, widths: [1, 2.3, 1, 2.3] }));
        await call("set_table_cells", { table: made, cells: cellsOf(pairs, (i, j) => j % 2 === 0, true) });
        await call("delete_blocks", { from: number });
        continue;
      }
      const chart = chartOf(rows);
      const flat = chart && laid(rows);
      if (flat) {
        const made = tableIn(await call("insert_table", { after: number, rows: flat, header: false }));
        await call("set_table_cells", { table: made, cells: cellsOf(flat, (i, j) => i === 0 || j === 0) });
        await call("delete_blocks", { from: number });
      } else await call("set_table_cells", { table, cells: cellsOf(rows, (i) => i === 0) });
      if (chart) await call("insert_chart", { ...chart, after: number - 1 });
    }
    const number = ROMAN[index];
    const answer = await call("insert_design", { kind: "heading", number, title, after: head.number });
    const made = tableIn(answer);
    await call("set_table_cells", { table: made, cells: [{ row: 1, col: 1, format: { background: PALE } }, { row: 1, col: 2, format: { border: { bottom: { type: "solid", width_mm: 0.5, color: NAVY } } } }] });
    await call("format_text", { find: number, block: blockIn(answer), color: NAVY });
    await call("delete_blocks", { from: head.number });
  }
  if (work.summary) {
    const { head, body } = work.summary.section;
    await call("delete_blocks", { from: head.number, to: body.at(-1).number });
  }
  if (work.numbers.length) {
    const block = blockIn(await call("insert_design", { kind: "numbers", items: work.numbers, after: 1 }));
    for (const { title } of work.numbers) await call("format_text", { find: title, block, color: NAVY });
  }
  if (work.summary) await call("insert_design", { kind: "summary", title: "요약", lines: work.summary.lines.map((line) => `- ${line}`), after: 1 });
  await call("insert_design", { kind: "title", title: work.title, note: date, after: 1 });
  await call("delete_blocks", { from: 1 });
  // 문서의 첫 문단은 지워도 빈 줄로 남는다. 빈 줄이 둘이면 하나를 걷는다
  const [top, next] = parseBlocks(await call("read_document", { to: 3 }));
  if ([top, next].every((block) => block?.text === "(빈 문단)")) await call("delete_blocks", { from: 2 });
  return true;
};

module.exports = { dress, plan, parseBlocks, folded, chartOf, laid, resultColumn };
