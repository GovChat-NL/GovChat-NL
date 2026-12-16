// Live recording in the browser: microphone, or a meeting (shared tab or
// screen audio mixed with the microphone). Produces WAV chunks through the
// Chunker and survives what laptops and phones do when idle:
//
// - Screen lock / sleep: a Screen Wake Lock keeps the screen on while
//   recording (Chrome, Edge, Safari 16.4+), re-acquired when the page is
//   visible again, because the browser drops it when the tab is hidden.
// - Locked iPhone or closed laptop lid: the audio stops anyway. The track
//   goes "muted"/"ended" or the AudioContext is "interrupted"/"suspended".
//   We detect it (events plus a wall-clock-versus-audio check), close the
//   current chunk, record the gap on the timeline and resume as soon as the
//   page is back: resume the AudioContext, or ask for the microphone again
//   when the track has ended.
// - Background tab on a laptop: capture continues (the AudioWorklet is not
//   throttled), so nothing is lost.
import { Chunker, Resampler, GapDetector, encodeWav } from "./chunker.js";

export function meetingCaptureSupported() {
  return Boolean(navigator.mediaDevices?.getDisplayMedia) && !/iPhone|iPad|Android/i.test(navigator.userAgent);
}
export function wakeLockSupported() { return "wakeLock" in navigator; }

export async function listMicrophones() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter(d => d.kind === "audioinput").map((d, i) => ({ id: d.deviceId, label: d.label || `Microfoon ${i + 1}` }));
}

const MIC_CONSTRAINTS = deviceId => ({
  audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
});

export class Recorder extends EventTarget {
  constructor({ source = "mic", deviceId = "", workletUrl, chunker = {} } = {}) {
    super();
    this.source = source; this.deviceId = deviceId; this.workletUrl = workletUrl;
    this.chunkerOptions = chunker;
    this.state = "idle"; // idle | recording | paused | interrupted | stopped
    this.wakeLock = null;
    this.streams = [];
    this.gapMs = 0;
    this.interruptions = [];
    this._onVisibility = () => this.onVisibility();
    this._onPageHide = () => this.interrupt("pagehide");
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  get previewTrack() { return this.mixDest?.stream.getAudioTracks()[0] || null; }
  get elapsedMs() { return this.chunker ? this.chunker.timelineMs : 0; }
  get level() { return this.chunker ? this.chunker.level : 0; }

  async start() {
    this.chunker = new Chunker({ ...this.chunkerOptions, onChunk: c => this.onChunk(c) });
    this.gaps = new GapDetector();
    await this.openStreams();
    await this.openAudio();
    this.state = "recording";
    document.addEventListener("visibilitychange", this._onVisibility);
    window.addEventListener("pagehide", this._onPageHide);
    this.watchdog = setInterval(() => this.checkGap(), 2000);
    await this.requestWakeLock();
    this.emit("state", { state: this.state });
  }

  async openStreams() {
    this.streams.forEach(s => s.getTracks().forEach(t => t.stop()));
    this.streams = [];
    if (this.source === "meeting") {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
        systemAudio: "include", selfBrowserSurface: "exclude", surfaceSwitching: "include",
      });
      if (!display.getAudioTracks().length) {
        display.getTracks().forEach(t => t.stop());
        const err = new Error("NO_DISPLAY_AUDIO"); err.code = "NO_DISPLAY_AUDIO"; throw err;
      }
      // The video is not needed, but stopping it would end the share in
      // some browsers; it is simply not used.
      this.streams.push(display);
      display.getTracks().forEach(t => t.addEventListener("ended", () => this.stop("share-ended")));
      try { this.streams.push(await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS(this.deviceId))); }
      catch { this.emit("warning", { code: "NO_MIC_IN_MEETING" }); }
    } else {
      this.streams.push(await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS(this.deviceId)));
    }
    for (const s of this.streams) for (const t of s.getAudioTracks()) {
      t.addEventListener("mute", () => this.interrupt("track-muted"));
      t.addEventListener("unmute", () => this.resumeAfterInterrupt());
      t.addEventListener("ended", () => {
        if (this.state !== "recording" || this.source !== "mic") return;
        this.interrupt("track-ended");
        if (document.visibilityState === "visible") setTimeout(() => this.resumeAfterInterrupt(), 800);
      });
    }
  }

  async openAudio() {
    if (this.ctx) { try { await this.ctx.close(); } catch { /* already closed */ } }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx({ latencyHint: "playback" });
    this.ctx.addEventListener("statechange", () => {
      if (this.ctx.state !== "running" && this.state === "recording") this.interrupt(`context-${this.ctx.state}`);
      else if (this.ctx.state === "running" && this.state === "interrupted") this.resumeAfterInterrupt();
    });
    await this.ctx.audioWorklet.addModule(this.workletUrl);
    this.node = new AudioWorkletNode(this.ctx, "gc-capture", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit", channelInterpretation: "speakers" });
    this.resampler = new Resampler(this.ctx.sampleRate);
    this.node.port.onmessage = e => this.onAudio(e.data);
    const mix = this.ctx.createGain();
    for (const s of this.streams) if (s.getAudioTracks().length) this.ctx.createMediaStreamSource(s).connect(mix);
    mix.connect(this.node);
    // The same mix as one track, for the browser's own speech recognition.
    try { this.mixDest = this.ctx.createMediaStreamDestination(); mix.connect(this.mixDest); } catch { this.mixDest = null; }
    if (this.ctx.state !== "running") await this.ctx.resume().catch(() => {});
  }

  onAudio(block) {
    if (this.state !== "recording") return;
    const samples = this.resampler.process(block);
    this.gaps.audio((block.length / this.ctx.sampleRate) * 1000);
    this.chunker.push(samples);
  }

  onChunk(chunk) {
    this.emit("chunk", { index: chunk.index, startMs: chunk.startMs, durationMs: chunk.durationMs, voiced: chunk.voiced, wav: chunk.voiced ? encodeWav(chunk.samples) : null });
  }

  // Wall clock ran on while no audio came in: the device slept or the
  // phone was locked. Record the gap so timestamps stay right.
  checkGap() {
    // Still interrupted while the page is in front (for example the
    // microphone was taken by a phone call or stopped by the system): try
    // again every few seconds. A failure leaves a button for the user.
    if (this.state === "interrupted" && document.visibilityState === "visible" && !this.resuming
        && Date.now() - (this.lastResumeTry || 0) > 4000) {
      this.lastResumeTry = Date.now();
      this.resumeAfterInterrupt();
      return;
    }
    if (this.state !== "recording") return;
    const gap = this.gaps.check();
    if (gap) this.addGap(gap, "slaapstand of vergrendeling");
  }
  addGap(ms, reason) {
    this.chunker.skip(ms);
    this.gapMs += ms;
    const at = this.chunker.timelineMs - ms;
    this.interruptions.push({ atMs: at, durationMs: ms, reason });
    this.emit("gap", { atMs: at, durationMs: ms, reason });
  }

  interrupt(reason) {
    if (this.state !== "recording") return;
    this.state = "interrupted";
    this.interruptedAt = Date.now();
    this.interruptReason = reason;
    this.chunker.flush();
    this.emit("state", { state: this.state, reason });
  }

  async resumeAfterInterrupt() {
    if (this.state !== "interrupted" || this.resuming) return;
    this.resuming = true;
    try {
      const tracksAlive = this.streams.some(s => s.getAudioTracks().some(t => t.readyState === "live" && !t.muted));
      if (!tracksAlive) {
        if (this.source === "meeting") { await this.stop("share-ended"); return; }
        await this.openStreams();
        await this.openAudio();
      } else if (this.ctx.state !== "running") {
        await this.ctx.resume();
        if (this.ctx.state !== "running") { await this.openAudio(); }
      }
      const away = Date.now() - this.interruptedAt;
      this.gaps.reset();
      this.state = "recording";
      this.resumeFailed = false;
      if (away > 1000) this.addGap(away, this.interruptReason === "pagehide" || document.hidden ? "app op de achtergrond of scherm vergrendeld" : "geluid onderbroken");
      await this.requestWakeLock();
      this.emit("state", { state: this.state, resumed: true, awayMs: away });
    } catch (e) {
      this.resumeFailed = true;
      this.emit("error", { code: "RESUME_FAILED", error: e });
    } finally { this.resuming = false; }
  }

  async onVisibility() {
    if (document.visibilityState === "visible") {
      if (this.state === "interrupted") await this.resumeAfterInterrupt();
      else if (this.state === "recording") {
        this.checkGap();
        if (this.ctx && this.ctx.state !== "running") { this.interrupt("context-suspended"); await this.resumeAfterInterrupt(); }
        await this.requestWakeLock();
      }
    } else if (this.state === "recording") {
      this.emit("hidden", {});
    }
  }

  async requestWakeLock() {
    if (!wakeLockSupported() || document.visibilityState !== "visible") return;
    try {
      if (this.wakeLock && !this.wakeLock.released) return;
      this.wakeLock = await navigator.wakeLock.request("screen");
      this.emit("wakelock", { active: true });
      this.wakeLock.addEventListener("release", () => this.emit("wakelock", { active: false }));
    } catch { this.emit("wakelock", { active: false }); }
  }

  pause() {
    if (this.state !== "recording") return;
    this.chunker.flush();
    this.state = "paused"; this.pausedAt = Date.now();
    this.emit("state", { state: this.state });
  }
  resume() {
    if (this.state !== "paused") return;
    this.gaps.paused(Date.now() - this.pausedAt);
    this.state = "recording";
    this.ctx?.resume().catch(() => {});
    this.emit("state", { state: this.state });
  }

  async stop(reason = "user") {
    if (this.state === "stopped") return;
    const wasActive = this.state === "recording";
    this.state = "stopped";
    clearInterval(this.watchdog);
    document.removeEventListener("visibilitychange", this._onVisibility);
    window.removeEventListener("pagehide", this._onPageHide);
    if (wasActive || this.chunker?.length) this.chunker?.flush();
    this.streams.forEach(s => s.getTracks().forEach(t => t.stop()));
    try { await this.ctx?.close(); } catch { /* closed */ }
    try { await this.wakeLock?.release(); } catch { /* released */ }
    this.emit("state", { state: this.state, reason });
  }
}
