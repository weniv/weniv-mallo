// 부탁 하나를 끝낼 때까지 AI에게 묻고 도구를 부르는 반복.
const { TOOLS, SYSTEM, validate } = require("./tools");

const MAX_STEPS = 60;

/**
 * 대화(conversation)는 어느 AI든 같은 모양이면 된다:
 *   addUser(text), addResults([{ id, name, text, image, error }]), next({ signal, onText }) → { text, calls: [{ id, name, args, error? }] }
 * @param {{ desk: object, createConversation: (options: { system: string, tools: object[] }) => object, onEvent?: (event: object) => void, maxSteps?: number }} options
 */
const createAgent = ({ desk, createConversation, onEvent = () => {}, maxSteps = MAX_STEPS }) => {
  let conversation = null;

  const finish = (text, steps) => {
    onEvent({ type: "done", text });
    return { text, steps };
  };

  return {
    async run(request, signal) {
      if (!conversation) {
        conversation = createConversation({ system: SYSTEM, tools: TOOLS });
        desk.reset();
      }
      const own = conversation;
      desk.begin(signal);
      own.addUser(request);
      let refused = 0;
      try {
        for (let step = 0; step < maxSteps; step += 1) {
          onEvent({ type: "thinking" });
          const answer = await own.next({ signal, onText: (text) => onEvent({ type: "delta", text }) });
          if (signal?.aborted) throw Object.assign(new Error("사용자가 멈췄어요."), { code: "STOPPED" });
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
            results.push({ id: call.id, name: call.name, text: result.text, image: result.image || null, error: !!result.error });
          }
          own.addResults(results);
          if (refused && (refused += 1) > 3) {
            conversation = null;
            return finish("거절하셔서 여기서 멈췄어요.", step);
          }
        }
        conversation = null;
        return finish("너무 오래 걸려서 멈췄어요. 부탁을 나눠서 다시 말해 주세요.", maxSteps);
      } catch (error) {
        // 부탁과 답이 짝이 맞지 않는 대화는 이어 쓸 수 없다
        conversation = null;
        throw error;
      }
    },
    newConversation() {
      conversation = null;
    },
  };
};

module.exports = { createAgent };
