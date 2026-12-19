// 대화 창에 보이는 줄. 화면에 보내는 state에 늘 통째로 실려 가므로 개수를 묶어 둔다 (한 주제를 오래 이어 가도 화면·통신이 커지지 않게).
const MAX_MESSAGES = 200;

/** 줄을 더하고, 넘치면 오래된 것부터 뗀다. 더한 줄을 돌려준다 */
const addMessage = (list, message, max = MAX_MESSAGES) => {
  list.push(message);
  while (list.length > max) list.shift();
  return message;
};

module.exports = { addMessage, MAX_MESSAGES };
