// ---------- original soundtrack, synthesized (no samples, no licensing) ----------
// Adapted from the October video (marketing/source/music.js). 112 BPM, calm enough for narration.
// Follows the template's timeline: TOTAL, SCENES_T (scene times), VOICE (speech spans) and CUES.
const BPM = 112, BEAT = 60 / BPM, BAR = BEAT * 4, SR = 48000;
const note = (m) => 440 * Math.pow(2, (m - 69) / 12);
// vi - IV - I - V in C major (Am F C G): hopeful, driving
const CHORDS = [
  { bass: 45, pad: [57, 60, 64], arp: [69, 72, 76, 81] },
  { bass: 41, pad: [53, 57, 60], arp: [65, 69, 72, 77] },
  { bass: 48, pad: [55, 60, 64], arp: [67, 72, 76, 79] },
  { bass: 43, pad: [55, 59, 62], arp: [67, 71, 74, 79] },
];

async function buildMusic() {
  const len = Math.ceil(TOTAL * SR);
  const ac = new OfflineAudioContext(2, len, SR);
  let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = .004; comp.release.value = .18; comp.knee.value = 8;
  const master = ac.createGain(); master.gain.value = .32;          // a bed under the voice (~10 dB below it), not a lead
  master.connect(comp); comp.connect(ac.destination);
  master.gain.setValueAtTime(.32, TOTAL - 2.6); master.gain.linearRampToValueAtTime(.0001, TOTAL - .05);

  const drums = ac.createGain(); drums.gain.value = .8;
  const fx = ac.createGain(); fx.gain.value = .8; fx.connect(master);
  const music = ac.createGain();                                     // pumped lightly on every kick
  // Duck under the narration: -8 dB with 150 ms ramps, back up in the gaps.
  const duck = ac.createGain(); duck.gain.value = 1;
  music.connect(duck); drums.connect(duck); duck.connect(master);
  const DUCK = Math.pow(10, -8 / 20);
  for (const v of VOICE) {
    duck.gain.setTargetAtTime(DUCK, Math.max(0, v.at - 0.15), 0.05);
    duck.gain.setTargetAtTime(1, v.end + 0.1, 0.12);
  }
  const reverb = ac.createConvolver();
  const ir = ac.createBuffer(2, SR * 2.2, SR);
  for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = (rand() * 2 - 1) * Math.pow(1 - i / d.length, 3); }
  reverb.buffer = ir; const revGain = ac.createGain(); revGain.gain.value = .28; reverb.connect(revGain); revGain.connect(duck);
  const delay = ac.createDelay(1); delay.delayTime.value = BEAT * .75;
  const fb = ac.createGain(); fb.gain.value = .3; delay.connect(fb); fb.connect(delay);
  const delayOut = ac.createGain(); delayOut.gain.value = .33; delay.connect(delayOut); delayOut.connect(music);
  const arpBus = ac.createGain(); arpBus.connect(music); arpBus.connect(delay);   // plucks, with an echo

  const noise = ac.createBuffer(1, SR * 2, SR);
  { const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = rand() * 2 - 1; }

  const env = (p, t, a, peak, d) => { p.setValueAtTime(.0001, t); p.exponentialRampToValueAtTime(peak, t + a); p.exponentialRampToValueAtTime(.0001, t + a + d); };
  function noiseHit(t, type, freq, v, d, { q = .8, a = .001, dest = drums, pan = 0 } = {}) {
    const s = ac.createBufferSource(); s.buffer = noise;
    const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ac.createGain(); env(g.gain, t, a, v, d);
    const p = ac.createStereoPanner(); p.pan.value = pan;
    s.connect(f); f.connect(g); g.connect(p); p.connect(dest);
    s.start(t, rand() * 1.5); s.stop(t + a + d + .05);
  }
  function kick(t, v = .9) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + .12);
    env(g.gain, t, .002, v, .38); o.connect(g); g.connect(drums); o.start(t); o.stop(t + .44);
    music.gain.setValueAtTime(.6, t); music.gain.linearRampToValueAtTime(1, t + BEAT * .7);
  }
  function snare(t, v = .42) {
    noiseHit(t, 'bandpass', 1900, v, .17);
    const o = ac.createOscillator(), g = ac.createGain(); o.type = 'triangle'; o.frequency.value = 195;
    env(g.gain, t, .001, v * .5, .09); o.connect(g); g.connect(drums); o.start(t); o.stop(t + .12);
    noiseHit(t, 'bandpass', 1500, v * .4, .3, { dest: reverb });
  }
  const hat = (t, v = .11, open = false, pan = .2) => noiseHit(t, 'highpass', 8200, v, open ? .2 : .035, { pan });
  const crash = (t, v = .3) => { noiseHit(t, 'highpass', 4800, v, 1.9, { pan: -.15, dest: fx }); noiseHit(t, 'highpass', 6500, v * .6, 1.6, { pan: .2, dest: fx }); };
  function boom(t, v = .8) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(30, t + 1.4);
    env(g.gain, t, .005, v, 1.6); o.connect(g); g.connect(fx); o.start(t); o.stop(t + 1.7);
  }
  function whoosh(t, v = .26) { // centred on t
    const s = ac.createBufferSource(); s.buffer = noise;
    const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(350, t - .5); f.frequency.exponentialRampToValueAtTime(4200, t + .05); f.frequency.exponentialRampToValueAtTime(1200, t + .4);
    const g = ac.createGain(); g.gain.setValueAtTime(.0001, Math.max(0, t - .5)); g.gain.exponentialRampToValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0001, t + .45);
    const p = ac.createStereoPanner(); p.pan.setValueAtTime(-.6, Math.max(0, t - .5)); p.pan.linearRampToValueAtTime(.6, t + .45);
    s.connect(f); f.connect(g); g.connect(p); p.connect(fx); s.start(Math.max(0, t - .5), rand()); s.stop(t + .5);
  }
  function riser(t0, t1, v = .26) {
    const s = ac.createBufferSource(); s.buffer = noise; s.loop = true;
    const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(300, t0); f.frequency.exponentialRampToValueAtTime(7000, t1);
    const g = ac.createGain(); g.gain.setValueAtTime(.0001, t0); g.gain.exponentialRampToValueAtTime(v, t1 - .02); g.gain.linearRampToValueAtTime(.0001, t1 + .03);
    s.connect(f); f.connect(g); g.connect(fx); s.start(t0); s.stop(t1 + .05);
  }
  // The app's new-patient chime (frontend/src/chime.js): C5 then E5, sine + a soft 2nd harmonic.
  function chime(t) {
    [[523.25, 0], [659.25, .14]].forEach(([f, dt]) => [[1, .22], [2, .05]].forEach(([h, v]) => {
      const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f * h;
      env(g.gain, t + dt, .01, v * 1.4, .9); o.connect(g); g.connect(fx); o.start(t + dt); o.stop(t + dt + 1);
    }));
  }
  function synth(t, freq, dur, v, dest, { type = 'sawtooth', cutoff = 2200, a = .008, r = .12, detune = [0], pan = 0, send = 0 } = {}) {
    const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; f.Q.value = .8;
    const g = ac.createGain(); const p = ac.createStereoPanner(); p.pan.value = pan;
    f.connect(g); g.connect(p); p.connect(dest);
    if (send) { const sg = ac.createGain(); sg.gain.value = send; p.connect(sg); sg.connect(reverb); }
    const hold = Math.max(a + .001, dur);
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(v, t + a);
    g.gain.setValueAtTime(v, t + hold); g.gain.exponentialRampToValueAtTime(.0001, t + hold + r);
    for (const dt of detune) { const o = ac.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = dt; o.connect(f); o.start(t); o.stop(t + hold + r + .05); }
  }
  const pad = (t, ch, dur, v = .05, cutoff = 1800) => ch.pad.forEach((m, i) => synth(t, note(m), dur, v, music, { a: .25, r: .6, cutoff, detune: [-9, 0, 9], pan: (i - 1) * .35, send: .6 }));
  const stab = (t, ch, v = .08) => ch.pad.concat([ch.pad[0] + 12]).forEach((m, i) => synth(t, note(m), .14, v, fx, { cutoff: 3200, detune: [-7, 7], pan: (i - 1.5) * .3, send: .8, r: .25 }));
  const bassNote = (t, ch, dur) => { synth(t, note(ch.bass), dur, .14, music, { cutoff: 520, detune: [-5, 5] }); synth(t, note(ch.bass - 12), dur, .18, music, { type: 'sine', cutoff: 400 }); };
  const pluck = (t, m, v) => synth(t, note(m), .06, v, arpBus, { type: 'square', cutoff: 3000, r: .14, pan: rand() * .6 - .3, send: .35 });

  // ---- arrangement, bar by bar ----
  // intro: soft pad + hats until the logo; groove through the story; a one-bar break before the
  // results (drums out), back in on the results; the last ~2 bars ring out on C major.
  const logoAt = DROP;                                   // the intro turn ("Since October…"), set by the template
  const insightAt = SCENES_T[4].start, resultsAt = SCENES_T[6].start, endAt = TOTAL - BAR * 1.6;
  for (let bar = 0; bar * BAR < TOTAL; bar++) {
    const t = bar * BAR, ch = CHORDS[bar % 4];
    if (t >= endAt) {
      pad(t, CHORDS[2], TOTAL - t - .3, .055, 2200);       // final C major chord rings out
      synth(t, note(36), TOTAL - t - .3, .14, music, { type: 'sine', cutoff: 300, a: .02, r: .8 });
      break;
    }
    const busy = t >= insightAt;
    pad(t, ch, BAR - .05, t < logoAt ? .03 : busy ? .045 : .04, t < logoAt ? 800 : busy ? 2600 : 1800);
    for (let k = 0; k < 16; k++) {
      const tk = t + k * BEAT / 4;
      if (tk >= endAt) break;
      const groove = tk >= logoAt && !(tk >= resultsAt - BAR && tk < resultsAt);
      if (!groove) { if (k % 2 === 0 && tk < logoAt) hat(tk, .05 + .02 * (k % 4 === 0), false, k % 4 ? .3 : -.3); continue; }
      if (k % 4 === 0) kick(tk);
      if (k === 4 || k === 12) snare(tk);
      if (k % 2 === 0) bassNote(tk, ch, BEAT / 2 - .04);
      if (k % 4 === 2) hat(tk, .12, busy, .15);
      else if (busy || k % 2 === 0) hat(tk, k % 2 ? .05 : .08, false, k % 2 ? -.25 : .25);
      // plucked arpeggio: 8ths in the patient story, 16ths from the management part on
      if (busy || k % 2 === 0) pluck(tk, ch.arp[[0, 1, 2, 3, 2, 1, 2, 3][k % 8]], k % 4 === 0 ? .05 : .032);
    }
  }
  // the break before the results: a snare roll building into the drop
  for (let k = 0; k < 8; k++) snare(resultsAt - BAR / 2 + k * BEAT / 4, .06 + k * .03);
  crash(resultsAt, .32);
  // the intro drop on the logo
  stab(logoAt, CHORDS[0], .1); kick(logoAt, 1); crash(logoAt, .3);

  // ---- hits that follow the picture ----
  const KINDS = { hit: (t) => { crash(t, .3); boom(t); }, whoosh: (t) => whoosh(t), riser: (t) => riser(Math.max(0, t - BAR), t), chime };
  for (const c of CUES) KINDS[c.kind](c.at);

  return await ac.startRendering();
}

function wavBase64(buf) {
  const n = buf.length, chs = 2, out = new DataView(new ArrayBuffer(44 + n * chs * 2));
  const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); out.setUint32(4, 36 + n * chs * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, chs, true); out.setUint32(24, SR, true);
  out.setUint32(28, SR * chs * 2, true); out.setUint16(32, chs * 2, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, n * chs * 2, true);
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  for (let i = 0, o = 44; i < n; i++, o += 4) {
    out.setInt16(o, Math.max(-1, Math.min(1, L[i])) * 32767, true); out.setInt16(o + 2, Math.max(-1, Math.min(1, R[i])) * 32767, true);
  }
  const bytes = new Uint8Array(out.buffer); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
