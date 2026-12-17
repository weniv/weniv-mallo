// 마이크 소리를 조금씩(약 0.08초) 모아 넘긴다
class Recorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(Math.round(sampleRate * 0.08));
    this.at = 0;
  }
  process([input]) {
    const channel = input[0];
    if (channel) {
      for (const value of channel) {
        this.buffer[this.at++] = value;
        if (this.at === this.buffer.length) {
          this.port.postMessage(this.buffer.slice());
          this.at = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("recorder", Recorder);
