// 말로만 쓰기: 알아들은 말을 받아 무엇을 할지 정한다. 소리를 모으는 일은 화면(renderer/voice.js)이, 글로 바꾸는 일은 stt.js가 한다.
//
// 자는 중에는 "말로야"라고 불러야만 깬다. 깨면 듣다가, 말이 끝나고 잠깐 조용하면 일을 시작한다.
// 일하는 중에는 "멈춰"와 더 하는 말을, 묻는 중에는 대답을 듣는다. 한동안 말이 없으면 다시 잔다.
const { answerOf, wordFor, callOf, isStop, isSleep, isWhole, questionOf, briefly } = require("./spoken");

const AWAKE_MS = 45_000; // 마지막 말이나 답 뒤로 이만큼 조용하면 잔다
/** 말이 멎고 시작하기까지 (소리를 모으는 쪽이 이미 0.7초를 기다린 뒤다). 다 한 말 같으면 짧게, 이어질 말 같으면 길게 */
const WHOLE_MS = 1300;
const PART_MS = 3500;

/**
 * @param {{
 *   context: () => { on: boolean, busy: boolean, guest: boolean, ask: object|null, askAt: number },
 *   run: (text: string) => void, note: (text: string) => void, stop: () => void, answer: (id: number, value: any) => void,
 *   speak: (text: string) => void, changed: () => void, now?: () => number
 * }} options on: 말로만 쓰기를 켰는지. 꺼 두어도 말로 시킨 일의 물음에는 말로 대답할 수 있다
 */
const createEars = ({ context, run, note, stop, answer, speak, changed, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) => {
  let awake = false;
  let pending = "";
  let commit = null;
  let nap = null;
  let hinted = 0; // 어떻게 대답하는지 이미 알려 준 물음
  let talking = false; // 사용자가 말하는 중
  let voicing = false; // 앱이 소리 내어 말하는 중

  const rest = () => {
    clearTimer(nap);
    if (!awake) return;
    nap = setTimer(() => {
      // 오래 걸리는 일을 하는 동안에는 잔다. 옆 사람과 하는 말을 더 시키는 말로 듣지 않게 (멈추기와 물음의 대답은 자는 중에도 듣는다)
      if (context().ask || pending || talking || voicing) return rest();
      sleep();
    }, AWAKE_MS);
  };
  const drop = () => {
    clearTimer(commit);
    commit = null;
    pending = "";
  };
  const wake = () => {
    awake = true;
    rest();
    changed();
  };
  const sleep = () => {
    awake = false;
    clearTimer(nap);
    drop();
    changed();
  };
  const arm = () => {
    clearTimer(commit);
    commit = null;
    if (!pending || talking) return;
    commit = setTimer(() => {
      const text = pending;
      drop();
      rest();
      changed();
      // 기다리는 사이에 다른 일이 시작됐으면 하던 일에 보탠다
      if (context().busy) note(text);
      else run(text);
    }, isWhole(pending) ? WHOLE_MS : PART_MS);
  };

  const reply = (ask, text) => {
    const said = answerOf(text, { kind: ask.kind, always: !!ask.always });
    if (said === "yes") answer(ask.id, true);
    else if (said === "always") answer(ask.id, "always");
    else if (said === "no") {
      answer(ask.id, false);
      // "아니, 그거 말고 194번 폴더 열어 줘"처럼 이어 한 말은 하던 일에 알린다
      if (text.replace(/\s/g, "").length > 10) note(text);
    } else if (isStop(text)) stop();
    else if (hinted !== ask.id) {
      hinted = ask.id;
      speak(said === "careful" ? `중요한 일이라 확실히 말해 주세요. ${wordFor(ask.kind)}, 또는 하지 마.` : `${wordFor(ask.kind)}, 또는 하지 마 라고 말해 주세요.`);
    }
  };

  return {
    wake,
    sleep,
    /** 단축키나 마이크 단추: 자고 있으면 깨우고, 듣고 있으면 재운다 */
    toggle: () => (awake ? sleep() : wake()),
    status: () => ({ awake, pending }),
    /** 말소리가 시작되거나 멎었다. 말하는 동안에는 시작하지 않는다 */
    talking(active) {
      talking = active;
      if (active) {
        clearTimer(commit);
        commit = null;
      }
    },
    /** 앱이 소리 내어 말하기 시작하거나 끝냈다 */
    voicing(active) {
      voicing = active;
      if (!active) rest();
    },
    /** 알아들은 말 한 토막. began: 그 말을 시작한 때 */
    heard(text, began) {
      const words = String(text || "").trim();
      const { on, busy, guest, ask, askAt } = context();
      if (!words) return arm();
      if (ask) {
        // 묻기 전에 시작한 말은 이 물음의 대답이 아니다
        if (began < askAt) return;
        rest();
        return reply(ask, callOf(words).called ? callOf(words).rest || words : words);
      }
      if (!on) return;
      const { called, rest: after } = callOf(words);
      if (busy) {
        if (isStop(words)) {
          drop();
          stop();
          speak("멈췄어요.");
        } else if ((awake || called) && after && !guest) {
          if (!awake) wake();
          rest();
          note(after);
        }
        return;
      }
      if (!awake && !called) return;
      if (!awake) wake();
      rest();
      if (!after) {
        speak("네, 말씀하세요.");
        return;
      }
      if (isSleep(words)) {
        sleep();
        speak("네, 필요하면 말로야 하고 불러 주세요.");
        return;
      }
      if (isStop(words) || /^(취소|아니야?|아냐)[.!\s]*$/.test(after)) {
        drop();
        return changed();
      }
      pending = [pending, after].filter(Boolean).join(" ").slice(0, 4000);
      arm();
      changed();
    },
    /** 허락을 묻는 창이 떴다 */
    asked(ask) {
      drop();
      if (context().on) wake();
      speak(questionOf(ask));
    },
    /** 일이 끝났다. 답을 읽고 이어서 듣는다 */
    finished(text) {
      if (!context().on) return;
      wake();
      speak(briefly(text));
    },
    close() {
      clearTimer(nap);
      drop();
      awake = false;
    },
  };
};

module.exports = { createEars, AWAKE_MS, WHOLE_MS, PART_MS };
