// "Night Circuit" — original 120 BPM arcade loop. Render once, only when enabled.
// A small bank of synthesized samples keeps the game loop out of the audio clock.
const rate = 24000;
const tau = Math.PI * 2;
const sine = (cycles: number) => Math.sin(tau * cycles);
const noteRatio = (semitones: number) => 2 ** (semitones / 12);

function sample(ctx: BaseAudioContext, seconds: number, wave: (t: number, noise: number) => number) {
  const sound = ctx.createBuffer(1, Math.ceil(rate * seconds), rate);
  const data = sound.getChannelData(0);
  let seed = 7611, previous = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const white = seed / 2147483648 - 1;
    const envelope = Math.min(1, t * 900, (seconds - t) * 100);
    data[i] = envelope * wave(t, white - previous * 0.85);
    previous = white;
  }
  return sound;
}

// A soft, two-part arcade blip with a descending pitch and a short, woody attack.
export function makeBlip(ctx: BaseAudioContext) {
  return sample(ctx, 0.155, (t, noise) => {
    const pitch = 155 * t + 16 * (1 - Math.exp(-46 * t));
    return 0.40 * Math.exp(-26 * t) * (sine(pitch) + 0.16 * sine(2 * pitch))
      + 0.42 * Math.exp(-37 * t) * sine(94 * t + 2.2 * (1 - Math.exp(-135 * t)))
      + 0.29 * Math.exp(-105 * t) * noise
      + 0.115 * Math.exp(-42 * t) * sine(2.8 * pitch);
  });
}

// Each bar has a bass root and a four-note voicing. D minor, two answering phrases.
const harmony = [
  [38, 53, 60, 64, 69], [34, 53, 57, 60, 62],
  [41, 53, 57, 60, 64], [36, 52, 55, 62, 67],
  [38, 53, 57, 60, 64], [31, 53, 58, 62, 69],
  [34, 53, 57, 62, 65], [33, 52, 55, 60, 64],
];
const melody = [
  [[0, 69], [3, 72], [6, 76], [10, 74], [14, 69]],
  [[2, 65], [6, 69], [9, 72]],
  [[0, 67], [3, 69], [6, 72], [12, 64]],
  [[2, 67], [7, 64], [10, 62]],
  [[0, 74], [4, 72], [7, 69], [10, 65], [14, 64]],
  [[0, 62], [6, 65], [10, 69], [12, 67]],
  [[2, 65], [6, 69], [9, 74], [12, 72]],
  [[0, 69], [6, 67], [10, 64]],
];

export async function renderMusic(ctx: BaseAudioContext) {
  const duration = 64;
  const track = ctx.createBuffer(2, rate * duration, rate);
  const left = track.getChannelData(0), right = track.getChannelData(1);
  const kick = sample(ctx, 0.34, (t, n) =>
    sine(49 * t + 3.1 * (1 - Math.exp(-49 * t))) * Math.exp(-14 * t) + 0.12 * n * Math.exp(-190 * t));
  const clap = sample(ctx, 0.22, (t, n) =>
    0.55 * sine(184 * t + 0.5 * (1 - Math.exp(-90 * t))) * Math.exp(-36 * t)
    + n * (0.55 * Math.exp(-23 * t) + (t > 0.014 ? 0.35 * Math.exp(-35 * (t - 0.014)) : 0)));
  const hat = sample(ctx, 0.13, (t, n) => (n + 0.25 * sine(6120 * t)) * Math.exp(-55 * t));
  const bass = sample(ctx, 0.34, t => {
    const p = 65.406 * t;
    return (sine(p) + 0.34 * sine(2 * p) + 0.2 * sine(3 * p) * Math.exp(-12 * t))
      * Math.exp(-5.7 * t) * Math.min(1, t * 95, (0.34 - t) * 19);
  });
  const keys = sample(ctx, 1.12, t => {
    const p = 261.626 * t;
    return (sine(p) + 0.55 * sine(p * 1.004) + 0.2 * sine(2 * p)) * Math.min(1, 50 * t) * Math.exp(-4.7 * t);
  });
  const lead = sample(ctx, 0.78, t => {
    const p = 440 * t;
    return (sine(p) + 0.21 * sine(3 * p) + 0.09 * sine(5 * p) + 0.36 * sine(p * 2.003) * Math.exp(-13 * t))
      * Math.min(1, 170 * t) * Math.exp(-6.5 * t);
  });
  // Mix directly into a single loop buffer instead of scheduling thousands of
  // Web Audio nodes. Let the final delays wrap back over the first beat.
  function play(sound: AudioBuffer, step: number, level: number, shift = 0, side = 1) {
    const data = sound.getChannelData(0), stride = noteRatio(shift);
    const angle = (1 + (side - 1) * 0.45) * Math.PI / 4;
    const l = level * Math.cos(angle), r = level * Math.sin(angle);
    let out = Math.round(rate * (step / 8 + (step % 2 ? 0.012 : 0))) % left.length;
    for (let pos = 0; pos < data.length - 1; pos += stride) {
      const i = Math.floor(pos);
      const value = data[i] + (data[i + 1] - data[i]) * (pos - i);
      left[out] += value * l;
      right[out] += value * r;
      if (++out === left.length) out = 0;
    }
  }
  let slice = performance.now();
  for (let bar = 0; bar < 32; bar++) {
    if (performance.now() - slice > 6) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      slice = performance.now();
    }
    const section = Math.floor(bar / 8), phrase = bar % 8, start = bar * 16;
    const [root, ...chord] = harmony[phrase];
    const breakBar = phrase === 7, sparse = section === 2 && phrase < 4;
    for (const i of breakBar ? [0, 6] : [0, 6, 8, bar % 2 ? 11 : 14])
      play(kick, start + i, i === 6 || i > 8 ? 0.19 : 0.31);
    for (const i of [4, 12]) play(clap, start + i, sparse ? 0.043 : 0.108);
    for (const i of sparse ? [2, 10] : [0, 2, 4, 6, 8, 10, 12, 14])
      play(hat, start + i, i % 4 ? 0.038 : 0.017, i % 4 ? 0 : 3, i < 8 ? 0 : 2);
    if (breakBar) for (const i of [13, 14, 15]) play(hat, start + i, 0.024, i - 12);
    for (const [i, up] of [[0, 0], [3, 12], [6, 0], [9, 7], [12, 0], [14, 12]]) {
      if ((breakBar && i > 9) || (sparse && up)) continue;
      play(bass, start + i, up ? 0.091 : 0.146, root + up - 36);
    }
    for (const i of sparse ? [0] : [2, 10]) {
      chord.forEach((pitch, k) => play(keys, start + i, k === 3 ? 0.024 : 0.035, pitch - 60, k % 2 ? 2 : 0));
    }
    if (section === 1 || section === 3) {
      for (const [i, k] of [[0, 0], [3, 1], [7, 3], [11, 2], [14, 1]])
        play(lead, start + i, 0.036, chord[k] - 57, i % 2 ? 2 : 0);
    }
    if (sparse || (section === 1 && phrase % 2 === 0)) continue;
    for (const [i, pitch] of melody[phrase]) {
      const shift = pitch - 69;
      play(lead, start + i, 0.092, shift);
      play(lead, start + i + 3, 0.023, shift, 2);
      play(lead, start + i + 6, 0.011, shift, 0);
    }
  }
  return track;
}
