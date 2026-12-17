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

  /** 이 컴퓨터에 깔린 목소리로만 읽는다 (인터넷 목소리는 글을 밖으로 보낸다) */
  const speak = (text) => {
    const voices = speechSynthesis.getVoices().filter((voice) => voice.localService);
    const voice = voices.find((item) => item.lang.startsWith("ko"));
    if (!voice) return;
    speechSynthesis.cancel();
    const line = new SpeechSynthesisUtterance(text.slice(0, 500));
    line.voice = voice;
    line.lang = voice.lang;
    line.rate = 1.1;
    speechSynthesis.speak(line);
  };

  window.voice = { start, stop: () => active?.stop(), cancel: () => active?.cancel(), active: () => !!active, microphones, speak, hush: () => speechSynthesis.cancel() };
})();
