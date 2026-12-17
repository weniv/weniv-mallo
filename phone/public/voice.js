// 마이크: 듣는 동안 소리를 16kHz로 줄여 조금씩 넘긴다. 잠깐 조용한 것으로는 멈추지 않는다.
// 소리를 글로 바꾸는 일은 내 컴퓨터가 한다. 휴대폰 회사의 음성 인식은 쓰지 않는다.
(() => {
  const RATE = 16000;
  const PART = RATE / 2; // 0.5초씩 보낸다
  const QUIET_END = 10000; // 이만큼 조용하면 마이크를 끈다 (글은 남고, 부탁으로 보내지 않는다)
  const QUIET_START = 7000;
  const LONGEST = 60000;
  let active = null;

  /** 어느 빠르기의 소리든 16kHz 16비트로 줄인다 (사이의 값을 평균) */
  const createShrink = (from) => {
    const ratio = from / RATE;
    let sum = 0;
    let count = 0;
    let next = ratio;
    let at = 0;
    return (input) => {
      const out = [];
      for (const value of input) {
        sum += value;
        count += 1;
        at += 1;
        if (at >= next) {
          out.push(Math.max(-1, Math.min(1, sum / count)) * 32767);
          sum = 0;
          count = 0;
          next += ratio;
        }
      }
      at -= input.length;
      next -= input.length;
      return Int16Array.from(out);
    };
  };

  /** 누른 바로 그때 불러야 한다 (휴대폰 브라우저는 누른 때만 소리를 켜 준다) */
  const start = async ({ onLevel, onPart, onEnd }) => {
    if (active) return;
    const own = { stop: () => { own.stopped = true; }, cancel: () => { own.stopped = true; } };
    active = own;
    const context = new AudioContext();
    let stream = null;
    const close = () => {
      stream?.getTracks().forEach((track) => track.stop());
      context.close();
      if (active === own) active = null;
    };
    try {
      context.resume();
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true } });
      await context.audioWorklet.addModule("/recorder.js");
    } catch (error) {
      close();
      throw error;
    }
    if (own.stopped) {
      close();
      onEnd(false);
      return;
    }
    const node = new AudioWorkletNode(context, "recorder");
    const shrink = createShrink(context.sampleRate);
    let waiting = [];
    let size = 0;
    let total = 0;
    let quiet = 0;
    let spoken = 0;
    const floors = [];
    const flush = () => {
      const part = new Int16Array(size);
      let at = 0;
      for (const piece of waiting) {
        part.set(piece, at);
        at += piece.length;
      }
      waiting = [];
      size = 0;
      if (part.length) onPart(new Uint8Array(part.buffer));
    };
    const finish = (heard, quietly = false) => {
      node.port.onmessage = null;
      if (heard) flush();
      close();
      onEnd(heard, quietly);
    };
    own.cancel = () => finish(false);
    own.stop = () => finish(total > RATE * 0.3);
    node.port.onmessage = ({ data }) => {
      const part = shrink(data);
      const ms = (part.length / RATE) * 1000;
      waiting.push(part);
      size += part.length;
      total += part.length;
      let sum = 0;
      for (const value of data) sum += value * value;
      const level = Math.sqrt(sum / data.length);
      floors.push(level);
      if (floors.length * ms > 3000) floors.shift();
      const floor = [...floors].sort((a, b) => a - b)[Math.floor(floors.length * 0.1)];
      const loud = level > Math.max(0.012, floor * 2);
      if (loud) spoken += ms;
      quiet = loud ? 0 : quiet + ms;
      onLevel(Math.min(1, level * 8));
      if (size >= PART) flush();
      const elapsed = (total / RATE) * 1000;
      if (spoken > 200 && quiet > QUIET_END) finish(true);
      else if (spoken <= 200 && elapsed > QUIET_START) finish(false, true);
      else if (elapsed > LONGEST) finish(true);
    };
    context.createMediaStreamSource(stream).connect(node);
  };

  globalThis.voice = { start, createShrink, stop: () => active?.stop(), cancel: () => active?.cancel(), active: () => !!active };
})();
