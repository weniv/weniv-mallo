// 말로만 쓰기: 알아들은 말을 받아 무엇을 할지 정한다. 소리를 모으는 일은 화면(renderer/voice.js)이, 글로 바꾸는 일은 stt.js가 한다.
//
// 자는 중에는 "말로야"라고 불러야만 깬다. 깨면 듣다가, 말이 끝나고 잠깐 조용하면 일을 시작한다.
// 일하는 중에는 "멈춰"와 더 하는 말을, 묻는 중에는 대답을 듣는다. 한동안 말이 없으면 다시 잔다.
const { answerOf, wordFor, callOf, isStop, isSleep, isWhole, questionOf, portion, wantOf, statusLine } = require("./spoken");

const AWAKE_MS = 45_000; // 마지막 말이나 답 뒤로 이만큼 조용하면 잔다
/** 말이 멎고 시작하기까지 (소리를 모으는 쪽이 이미 0.7초를 기다린 뒤다). 다 한 말 같으면 짧게, 이어질 말 같으면 길게 */
const WHOLE_MS = 1300;
const PART_MS = 3500;
/** 말로 시킨 일이 길어지면 지금 무엇을 하는지 알린다: 처음과, 그 뒤로 */
const FIRST_NEWS_MS = 20_000;
const NEWS_MS = 60_000;
/** 물음에 대답이 없으면 한 번 더 알려 준다 */
const NUDGE_MS = 20_000;

/**
 * @param {{
 *   context: () => { on: boolean, busy: boolean, guest: boolean, ask: object|null, askAt: number, work?: { step: string, at: number } },
 *   run: (text: string) => void, note: (text: string) => void, stop: () => void, answer: (id: number, value: any) => void,
 *   speak: (text: string) => void, view?: (want: string) => void, renew?: (ask: object) => object|null, changed: () => void, now?: () => number
 * }} options view: 대화를 펴고 접거나 글씨를 키운다. renew: 물음을 다시 읽기 전에 번호를 바꿔 앞서 누른 허락을 못 쓰게 한다. on: 말로만 쓰기를 켰는지. 꺼 두어도 말로 시킨 일의 물음에는 말로 대답할 수 있다
 */
const createEars = ({ context, run, note, stop, answer, speak, view = () => {}, renew = (ask) => ask, changed, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) => {
  let awake = false;
  let pending = "";
  let commit = null;
  let nap = null;
  let hinted = 0; // 어떻게 대답하는지 이미 알려 준 물음
  let talking = false; // 사용자가 말하는 중
  let voicing = false; // 앱이 소리 내어 말하는 중
  let told = { now: "", later: "" }; // 마지막에 읽은 답과, 아직 읽지 않은 나머지
  let news = null;
  let nudge = null;
  let newsStep = "";

  /** 답을 읽을 만큼만 읽는다. 무엇을 더 할지 되묻지 않는다 ("계속 읽어 줘"라고 하면 이어서 읽는다) */
  const read = (text) => {
    told = portion(text);
    if (told.now) speak(told.later ? `${told.now} 나머지는 대화 창에 있어요.` : told.now);
  };
  /** 말로 시킨 일이 오래 걸리면 화면을 보지 않아도 알게 소리로 알린다 */
  const tellNews = (wait) => {
    clearTimer(news);
    news = setTimer(() => {
      const { on, busy, guest, ask, work } = context();
      if (!on || !busy || guest) return;
      if (!ask && !talking && !voicing) {
        const line = statusLine(work, now());
        speak(work?.step && work.step === newsStep ? "조금 더 걸려요." : `아직 하고 있어요. ${line}`);
        newsStep = work?.step || "";
      }
      tellNews(NEWS_MS);
    }, wait);
  };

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
      else {
        speak("네, 잠시만요.");
        newsStep = "";
        run(text);
        tellNews(FIRST_NEWS_MS);
      }
    }, isWhole(pending) ? WHOLE_MS : PART_MS);
  };

  const howTo = (ask) => `${wordFor(ask.kind)}, 또는 하지 마 라고 말해 주세요.`;
  const reply = (ask, text) => {
    const said = answerOf(text, { kind: ask.kind, always: !!ask.always, runs: !!ask.runs });
    if (said) clearTimer(nudge);
    if (said === "yes" || said === "always") answer(ask.id, said === "always" ? "always" : true);
    else if (said === "no") {
      answer(ask.id, false);
      // "아니, 그거 말고 194번 폴더 열어 줘"처럼 이어 한 말은 하던 일에 알린다
      if (text.replace(/\s/g, "").length > 10) note(text);
    } else if (isStop(text)) stop();
    else if (said === "again") {
      const fresh = renew(ask) || ask;
      hinted = fresh.id;
      speak(questionOf(fresh));
    } else if (hinted !== ask.id) {
      hinted = ask.id;
      speak(`${said === "careful" ? "확실히 말해 주세요. " : ""}${howTo(ask)}`);
    }
  };
  /** 일을 시키는 말이 아니라 mallo에게 바로 하는 말이면 하고 true */
  const serve = (text) => {
    const want = wantOf(text);
    if (!want) return false;
    const { busy, work } = context();
    if (want === "status" || (busy && want === "again")) {
      if (!busy) return false; // "다 했어?"는 앞의 일을 묻는 말일 수 있어 AI가 답한다
      speak(statusLine(work, now()));
    } else if (want === "again") {
      if (!told.now) return false;
      speak(told.now);
    } else if (want === "more") {
      if (!told.later) return false;
      read(told.later);
    } else view(want);
    return true;
  };

  return {
    wake,
    sleep,
    /** 단축키나 마이크 단추: 자고 있으면 깨우고, 듣고 있으면 재운다 */
    toggle: () => (awake ? sleep() : wake()),
    status: () => ({ awake, pending, voicing }),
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
          if (!serve(after)) note(after);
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
      if (!pending && serve(after)) return;
      pending = [pending, after].filter(Boolean).join(" ").slice(0, 4000);
      arm();
      changed();
    },
    /** 허락을 묻는 창이 떴다 */
    asked(ask) {
      drop();
      if (context().on) wake();
      speak(questionOf(ask));
      clearTimer(nudge);
      nudge = setTimer(() => {
        if (context().ask?.id !== ask.id || talking || hinted === ask.id) return;
        hinted = ask.id;
        speak(`대답을 기다리고 있어요. ${howTo(ask)}`);
      }, NUDGE_MS);
    },
    /** 일이 끝났다. 답을 읽고 이어서 듣는다 */
    finished(text) {
      clearTimer(news);
      if (!context().on) return;
      wake();
      read(text);
    },
    close() {
      for (const timer of [nap, news, nudge]) clearTimer(timer);
      drop();
      awake = false;
    },
  };
};

module.exports = { createEars, AWAKE_MS, WHOLE_MS, PART_MS, FIRST_NEWS_MS, NEWS_MS, NUDGE_MS };
