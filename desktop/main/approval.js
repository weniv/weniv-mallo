// 허락의 문: 화면에 보인 물음 하나에 대답 하나만 받는다. 허락은 그때 보인 행위와 대상에만, 한 번만 쓰인다.
//
// 말로도 단추로도 허락할 수 있다. 무슨 말이 허락인지는 spoken.js가 정한다. 거절은 어디서 오든 받는다.
const crypto = require("node:crypto");

/** 막 뜬 물음에 앞 물음을 누르던 손이 닿은 것은 허락으로 보지 않는다 */
const SETTLE_MS = 400;
const HANDS = new Set(["screen", "phone"]);
const markOf = (ask) => JSON.stringify([ask?.kind, ask?.title, ask?.reason, ask?.rows]);

/** @param {{ shown: () => object|null, now?: () => number, newId?: () => string }} options shown: 지금 화면에 보이는 물음 */
const createGate = ({ shown, now = Date.now, newId = () => crypto.randomUUID() }) => {
  let current = null;
  const close = (value) => {
    current = null;
    return value;
  };
  return {
    /** 물음을 연다. 짐작할 수 없는 일회용 번호를 붙여 돌려준다 */
    open(ask, ttl) {
      const own = { ...ask, rows: ask.rows.map((row) => Object.freeze({ ...row })), id: newId() };
      current = { id: own.id, mark: markOf(own), at: now(), until: now() + ttl };
      return own;
    },
    /** 물음을 다시 읽어 줄 때: 번호를 바꿔 앞서 누른 것을 못 쓰게 한다. 끝나는 때는 늦추지 않는다 */
    renew(ask) {
      if (!current || ask?.id !== current.id) return null;
      current.id = newId();
      current.at = now();
      return { ...ask, id: current.id };
    },
    /**
     * 대답을 받는다.
     * @returns {true|false|"always"|null} null: 이 물음의 대답이 아니거나 받을 수 없는 길이라 버렸다 (물음은 그대로 떠 있다)
     */
    take({ id, value, source }) {
      if (!current || typeof id !== "string" || id !== current.id) return null;
      if (value === false) return close(false);
      if (value !== true && value !== "always") return null;
      if (now() >= current.until) return close(false);
      if (!HANDS.has(source) && source !== "voice") return null;
      if (HANDS.has(source) && now() - current.at < SETTLE_MS) return null;
      // 허락하려는 것과 화면에 보이는 것이 달라졌으면 하지 않는다
      const seen = shown();
      if (seen?.id !== current.id || markOf(seen) !== current.mark) return close(false);
      return close(value);
    },
  };
};

module.exports = { createGate, SETTLE_MS };
