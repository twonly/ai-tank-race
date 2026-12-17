import { shotEvents } from "@/lib/tanks/sound-events";
import type { Frame } from "@/lib/tanks/types";
import { makeBlip, renderMusic } from "./arcadeScore";

export const silent = { music: false, shots: false };
type Preferences = typeof silent;

function createMix() {
  const ctx = new AudioContext({ latencyHint: "interactive" });
  const master = ctx.createDynamicsCompressor();
  master.threshold.value = -10;
  master.knee.value = 8;
  master.ratio.value = 6;
  master.attack.value = 0.002;
  master.release.value = 0.09;
  master.connect(ctx.destination);
  const music = ctx.createGain(), shots = ctx.createGain();
  music.gain.value = shots.gain.value = 0;
  music.connect(master);
  shots.connect(master);
  return { ctx, music, shots, blip: makeBlip(ctx), started: false };
}

// One audio clock per arena. It can outlive individual rounds and never drives the simulation.
export class GameMixer {
  private mix?: ReturnType<typeof createMix>;
  private prefs = silent;
  private playing = false;
  private visible = true;
  private sleep?: number;

  preferences(value: Preferences) {
    this.prefs = value;
    this.sync();
  }

  play(value: boolean) {
    this.playing = value;
    this.sync();
  }

  visibility(value: boolean) {
    this.visible = value;
    this.sync();
  }

  // Browser autoplay rules may require a gesture even after restoring preferences.
  unlock = () => {
    if (this.playing && this.visible && this.mix?.ctx.state !== "running") this.sync();
  };

  private sync() {
    const active = this.playing && this.visible && (this.prefs.music || this.prefs.shots);
    if (active && !this.mix && typeof AudioContext !== "undefined") {
      try {
        this.mix = createMix();
      } catch {
        // A browser without audio output must still be able to play the match.
        return;
      }
    }
    const mix = this.mix;
    if (!mix) return;
    const { ctx, music, shots } = mix;
    window.clearTimeout(this.sleep);
    music.gain.setTargetAtTime(active && this.prefs.music ? 0.53 : 0, ctx.currentTime, 0.009);
    shots.gain.setTargetAtTime(active && this.prefs.shots ? 0.42 : 0, ctx.currentTime, 0.005);
    if (!active) {
      // Fade before sleeping, allowing short blips to finish without replaying on resume.
      this.sleep = window.setTimeout(() => void ctx.suspend().catch(() => {}), 185);
      return;
    }
    if (ctx.state !== "running") void ctx.resume().catch(() => {});
    if (this.prefs.music && !mix.started) {
      mix.started = true;
      void renderMusic(ctx).then(track => {
        if (this.mix !== mix) return;
        const loop = ctx.createBufferSource();
        loop.buffer = track;
        loop.loop = true;
        loop.connect(music);
        loop.start();
      }).catch(() => { mix.started = false; });
    }
  }

  advance(frames: readonly Frame[], from: number, to: number, portrait: boolean) {
    const mix = this.mix;
    if (!this.playing || !this.visible || !this.prefs.shots || mix?.ctx.state !== "running" ||
        Math.floor(from) >= Math.floor(to)) return;
    const { ctx, shots, blip } = mix;
    const events = shotEvents(frames, from, to);
    if (!events.length) return;

    // Give each seat a slightly different register. Keep simultaneous volleys
    // at comparable loudness to a single shot, even in a 16-player replay.
    const now = ctx.currentTime;
    events.forEach(({ seat, x, y }, i) => {
      const sound = ctx.createBufferSource();
      sound.buffer = blip;
      sound.playbackRate.value = [1, 0.88, 1.1, 0.93, 1.04][seat % 5];
      const pan = ctx.createStereoPanner();
      const leftToRight = portrait ? 1 - y / 800 : x / 1280;
      pan.pan.value = (leftToRight - 0.5) * 1.28;
      const level = ctx.createGain();
      level.gain.value = 1 / Math.sqrt(events.length);
      sound.connect(pan).connect(level).connect(shots);
      sound.start(now + Math.min(0.024, i * 0.004));
    });
  }

  dispose() {
    window.clearTimeout(this.sleep);
    void this.mix?.ctx.close().catch(() => {});
    this.mix = undefined;
  }
}
