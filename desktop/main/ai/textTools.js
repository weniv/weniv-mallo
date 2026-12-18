// 도구를 건네줄 수 없는 AI(Codex·Claude Code)에게 글로 도구를 부르게 한다. 위키를 정리할 때 쓴다.
//   다른 AI의 createConversation과 같은 모양이라, 정리하는 쪽은 어느 AI인지 몰라도 된다.
//   이어 가는 대화를 남기지 않고 앞의 글을 매번 함께 보낸다 (사용자의 Codex·Claude Code 대화 목록을 어지럽히지 않는다).

const HOW = (tools) => `

[도구 쓰는 법]
도구는 아래 JSON으로만 부른다. JSON 하나만 답하고 앞뒤에 다른 글을 붙이지 않는다.
{"calls":[{"name":"도구 이름","args":{"값 이름":"값"}}]}
- 부를 것이 여럿이면 calls에 모두 담아 한 번에 부른다.
- 더 할 일이 없으면 {"done":"무엇을 했는지 한 문장"}으로 끝낸다.
도구:
${tools.map(({ name, description, parameters }) => `- ${name}: ${description} 값: ${Object.entries(parameters.properties).map(([key, value]) => `${key}${value.description ? `(${value.description})` : ""}`).join(", ")}`).join("\n")}`;

/** 답에서 JSON을 꺼낸다. 코드 칸에 넣었거나 앞뒤에 말을 붙여도 읽는다. 없으면 null */
const readAnswer = (text) => {
  const source = String(text || "");
  for (let at = source.indexOf("{"); at >= 0; at = source.indexOf("{", at + 1)) {
    for (let end = source.lastIndexOf("}"); end > at; end = source.lastIndexOf("}", end - 1)) {
      try {
        const value = JSON.parse(source.slice(at, end + 1));
        if (Array.isArray(value?.calls) || typeof value?.done === "string") return value;
        break;
      } catch { /* 더 짧게 잘라 본다 */ }
      if (source.length - end > 2000) break;
    }
    if (at > 2000) break;
  }
  return null;
};

/**
 * @param {{ run: (job: { text: string, instructions: string, signal?: AbortSignal }) => Promise<{ text: string }> }} options
 */
const createTextConversations = ({ run }) => ({ system, tools = [] }) => {
  const said = [];
  const instructions = tools.length ? system + HOW(tools) : system;
  let count = 0;
  const once = async (signal) => (await run({ text: said.join("\n\n"), instructions, signal })).text;
  return {
    addUser: (text) => said.push(text),
    addResults: (results) => said.push(`[도구의 답]\n${results.map(({ name, text, error }) => `- ${name}${error ? " (하지 못함)" : ""}: ${text}`).join("\n")}\n\n이어서 할 일이 있으면 같은 JSON으로 부르고, 없으면 done으로 끝낸다.`),
    async next({ signal } = {}) {
      let text = await once(signal);
      if (!tools.length) return { text, calls: [] };
      let answer = readAnswer(text);
      if (!answer) {
        said.push("[안내] 방금 답은 JSON이 아니어서 읽지 못했다. 정해진 JSON 하나로만 다시 답한다.");
        text = await once(signal);
        answer = readAnswer(text);
      }
      if (!answer) throw Object.assign(new Error("AI가 정해진 모양으로 답하지 않았어요. 다시 해 주세요."), { code: "SHAPE" });
      const calls = (answer.calls || []).filter((call) => call && typeof call.name === "string").map((call) => ({ id: `t${(count += 1)}`, name: call.name, args: call.args && typeof call.args === "object" ? call.args : {} }));
      said.push(`[네가 한 답]\n${JSON.stringify(answer)}`);
      return { text: answer.done || "", calls };
    },
  };
};

module.exports = { createTextConversations, readAnswer };
