// 사용자가 마우스·키보드에서 손을 뗀 지 얼마나 됐는지. Windows는 앱이 넣은 입력도 사용자의 입력으로 세므로 그것은 뺀다.
const OWN = 1500; // 앱이 넣은 입력과 겹쳐 보이는 시간 (Windows가 초 단위로 알려 준다)

/** @param {{ systemIdle: () => number, now?: () => number }} options systemIdle: 마지막 입력 뒤로 지난 초 */
const createIdle = ({ systemIdle, now = Date.now }) => {
  let ownAt = -Infinity;
  let userAt = now();
  const look = () => {
    const last = now() - systemIdle() * 1000;
    if (last > ownAt + OWN) userAt = Math.max(userAt, last);
    return now() - userAt;
  };
  return {
    /** 사용자가 손을 뗀 지 지난 시간 (ms) */
    idle: look,
    /** 앱이 방금 입력을 넣었다 */
    own: () => { ownAt = now(); },
  };
};

module.exports = { createIdle };
