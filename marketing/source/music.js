// ---------- original soundtrack, synthesized (no samples, no licensing) ----------
// 150 BPM: a beat is 0.4 s, a bar 1.6 s, so every scene (6.4 s) is exactly 4 bars and every cut lands on a bar line.
const BPM = 150, BEAT = 60 / BPM, BAR = BEAT * 4, SR = 48000;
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
  const master = ac.createGain(); master.gain.value = .9;
  master.connect(comp); comp.connect(ac.destination);
  master.gain.setValueAtTime(.9, TOTAL - 2.4); master.gain.linearRampToValueAtTime(.0001, TOTAL - .05);

  const drums = ac.createGain(); drums.gain.value = .9; drums.connect(master);
  const fx = ac.createGain(); fx.gain.value = .8; fx.connect(master);
  const music = ac.createGain(); music.connect(master);          // ducked on every kick (sidechain pump)
  const reverb = ac.createConvolver();
  const ir = ac.createBuffer(2, SR * 2.2, SR);
  for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = (rand() * 2 - 1) * Math.pow(1 - i / d.length, 3); }
  reverb.buffer = ir; const revGain = ac.createGain(); revGain.gain.value = .28; reverb.connect(revGain); revGain.connect(master);
  const delay = ac.createDelay(1); delay.delayTime.value = BEAT * .75;
  const fb = ac.createGain(); fb.gain.value = .32; delay.connect(fb); fb.connect(delay);
  const delayOut = ac.createGain(); delayOut.gain.value = .35; delay.connect(delayOut); delayOut.connect(music);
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
  function kick(t, v = 1) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.setValueAtTime(165, t); o.frequency.exponentialRampToValueAtTime(44, t + .11);
    env(g.gain, t, .002, v, .36); o.connect(g); g.connect(drums); o.start(t); o.stop(t + .42);
    // pump the music bus
    music.gain.setValueAtTime(.32, t); music.gain.linearRampToValueAtTime(1, t + BEAT * .8);
  }
  function snare(t, v = .55) {
    noiseHit(t, 'bandpass', 1900, v, .17);
    const o = ac.createOscillator(), g = ac.createGain(); o.type = 'triangle'; o.frequency.value = 195;
    env(g.gain, t, .001, v * .5, .09); o.connect(g); g.connect(drums); o.start(t); o.stop(t + .12);
    noiseHit(t, 'bandpass', 1500, v * .4, .3, { dest: reverb });
  }
  const hat = (t, v = .13, open = false, pan = .2) => noiseHit(t, 'highpass', 8200, v, open ? .2 : .035, { pan });
  const crash = (t, v = .3) => { noiseHit(t, 'highpass', 4800, v, 1.9, { pan: -.15 }); noiseHit(t, 'highpass', 6500, v * .6, 1.6, { pan: .2 }); };
  function boom(t, v = .9) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(30, t + 1.4);
    env(g.gain, t, .005, v, 1.6); o.connect(g); g.connect(drums); o.start(t); o.stop(t + 1.7);
  }
  function whoosh(t, v = .28) { // centred on t (a cut)
    const s = ac.createBufferSource(); s.buffer = noise;
    const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(350, t - .5); f.frequency.exponentialRampToValueAtTime(4200, t + .05); f.frequency.exponentialRampToValueAtTime(1200, t + .4);
    const g = ac.createGain(); g.gain.setValueAtTime(.0001, t - .5); g.gain.exponentialRampToValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0001, t + .45);
    const p = ac.createStereoPanner(); p.pan.setValueAtTime(-.6, t - .5); p.pan.linearRampToValueAtTime(.6, t + .45);
    s.connect(f); f.connect(g); g.connect(p); p.connect(fx); s.start(t - .5, rand()); s.stop(t + .5);
  }
  function riser(t0, t1, v = .3) {
    const s = ac.createBufferSource(); s.buffer = noise; s.loop = true;
    const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(300, t0); f.frequency.exponentialRampToValueAtTime(7000, t1);
    const g = ac.createGain(); g.gain.setValueAtTime(.0001, t0); g.gain.exponentialRampToValueAtTime(v, t1 - .02); g.gain.linearRampToValueAtTime(.0001, t1 + .03);
    s.connect(f); f.connect(g); g.connect(fx); s.start(t0); s.stop(t1 + .05);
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
  const stab = (t, ch, v = .09) => ch.pad.concat([ch.pad[0] + 12]).forEach((m, i) => synth(t, note(m), .14, v, master, { cutoff: 3200, detune: [-7, 7], pan: (i - 1.5) * .3, send: .8, r: .25 }));
  const bassNote = (t, ch, dur) => { synth(t, note(ch.bass), dur, .16, music, { cutoff: 520, detune: [-5, 5] }); synth(t, note(ch.bass - 12), dur, .2, music, { type: 'sine', cutoff: 400 }); };
  const pluck = (t, m, v) => synth(t, note(m), .06, v, arpBus, { type: 'square', cutoff: 3000, r: .14, pan: rand() * .6 - .3, send: .35 });

  const bars = Math.round(TOTAL / BAR);
  // ---- arrangement, bar by bar ----
  // bars 0-1 intro questions | 2-3 logo | 4-43 scenes (4 bars each) | 43 = break | 44-45 outro hit | 46-47 ring out
  for (let b = 0; b < bars; b++) {
    const t = b * BAR, ch = CHORDS[b % 4];
    const scene = b >= 4 && b < 44 ? Math.floor((b - 4) / 4) : -1;
    const groove = (b >= 2 && b < 43) || (b >= 44 && b < 46);
    if (b < 2) {
      pad(t, ch, BAR, .03, 700);
      for (let k = 0; k < 8; k++) hat(t + k * BEAT / 2, .05 + .02 * (k % 2), false, k % 2 ? .3 : -.3);
    } else if (b < 46) {
      pad(t, ch, BAR - .05, b >= 16 ? .045 : .04, b >= 16 ? 2600 : 1800);
    } else {
      pad(t, CHORDS[2], BAR * 2 - .4, .06, 2200);   // final C major chord rings out
      synth(t, note(36), BAR * 2 - .4, .16, master, { type: 'sine', cutoff: 300, a: .02, r: 1 });
      break;
    }
    if (groove) {
      for (let k = 0; k < 4; k++) kick(t + k * BEAT);
      snare(t + BEAT, .5); snare(t + 3 * BEAT, .5);
      for (let k = 0; k < 8; k++) bassNote(t + k * BEAT / 2, ch, BEAT / 2 - .04);
      for (let k = 0; k < 16; k++) {
        if (k % 4 === 2) hat(t + k * BEAT / 4, .15, b >= 16, .15);
        else if (b >= 8 || k % 2 === 0) hat(t + k * BEAT / 4, k % 2 ? .06 : .1, false, k % 2 ? -.25 : .25);
      }
      // plucked arpeggio: sparse at first, 16ths from scene 4, an octave higher from scene 8
      if (b >= 4) {
        const step = scene >= 3 || b >= 44 ? 1 : 2, up = scene >= 7 ? 12 : 0;
        for (let k = 0; k < 16; k += step) {
          const m = ch.arp[[0, 1, 2, 3, 2, 1, 2, 3][k % 8]] + up;
          pluck(t + k * BEAT / 4, m, k % 4 === 0 ? .055 : .035);
        }
      }
    }
  }
  // ---- hits that follow the picture ----
  // intro: one stab per question, snare roll + riser into the logo drop at 3.2 s
  [0, 1, 2].forEach((i) => { stab(i * BEAT * 2, CHORDS[i]); kick(i * BEAT * 2, .8); });
  stab(3 * BEAT * 2, CHORDS[3], .11); kick(3 * BEAT * 2, .9); crash(3 * BEAT * 2, .15);
  for (let k = 0; k < 8; k++) snare(BAR + k * BEAT / 2, .08 + k * .035);
  for (let k = 0; k < 8; k++) snare(BAR * 1.5 + k * BEAT / 4, .2 + k * .03);
  riser(BAR * .5, BAR * 2, .35);
  crash(BAR * 2, .38); boom(BAR * 2);
  // every cut: whoosh into it, cymbal on it
  for (let i = 0; i <= SCENES.length; i++) {
    const tc = sceneStart(i);
    whoosh(tc - .05, .3);
    if (i < SCENES.length) crash(tc, i % 2 ? .16 : .22);
  }
  // break before the outro, then the final hit
  const brk = 43 * BAR;
  for (let k = 0; k < 16; k++) snare(brk + k * BEAT / 4, .1 + k * .025);
  riser(brk, brk + BAR, .35);
  crash(44 * BAR, .4); boom(44 * BAR); stab(44 * BAR, CHORDS[0], .1);

  const buf = await ac.startRendering();
  let peak = 0, sum = 0; const L = buf.getChannelData(0);
  for (let i = 0; i < L.length; i += 4) { const a = Math.abs(L[i]); peak = Math.max(peak, a); sum += L[i] * L[i]; }
  return { buf, peak, rms: Math.sqrt(sum / (L.length / 4)) };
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
