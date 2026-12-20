// 마이크: 듣는 동안 소리를 모은다. 숨을 고르거나 생각하느라 잠깐 조용한 것으로는 멈추지 않는다. 소리는 앱 본체로만 넘긴다.
(() => {
  const RATE = 16000;
  const QUIET_END = 10000; // 말한 뒤 이만큼 조용하면 마이크를 끈다 (글은 남고, 일은 시작하지 않는다)
  const QUIET_START = 7000; // 처음부터 이만큼 조용하면 그만둔다
  const LONGEST = 120000;
  let active = null;

  const toPcm = (chunks) => {
    const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const pcm = new Int16Array(length);
    let at = 0;
    for (const chunk of chunks) for (const value of chunk) pcm[at++] = Math.max(-1, Math.min(1, value)) * 32767;
    return pcm.buffer;
  };

  /** @param {{ deviceId?: string, onLevel: (value: number) => void, onLive: (pcm: ArrayBuffer) => Promise<void>, onEnd: (pcm: ArrayBuffer | null, lastLoud: number) => void }} options */
  const start = async ({ deviceId, onLevel, onLive, onEnd }) => {
    if (active) return;
    const own = { stopped: false, stop: () => { own.stopped = true; }, cancel: () => { own.stopped = true; } };
    active = own;
    let stream = null;
    let context = null;
    const close = () => {
      stream?.getTracks().forEach((track) => track.stop());
      context?.close();
      if (active === own) active = null;
    };
    try {
      const audio = { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true };
      const open = (extra) => navigator.mediaDevices.getUserMedia({ audio: { ...audio, ...extra } });
      // 고른 마이크가 빠져 있으면 기본 마이크로
      stream = deviceId ? await open({ deviceId: { exact: deviceId } }).catch(() => open({})) : await open({});
      context = new AudioContext({ sampleRate: RATE });
      await context.audioWorklet.addModule("recorder.js");
    } catch (error) {
      close();
      throw error;
    }
    if (own.stopped) {
      close();
      onEnd(null);
      return;
    }
    const node = new AudioWorkletNode(context, "recorder");
    const chunks = [];
    let total = 0;
    let quiet = 0;
    let spoken = 0;
    const floors = []; // 요즘 3초의 크기. 가장 조용한 쪽이 방의 소음이다
    let lastLoud = 0; // 마지막 말소리의 자리
    let sent = 0; // 미리 글로 바꿔 본 데까지의 자리
    let busy = false;
    const finish = (pcm) => {
      node.port.onmessage = null;
      close();
      onEnd(pcm, lastLoud);
    };
    own.cancel = () => finish(null);
    own.stop = () => finish(total > RATE * 0.3 ? toPcm(chunks) : null);
    node.port.onmessage = ({ data }) => {
      chunks.push(data);
      const ms = (data.length / RATE) * 1000;
      total += data.length;
      let sum = 0;
      for (const value of data) sum += value * value;
      const level = Math.sqrt(sum / data.length);
      // 방의 소음 크기에 맞춰 말소리를 가린다. 브라우저의 소음 지우기는 첫 낱말까지 지울 때가 있어 쓰지 않는다
      floors.push(level);
      if (floors.length * ms > 3000) floors.shift();
      const floor = [...floors].sort((a, b) => a - b)[Math.floor(floors.length * 0.1)];
      const loud = level > Math.max(0.012, floor * 2);
      if (loud) {
        spoken += ms;
        lastLoud = total;
      }
      quiet = loud ? 0 : quiet + ms;
      onLevel(Math.min(1, level * 8));
      // 말하는 동안 지금까지의 소리를 거듭 글로 바꿔 보여 준다. 앞의 것이 끝나야 다음 것을 한다
      if (!busy && spoken > 200 && total - sent > RATE * 0.3 && sent < lastLoud + RATE * 0.25) {
        busy = true;
        sent = total;
        onLive(toPcm(chunks)).finally(() => { busy = false; });
      }
      const elapsed = (total / RATE) * 1000;
      if (spoken > 200 && quiet > QUIET_END) finish(toPcm(chunks));
      else if (spoken <= 200 && elapsed > QUIET_START) finish(null);
      else if (elapsed > LONGEST) finish(toPcm(chunks));
    };
    context.createMediaStreamSource(stream).connect(node);
  };

  const microphones = async () => (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === "audioinput" && device.deviceId !== "default" && device.deviceId !== "communications");

  // ── 이어 듣기 (말로만 쓰기) ──
  const SEGMENT_QUIET = 700; // 이만큼 조용하면 한 토막으로 넘긴다
  const SEGMENT_LONGEST = 30_000;
  const BEFORE = 5; // 말소리를 알아채기 전의 조각도 함께 넘긴다 (0.4초). 첫 낱말이 잘리지 않게
  let ears = null;
  let muteUntil = 0;
  let speaking = 0; // 앱이 소리 내어 말하는 중. 그 소리를 사용자의 말로 듣지 않는다
  /** @param {{ deviceId?: string, onLevel: (value: number) => void, onTalking: (active: boolean) => void, onSegment: (pcm: ArrayBuffer, began: number) => void }} options */
  const listenOn = async ({ deviceId, onLevel, onTalking, onSegment }) => {
    listenOff();
    const own = { close: () => {} };
    ears = own;
    const audio = { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true };
    const open = (extra) => navigator.mediaDevices.getUserMedia({ audio: { ...audio, ...extra } });
    const stream = deviceId ? await open({ deviceId: { exact: deviceId } }).catch(() => open({})) : await open({});
    const context = new AudioContext({ sampleRate: RATE });
    own.close = () => {
      stream.getTracks().forEach((track) => track.stop());
      context.close();
    };
    try {
      await context.audioWorklet.addModule("recorder.js");
    } catch (error) {
      own.close();
      throw error;
    }
    // 여는 사이에 닫으라고 했다
    if (ears !== own) return own.close();
    const node = new AudioWorkletNode(context, "recorder");
    const floors = [];
    let chunks = [];
    let recent = [];
    let loudRun = 0;
    let quiet = 0;
    let began = 0;
    const reset = () => {
      if (began) onTalking(false);
      chunks = [];
      recent = [];
      loudRun = 0;
      quiet = 0;
      began = 0;
    };
    own.reset = reset;
    const oldClose = own.close;
    own.close = () => {
      node.port.onmessage = null;
      reset();
      oldClose();
    };
    stream.getTracks()[0].addEventListener("ended", () => own.onLost?.());
    node.port.onmessage = ({ data }) => {
      if (speaking || Date.now() < muteUntil) {
        const cut = began;
        if (began || recent.length) reset();
        if (cut) onSegment(new ArrayBuffer(0), 0); // 하던 말이 끊겼다. 앞에 알아들은 말은 이어서 처리하게 한다
        onLevel(0);
        return;
      }
      const ms = (data.length / RATE) * 1000;
      let sum = 0;
      for (const value of data) sum += value * value;
      const level = Math.sqrt(sum / data.length);
      floors.push(level);
      if (floors.length * ms > 3000) floors.shift();
      const floor = [...floors].sort((a, b) => a - b)[Math.floor(floors.length * 0.1)];
      const loud = level > Math.max(0.012, floor * 2);
      onLevel(Math.min(1, level * 8));
      if (!began) {
        recent.push(data);
        if (recent.length > BEFORE) recent.shift();
        loudRun = loud ? loudRun + 1 : 0;
        // 자판 소리 같은 짧은 소리 하나로는 시작하지 않는다
        if (loudRun < 2) return;
        chunks = recent;
        recent = [];
        began = Date.now() - chunks.length * ms;
        quiet = 0;
        onTalking(true);
        return;
      }
      chunks.push(data);
      quiet = loud ? 0 : quiet + ms;
      if (quiet < SEGMENT_QUIET && chunks.length * ms < SEGMENT_LONGEST) return;
      const pcm = toPcm(chunks);
      const at = began;
      reset();
      onSegment(pcm, at);
    };
    context.createMediaStreamSource(stream).connect(node);
    return own;
  };
  const listenOff = () => {
    const old = ears;
    ears = null;
    old?.close();
  };

  /** 이 컴퓨터에 깔린 목소리로만 읽는다 (인터넷 목소리는 글을 밖으로 보낸다). 다 읽거나 그만두면 done을 한 번 부른다 */
  const speak = (text, done = () => {}) => {
    const voices = speechSynthesis.getVoices().filter((voice) => voice.localService);
    const voice = voices.find((item) => item.lang.startsWith("ko"));
    if (!voice) return done();
    speechSynthesis.cancel();
    const line = new SpeechSynthesisUtterance(text.slice(0, 500));
    line.voice = voice;
    line.lang = voice.lang;
    line.rate = 1.1;
    speaking += 1;
    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      clearTimeout(guard);
      speaking -= 1;
      muteUntil = Date.now() + 250; // 방에 남은 울림
      done();
    };
    line.onend = finish;
    line.onerror = finish;
    // 끝났다는 알림이 오지 않는 컴퓨터에서 귀가 닫힌 채로 남지 않게
    const guard = setTimeout(finish, 5000 + line.text.length * 300);
    speechSynthesis.speak(line);
  };

  window.voice = { listenOn, listenOff, start, stop: () => active?.stop(), cancel: () => active?.cancel(), active: () => !!active, microphones, speak, speaking: () => speaking > 0, hush: () => speechSynthesis.cancel() };
})();
