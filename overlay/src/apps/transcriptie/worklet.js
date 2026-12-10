// AudioWorklet that hands mono audio blocks to the page. It runs on the
// audio thread, so it keeps going when timers in a background tab are
// throttled. Blocks are batched to ~85 ms to keep message traffic low.
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(4096); this.n = 0; }
  process(inputs) {
    const input = inputs[0];
    if (input && input.length) {
      const ch0 = input[0];
      const chs = input.length;
      for (let i = 0; i < ch0.length; i++) {
        let v = ch0[i];
        for (let c = 1; c < chs; c++) v += input[c][i];
        this.buf[this.n++] = v / chs;
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('gc-capture', CaptureProcessor);
