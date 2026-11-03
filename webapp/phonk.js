// Фонк-бит и звуки, синтезированные прямо в браузере (Web Audio API).
// Никаких mp3 — каждый ковбелл генерируется кодом.
const Sound = (() => {
  let ctx = null, master = null, musicBus = null;
  let playing = false, timer = null, step = 0, nextTime = 0;
  let onBeat = null;

  const BPM = 130;
  const STEP = 60 / BPM / 4; // шестнадцатая доля

  // Мелодия ковбелла: полутоны от базовой ноты, null — пауза (32 шага = 2 такта)
  const COWBELL = [
    0, null, 0, null, 3, null, 0, 5, null, 3, null, 0, 7, null, 5, null,
    0, null, 0, null, 3, null, 0, 5, null, 3, null, 0, 10, 8, 7, 5,
  ];
  const KICK = new Set([0, 6, 10, 16, 22, 26]);
  const CLAP = new Set([8, 24]);
  const BASS = { 0: 0, 6: 0, 10: -2, 16: -5, 22: -5, 26: -2 }; // 808 по долям кика

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    master = ctx.createGain();
    master.gain.value = 0.55;
    musicBus = ctx.createGain();
    musicBus.gain.value = 0.8;
    musicBus.connect(master);
    master.connect(comp).connect(ctx.destination);
  }

  const semis = (base, n) => base * Math.pow(2, n / 12);

  function env(gainNode, t, peak, decay) {
    gainNode.gain.setValueAtTime(0.0001, t);
    gainNode.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  }

  function cowbell(t, freq, dest = musicBus, vol = 0.22) {
    const g = ctx.createGain();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq * 1.6;
    bp.Q.value = 1.2;
    for (const f of [freq, freq * 1.5]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      o.connect(bp);
      o.start(t);
      o.stop(t + 0.35);
    }
    bp.connect(g).connect(dest);
    env(g, t, vol, 0.3);
  }

  function kick(t, dest = musicBus) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    o.connect(g).connect(dest);
    env(g, t, 0.9, 0.35);
    o.start(t);
    o.stop(t + 0.4);
  }

  let distCurve = null;
  function bass(t, freq, len, dest = musicBus) {
    if (!distCurve) {
      distCurve = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        const x = (i / 128) - 1;
        distCurve[i] = Math.tanh(x * 3);
      }
    }
    const o = ctx.createOscillator();
    const ws = ctx.createWaveShaper();
    const g = ctx.createGain();
    ws.curve = distCurve;
    o.type = 'sine';
    o.frequency.setValueAtTime(freq * 1.5, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.05);
    o.connect(ws).connect(g).connect(dest);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  let noiseBuf = null;
  function noise(t, len, type, freq, vol, dest = musicBus) {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    src.buffer = noiseBuf;
    f.type = type;
    f.frequency.value = freq;
    src.connect(f).connect(g).connect(dest);
    env(g, t, vol, len);
    src.start(t);
    src.stop(t + len + 0.02);
  }

  function playStep(i, t) {
    const n = COWBELL[i];
    if (n !== null) cowbell(t, semis(560, n));
    if (KICK.has(i)) kick(t);
    if (i in BASS) bass(t, semis(55, BASS[i]), i === 10 || i === 26 ? 0.25 : 0.45);
    if (CLAP.has(i)) noise(t, 0.18, 'bandpass', 1400, 0.5);
    if (i % 2 === 0 || (i > 28)) noise(t, 0.04, 'highpass', 8000, i % 4 === 2 ? 0.18 : 0.1);
    if (onBeat && i % 4 === 0) {
      const delay = Math.max(0, (t - ctx.currentTime) * 1000);
      setTimeout(() => onBeat(i % 16 === 0), delay);
    }
  }

  function scheduler() {
    while (nextTime < ctx.currentTime + 0.12) {
      playStep(step, nextTime);
      nextTime += STEP;
      step = (step + 1) % COWBELL.length;
    }
  }

  function startMusic() {
    init();
    if (!ctx || playing) return;
    ctx.resume();
    playing = true;
    step = 0;
    nextTime = ctx.currentTime + 0.05;
    timer = setInterval(scheduler, 25);
  }

  function stopMusic() {
    playing = false;
    clearInterval(timer);
  }

  // ---- Звуковые эффекты ----
  let sfxOn = true;

  function sfx(fn) {
    if (!sfxOn) return;
    init();
    if (!ctx) return;
    ctx.resume();
    fn(ctx.currentTime + 0.01);
  }

  return {
    startMusic,
    stopMusic,
    isPlaying: () => playing,
    setSfx: (v) => { sfxOn = v; },
    setOnBeat: (fn) => { onBeat = fn; },
    unlock: () => { init(); ctx && ctx.resume(); },

    move: () => sfx((t) => noise(t, 0.06, 'lowpass', 900, 0.6, master)),
    capture: () => sfx((t) => {
      noise(t, 0.12, 'bandpass', 600, 0.8, master);
      cowbell(t + 0.02, semis(560, 7), master, 0.25);
    }),
    check: () => sfx((t) => {
      cowbell(t, semis(560, 0), master, 0.3);
      cowbell(t + STEP, semis(560, 3), master, 0.3);
      cowbell(t + STEP * 2, semis(560, 7), master, 0.3);
    }),
    select: () => sfx((t) => noise(t, 0.03, 'highpass', 3000, 0.25, master)),
    // Фонк-дроп на мат: 808 со спадом + кика + ковбелл-ролл
    mate: () => sfx((t) => {
      kick(t, master);
      bass(t, 55, 1.4, master);
      for (let i = 0; i < 8; i++) cowbell(t + i * STEP, semis(560, [0, 3, 5, 7, 10, 7, 5, 12][i]), master, 0.25);
      kick(t + STEP * 8, master);
      bass(t + STEP * 8, 41, 1.6, master);
    }),
    sad: () => sfx((t) => {
      for (let i = 0; i < 4; i++) cowbell(t + i * 0.22, semis(560, [7, 5, 3, 0][i] - 12), master, 0.25);
    }),
  };
})();
