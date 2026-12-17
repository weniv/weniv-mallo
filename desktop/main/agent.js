// 부탁 하나를 끝낼 때까지 AI에게 묻고 도구를 부르는 반복.
// 부탁마다 새 대화로 시작한다. 지난 부탁과 답만 앞에 넣고, 그때 읽은 화면 글은 다시 보내지 않는다.
const { TOOLS, SYSTEM, validate } = require("./tools");

const MAX_STEPS = 60;
const FULL = 160_000; // 한 부탁에서 읽은 글이 이만큼 쌓이면 여기까지를 메모로 줄인다
const IMAGE = 6000; // 그림 한 장을 글자 수로 친 값

const MEMO = "여기까지 읽은 화면이 많아 곧 앞의 내용을 지운다. 이어서 일하는 데 필요한 것을 모두 적어라: 지금까지 한 일(이미 보냈거나 저장한 것은 분명히), 알아낸 사실과 값(나중에 써야 할 글은 줄이지 말고), 만든 파일의 전체 경로, 남은 일. 도구는 부르지 말고 글로만 답한다.";

const today = (date = new Date()) => `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일 (${"일월화수목금토"[date.getDay()]}) ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

/**
 * 대화(conversation)는 어느 AI든 같은 모양이면 된다:
 *   addUser(text), addResults([{ id, name, text, image, error }]), next({ signal, onText, plain }) → { text, calls: [{ id, name, args, error? }] }
 *   plain이면 도구를 부르지 않고 글로만 답한다
 * @param {{ desk: object, createConversation: (options: { system: string, tools: object[], history: { user: string, ai: string }[] }) => object, recall?: () => { history: { user: string, ai: string }[], index: string }, onEvent?: (event: object) => void, maxSteps?: number, full?: number }} options
 */
const createAgent = ({ desk, createConversation, recall = () => ({ history: [], index: "" }), onEvent = () => {}, maxSteps = MAX_STEPS, full = FULL }) => {
  const finish = (text, steps) => {
    onEvent({ type: "done", text });
    return { text, steps };
  };

  return {
    async run(request, signal) {
      const { history, index } = recall();
      const open = (more = "") => {
        const conversation = createConversation({ system: SYSTEM, tools: TOOLS, history });
        conversation.addUser(`(지금 ${today()})${index ? `\n[위키 목차. 필요한 쪽만 read_wiki로 읽는다]\n${index}\n[부탁]` : ""}\n${request}${more}`);
        return conversation;
      };
      let own = open();
      let size = 0;
      desk.reset();
      desk.begin(signal);
      let refused = 0;
      const ask = async (options) => {
        const answer = await own.next({ signal, ...options });
        if (signal?.aborted) throw Object.assign(new Error("사용자가 멈췄어요."), { code: "STOPPED" });
        return answer;
      };
      for (let step = 0; step < maxSteps; step += 1) {
        if (size > full && !refused) {
          onEvent({ type: "memo" });
          own.addUser(MEMO);
          const memo = (await ask({ plain: true })).text.trim();
          if (memo) {
            own = open(`\n\n[이 부탁으로 여기까지 한 일. 네가 적어 둔 메모다]\n${memo}\n\n이미 한 일은 되풀이하지 말고 남은 일을 이어서 한다. 화면은 look으로 다시 읽는다.`);
            desk.forget();
          } else own.addUser("이어서 하세요.");
          size = memo.length;
        }
        onEvent({ type: "thinking" });
        const answer = await ask({ onText: (text) => onEvent({ type: "delta", text }) });
        if (!answer.calls.length) return finish(answer.text || "끝났어요.", step);
        if (answer.text) onEvent({ type: "note", text: answer.text });
        const results = [];
        for (const call of answer.calls) {
          const wrong = call.error || validate(call.name, call.args);
          let result;
          if (wrong) result = { text: wrong, error: true };
          // 거절한 뒤에는 이 부탁에서 더 움직이지 않는다
          else if (refused) result = { text: "사용자가 앞의 일을 거절해서 더 하지 않아요. 짧게 말하고 끝내세요." };
          else result = await desk.call(call.name, call.args);
          if (result.refused) refused = 1;
          size += String(result.text || "").length + (result.image ? IMAGE : 0) + JSON.stringify(call.args || {}).length;
          results.push({ id: call.id, name: call.name, text: result.text, image: result.image || null, error: !!result.error });
        }
        own.addResults(results);
        if (refused && (refused += 1) > 3) return finish("거절하셔서 여기서 멈췄어요.", step);
      }
      return finish("너무 오래 걸려서 멈췄어요. 부탁을 나눠서 다시 말해 주세요.", maxSteps);
    },
  };
};

module.exports = { createAgent, today };
