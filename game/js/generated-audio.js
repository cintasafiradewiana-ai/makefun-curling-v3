// HOUSE OF ICE — generated arena audio. Every sound is synthesized with
// WebAudio at runtime (stone rumble, granite clack, sweep swish, crowd
// swell, UI blip, championship chord); the game ships no audio files.
export function createArenaAudio() {
  let ctx = null, master = null, slideGain = null, slideSource = null, muted = false;

  function unlock() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
  }
  function noiseBuffer(seconds) {
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }
  function burst({ seconds = 0.2, type = 'bandpass', freq = 900, q = 1, gain = 0.4, slideTo = null }) {
    if (!ctx || muted) return;
    const src = ctx.createBufferSource(); src.buffer = noiseBuffer(seconds);
    const filter = ctx.createBiquadFilter(); filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
    if (slideTo) filter.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + seconds);
    src.connect(filter).connect(g).connect(master);
    src.start(); src.stop(ctx.currentTime + seconds);
  }
  function tone(freq, seconds, gain = 0.22, type = 'triangle', delay = 0) {
    if (!ctx || muted) return;
    const osc = ctx.createOscillator(); osc.type = type; osc.frequency.value = freq;
    const g = ctx.createGain(); const t = ctx.currentTime + delay;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(g).connect(master);
    osc.start(t); osc.stop(t + seconds + 0.05);
  }

  return {
    unlock,
    toggleMute() {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : 0.5;
      return muted;
    },
    blip() { tone(660, 0.12, 0.14, 'sine'); },
    clack(impact) {
      // Granite on granite: short bright crack scaled by impact speed.
      const strength = Math.min(1, impact / 2.6);
      burst({ seconds: 0.09, type: 'highpass', freq: 1800, gain: 0.25 + strength * 0.55 });
      tone(240 + strength * 160, 0.1, 0.12 + strength * 0.2, 'square');
    },
    slideStart() {
      if (!ctx || slideSource) return;
      slideSource = ctx.createBufferSource();
      slideSource.buffer = noiseBuffer(2); slideSource.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = 420;
      slideGain = ctx.createGain(); slideGain.gain.value = 0.05;
      slideSource.connect(filter).connect(slideGain).connect(master);
      slideSource.start();
    },
    slideLevel(sweeping) {
      if (!slideGain || !ctx) return;
      // Sweeping adds the broom swish on top of the stone rumble.
      slideGain.gain.setTargetAtTime(sweeping ? 0.16 : 0.05, ctx.currentTime, 0.08);
    },
    slideStop() {
      if (!slideSource) return;
      try { slideSource.stop(); } catch { /* already stopped */ }
      slideSource = null; slideGain = null;
    },
    crowdSwell(strength = 1) {
      burst({ seconds: 1.1, type: 'bandpass', freq: 700, q: 0.6, gain: Math.min(0.32, 0.1 + strength * 0.1), slideTo: 1100 });
    },
    winChord() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 1.4, 0.2, 'triangle', i * 0.16));
      this.crowdSwell(3);
    },
  };
}
