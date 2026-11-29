// Procedural soundscape for the flood simulator (Web Audio; no sound files).
// Rain (patter + roar), thunder in heavy rain, rushing floodwater, traffic engines and tyre hiss, splashes, horns from cars
// stuck at the water, ambulance wail and fire-truck yelp, the rescue helicopter, boat outboards, and people calling for help
// (formant-synthesised shouts "help!", "over here!", screams when in danger). Sounds are placed by distance and direction
// from the camera, muffled with distance, so zooming into a street brings it to life and the overview is mostly rain.
export function createSound() {
  let ac = null, master, comp, verb, verbIn, on = true, started = false, vol = 0.8;
  const voices = {}; let noiseBuf = null, brownBuf = null;
  const now = () => ac.currentTime;
  function makeNoise(seconds, brown) {
    const n = ac.sampleRate * seconds, b = ac.createBuffer(2, n, ac.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let last = 0; for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; } }
    return b;
  }
  function loopSrc(buf) { const s = ac.createBufferSource(); s.buffer = buf; s.loop = true; s.loopStart = Math.random(); s.start(0, Math.random() * buf.duration); return s; }
  const gainNode = v => { const g = ac.createGain(); g.gain.value = v; return g; };
  const filt = (type, f, q) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q != null) b.Q.value = q; return b; };
  function chain(...n) { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[n.length - 1]; }
  // a positional voice: source(s) -> lowpass (distance muffling) -> gain -> stereo pan -> master (+ a little reverb)
  function spatial(wet = 0.15) { const lp = filt('lowpass', 18000), g = gainNode(0), p = ac.createStereoPanner(); chain(lp, g, p); p.connect(master); const s = gainNode(wet); p.connect(s); s.connect(verbIn); return { inp: lp, lp, g, p }; }
  function setSpatial(v, gain, pan, dist, t = 0.12) { const T = now(); v.g.gain.setTargetAtTime(gain, T, t); v.p.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), T, t); v.lp.frequency.setTargetAtTime(Math.max(500, 18000 / (1 + dist / 150)), T, t); }

  function init() {
    if (ac) return; ac = new (window.AudioContext || window.webkitAudioContext)();
    comp = ac.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 4; master = gainNode(on ? vol : 0); master.connect(comp); comp.connect(ac.destination);
    // outdoor reverb: short decaying noise impulse
    verb = ac.createConvolver(); const ir = ac.createBuffer(2, ac.sampleRate * 1.6, ac.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3.5) * 0.6; }
    verb.buffer = ir; verbIn = gainNode(1); verbIn.connect(verb); verb.connect(master);
    noiseBuf = makeNoise(4, false); brownBuf = makeNoise(6, true);
    // rain: bright patter + low roar; drip transients come from a separate clicky layer
    voices.patter = gainNode(0); chain(loopSrc(noiseBuf), filt('highpass', 2500), filt('lowpass', 9000), voices.patter, master);
    voices.roar = gainNode(0); chain(loopSrc(brownBuf), filt('lowpass', 900), voices.roar, master);
    voices.drip = gainNode(0); { const s = loopSrc(noiseBuf), bp = filt('bandpass', 3800, 3), am = gainNode(0); chain(s, bp, am, voices.drip, master);
      const lfo = ac.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 7.3; const lg = gainNode(0.5); lfo.connect(lg); lg.connect(am.gain); am.gain.value = 0.5; lfo.start(); }
    // rushing water near the view
    voices.rush = gainNode(0); { const s = loopSrc(brownBuf), lp = filt('lowpass', 420), hp = filt('highpass', 50), am = gainNode(0.75); chain(s, hp, lp, am, voices.rush, master);
      const lfo = ac.createOscillator(); lfo.frequency.value = 0.35; const lg = gainNode(0.25); lfo.connect(lg); lg.connect(am.gain); lfo.start();   // slow surge of moving water
      const s2 = loopSrc(noiseBuf), bp = filt('bandpass', 380, 2.5), g2 = gainNode(0.05); chain(s2, bp, g2, voices.rush); }
    // traffic bed (distant engines and tyres)
    voices.traffic = gainNode(0); { const s = loopSrc(brownBuf), lp = filt('lowpass', 220); chain(s, lp, voices.traffic, master);
      const t = loopSrc(noiseBuf), bp = filt('bandpass', 900, 0.6), g = gainNode(0); chain(t, bp, g, voices.traffic); voices.hiss = g; }
    // nearest car: engine (sawtooth through a lowpass) and tyres
    voices.car = spatial(0.05); { const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 45; const lp = filt('lowpass', 380, 2), g = gainNode(0.25); chain(o, lp, g, voices.car.inp); o.start(); voices.carOsc = o;
      const t = loopSrc(noiseBuf), bp = filt('bandpass', 700, 0.8), tg = gainNode(0.25); chain(t, bp, tg, voices.car.inp); }
    // sirens: ambulance wail (slow sweep) and fire truck yelp (fast sweep), 3 voices
    voices.sirens = []; for (let i = 0; i < 3; i++) { const v = spatial(0.3), o = ac.createOscillator(), o2 = ac.createOscillator(); o.type = 'triangle'; o2.type = 'square';
      const lfo = ac.createOscillator(), lg = gainNode(420); lfo.type = 'sine'; lfo.frequency.value = 0.22; lfo.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency);
      o.frequency.value = 1050; o2.frequency.value = 1050; const g2 = gainNode(0.06), bp = filt('bandpass', 1200, 0.9); o.connect(bp); o2.connect(g2); g2.connect(bp); bp.connect(v.inp);
      o.start(); o2.start(); lfo.start(); v.lfo = lfo; v.kind = ''; voices.sirens.push(v); }
    // helicopter: rotor thump (amplitude-modulated low noise) and turbine whine
    voices.heli = spatial(0.2); { const s = loopSrc(brownBuf), lp = filt('lowpass', 260), am = gainNode(0); chain(s, lp, am, voices.heli.inp);
      const lfo = ac.createOscillator(); lfo.type = 'sawtooth'; lfo.frequency.value = 17; const lg = gainNode(0.9); lfo.connect(lg); lg.connect(am.gain); lfo.start();
      const s2 = loopSrc(noiseBuf), bp = filt('bandpass', 110, 1.2), am2 = gainNode(0); chain(s2, bp, am2, voices.heli.inp); lg.connect(am2.gain);
      const w = ac.createOscillator(); w.frequency.value = 3100; const wg = gainNode(0.015); chain(w, wg, voices.heli.inp); w.start(); }
    // boat outboard
    voices.boat = spatial(0.1); { const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 92; const o2 = ac.createOscillator(); o2.type = 'square'; o2.frequency.value = 184;
      const lp = filt('lowpass', 700, 3), g2 = gainNode(0.25); o.connect(lp); o2.connect(g2); g2.connect(lp); const am = gainNode(0.7); chain(lp, am, voices.boat.inp);
      const lfo = ac.createOscillator(); lfo.frequency.value = 23; const lg = gainNode(0.25); lfo.connect(lg); lg.connect(am.gain); o.start(); o2.start(); lfo.start(); }
    started = true;
  }
  // ---------- one-shots
  // thunder from a strike `dist` metres away: close strikes crack sharply, far ones are a low rumble
  function thunder(dist) {
    const T = now(), s = ac.createBufferSource(), near = dist < 1200; s.buffer = brownBuf; const lp = filt('lowpass', near ? 2500 : Math.max(120, 600 - dist / 20)), g = gainNode(0);
    chain(s, lp, g, master); const g2 = gainNode(0.35); g.connect(g2); g2.connect(verbIn);
    if (near) { const c = ac.createBufferSource(); c.buffer = noiseBuf; const hp = filt('highpass', 900), cg = gainNode(0); chain(c, hp, cg, master); cg.gain.setValueAtTime(0.9 * (1 - dist / 1200), T); cg.gain.exponentialRampToValueAtTime(0.001, T + 0.35); c.start(T, Math.random() * 3); c.stop(T + 0.4); }
    const crack = near; const a = Math.min(1, 1.6 / (1 + dist / 1500));
    g.gain.setValueAtTime(0, T); g.gain.linearRampToValueAtTime(a * (crack ? 1 : 0.5), T + (crack ? 0.05 : 0.6)); g.gain.setTargetAtTime(a * 0.6, T + 0.7, 0.6); g.gain.setTargetAtTime(0, T + 2.2, 1.2);
    s.start(T, Math.random() * 3); s.stop(T + 7);
  }
  function burst(freq, q, dur, gain, pan, dist) { // splash and similar
    const T = now(), s = ac.createBufferSource(); s.buffer = noiseBuf; const bp = filt('bandpass', freq, q), lp = filt('lowpass', Math.max(500, 18000 / (1 + dist / 150))), g = gainNode(0), p = ac.createStereoPanner(); p.pan.value = pan;
    chain(s, bp, lp, g, p, master); g.gain.setValueAtTime(gain, T); g.gain.exponentialRampToValueAtTime(0.0005, T + dur); s.start(T, Math.random() * 3); s.stop(T + dur + 0.05);
  }
  function horn(gain, pan, dist) {
    const T = now(), d = 0.25 + Math.random() * 0.5, g = gainNode(0), lp = filt('lowpass', Math.max(600, 12000 / (1 + dist / 150))), p = ac.createStereoPanner(); p.pan.value = pan; chain(g, lp, p, master);
    for (const f of [415, 520]) { const o = ac.createOscillator(); o.type = 'square'; o.frequency.value = f * (0.95 + Math.random() * 0.1); o.connect(g); o.start(T); o.stop(T + d + 0.05); }
    g.gain.setValueAtTime(0, T); g.gain.linearRampToValueAtTime(gain * 0.25, T + 0.02); g.gain.setValueAtTime(gain * 0.25, T + d - 0.03); g.gain.linearRampToValueAtTime(0, T + d);
  }
  // formant voice: glottal sawtooth with vibrato through three resonances; segments [kind, dur, [F1,F2,F3], pitch multiplier]
  const V = { eh: [580, 1800, 2600], l: [360, 1300, 2600], o: [500, 900, 2500], er: [490, 1350, 1700], ee: [300, 2300, 3000], aa: [850, 1250, 2800], uh: [620, 1200, 2550] };
  const PHRASES = [
    [['h', 0.08, V.eh], ['v', 0.34, V.eh, 1.15], ['v', 0.07, V.l, 1.0], ['s', 0.09], ['p', 0.035, V.eh]],                                     // "help!"
    [['h', 0.07, V.eh], ['v', 0.22, V.eh, 1.1], ['v', 0.05, V.l, 1], ['s', 0.07], ['p', 0.03, V.eh], ['s', 0.12], ['h', 0.07, V.eh], ['v', 0.5, V.eh, 1.3], ['v', 0.08, V.l, 1.1], ['s', 0.08], ['p', 0.035, V.eh]], // "help! heeelp!"
    [['v', 0.16, V.o, 1.0], ['v', 0.12, V.er, 1.05], ['s', 0.03], ['h', 0.06, V.ee], ['v', 0.42, V.ee, 1.25], ['v', 0.1, V.er, 1.1]],             // "over here!"
    [['h', 0.06, V.uh], ['v', 0.2, V.uh, 1.1], ['s', 0.05], ['v', 0.35, V.ee, 1.3]],                                                            // "hey! ...ee"
  ];
  function shout(p, gain, pan, dist, crit) {
    const T0 = now(), base = p.voice, g = gainNode(0), lp = filt('lowpass', Math.max(700, 16000 / (1 + dist / 120))), pn = ac.createStereoPanner(); pn.pan.value = pan;
    const out = gainNode(gain); chain(g, lp, out, pn, master); const vs = gainNode(0.35); pn.connect(vs); vs.connect(verbIn);
    const glot = ac.createOscillator(); glot.type = 'sawtooth'; const vib = ac.createOscillator(), vg = gainNode(base * 0.025); vib.frequency.value = 5.5 + Math.random() * 2; vib.connect(vg); vg.connect(glot.frequency);
    const noise = ac.createBufferSource(); noise.buffer = noiseBuf;
    const vgain = gainNode(0), ngain = gainNode(0); glot.connect(vgain); noise.connect(ngain);
    const F = [0, 1, 2].map(i => { const b = filt('bandpass', 500, [8, 11, 12][i]); vgain.connect(b); ngain.connect(b); const bg = gainNode([1.0, 0.55, 0.3][i]); b.connect(bg); bg.connect(g); return b; });
    let T = T0 + 0.02; const segs = crit && Math.random() < 0.5 ? [['v', 0.9 + Math.random() * 0.5, V.aa, 1.9], ['v', 0.25, V.aa, 1.5]] : PHRASES[(Math.random() * PHRASES.length) | 0];
    glot.frequency.setValueAtTime(base, T);
    for (const [k, d, f, pm] of segs) {
      if (f) F.forEach((b, i) => b.frequency.setTargetAtTime(f[i] * (base > 200 ? 1.15 : 1), T, 0.015));
      if (k === 'v') { vgain.gain.setTargetAtTime(1, T, 0.02); ngain.gain.setTargetAtTime(0.03, T, 0.02); glot.frequency.linearRampToValueAtTime(base * (pm || 1) * (crit ? 1.25 : 1), T + d * 0.4); glot.frequency.linearRampToValueAtTime(base * (pm || 1) * 0.85, T + d); }
      else if (k === 'h' || k === 'p') { vgain.gain.setTargetAtTime(0, T, 0.01); ngain.gain.setTargetAtTime(k === 'h' ? 0.6 : 0.9, T, 0.005); }
      else { vgain.gain.setTargetAtTime(0, T, 0.01); ngain.gain.setTargetAtTime(0, T, 0.01); }
      T += d;
    }
    vgain.gain.setTargetAtTime(0, T, 0.03); ngain.gain.setTargetAtTime(0, T, 0.03);
    g.gain.setValueAtTime(1, T0);
    glot.start(T0); vib.start(T0); noise.start(T0, Math.random() * 3); for (const n of [glot, vib, noise]) n.stop(T + 0.3);
  }

  // ---------- per frame
  const clk = { horn: 2, splash: 0, shout: 0.5 }; let wet = 0;
  const sirenAssign = [null, null, null];
  function update(e) {
    if (!started || !on) return; if (ac.state === 'suspended') ac.resume();
    const dt = Math.min(0.1, e.dt || 0.016), T = now(), Lx = e.lx, Ly = e.ly, Lz = e.lz, ref = 70 + e.viewDist * 0.12;
    const pos = (x, y, z) => { const dxx = x - Lx, dyy = y - Ly, dzz = (z || 0) - Lz, d = Math.sqrt(dxx * dxx + dyy * dyy + dzz * dzz); return [d, e.panOf(x, y)]; };
    const fall = (d, r) => 1 / (1 + (d / r) * (d / r));
    // rain and thunder
    // rain only while it is actually raining (silent below 0.02″/h); roads stay wet and hiss under tyres for a while after
    const r = e.paused || e.rain < 0.02 ? 0 : Math.min(1.5, e.rain / 1.5);
    voices.patter.gain.setTargetAtTime(0.10 * Math.min(1, r * 4) * Math.sqrt(r), T, 0.4); voices.roar.gain.setTargetAtTime(0.22 * r, T, 0.4); voices.drip.gain.setTargetAtTime(0.05 * Math.min(1, r * 3), T, 0.4);
    wet = Math.max(r > 0 ? 1 : 0, wet - dt / 60);
    // rushing water near the view (depth × speed around the point the camera looks at), louder when the camera is low
    const near = fall(Math.max(0, Lz - e.groundZ), 250 + ref);
    voices.rush.gain.setTargetAtTime(e.paused ? 0 : Math.min(0.5, e.flow * 0.6) * near, T, 0.4);
    // traffic: bed from all moving cars around, plus the nearest one up close; tyre hiss louder in the wet
    let bed = 0, best = null, bd = 1e9;
    for (const c of e.cars) { if (c[3] !== 0 && c[3] !== 1) continue; const [d] = pos(c[0], c[1], 0); bed += fall(d, ref * 2); if (d < bd) { bd = d; best = c; } }
    voices.traffic.gain.setTargetAtTime(Math.min(0.25, bed * 0.02), T, 0.5); voices.hiss.gain.setTargetAtTime(0.35 * wet, T, 0.5);
    if (best && !e.paused) { const [d, pan] = pos(best[0], best[1], 0); setSpatial(voices.car, 0.35 * fall(d, 40 + e.viewDist * 0.04), pan, d); voices.carOsc.frequency.setTargetAtTime(best[3] ? 34 : 48 + 12 * Math.sin(T * 0.7), T, 0.3); }
    else setSpatial(voices.car, 0, 0, 1e3);
    // splashes from cars driving through water, horns from drivers stuck at the water
    clk.splash -= dt; clk.horn -= dt;
    if (!e.paused && clk.splash <= 0) { clk.splash = 0.4; for (const c of e.cars) if (c[3] === 1) { const [d, pan] = pos(c[0], c[1], 0); const a = fall(d, ref); if (a > 0.05 && Math.random() < 0.4) { burst(900 + Math.random() * 900, 0.6, 0.35 + Math.random() * 0.3, 0.25 * a, pan, d); break; } } }
    if (!e.paused && clk.horn <= 0) { clk.horn = 1.5 + Math.random() * 4; let k = 0; for (const c of e.cars) if (c[3] === 4) { const [d, pan] = pos(c[0], c[1], 0); const a = fall(d, ref * 1.5); if (a > 0.04 && Math.random() < 0.25) { horn(a, pan, d); if (++k > 1) break; } } }
    // sirens on the three nearest emergency vehicles on calls
    const act = e.units.filter(u => u[4]).map(u => { const [d, pan] = pos(u[0], u[1], 0); return { u, d, pan }; }).sort((a, b) => a.d - b.d).slice(0, 3);
    voices.sirens.forEach((v, i) => { const s = act[i]; if (!s || e.paused) { setSpatial(v, 0, 0, 1e3, 0.3); return; }
      const fire = s.u[3] === 1, kind = fire ? 'fire' : 'amb'; if (v.kind !== kind) { v.kind = kind; v.lfo.frequency.setValueAtTime(fire ? 3.1 : 0.22, T); }
      setSpatial(v, 0.22 * fall(s.d, 250 + e.viewDist * 0.25), s.pan, s.d, 0.2); });
    // helicopter
    if (e.heli && !e.paused) { const [d, pan] = pos(e.heli[0], e.heli[1], e.heli[2]); setSpatial(voices.heli, 0.9 * fall(d, 300 + e.viewDist * 0.2), pan, d); } else setSpatial(voices.heli, 0, 0, 1e3, 0.5);
    // boats
    let nb = null, nbd = 1e9; for (const b of e.boats) { const [d] = pos(b[0], b[1], 0); if (d < nbd) { nbd = d; nb = b; } }
    if (nb && !e.paused) { const [d, pan] = pos(nb[0], nb[1], 0); setSpatial(voices.boat, 0.3 * fall(d, 120 + e.viewDist * 0.08), pan, d); } else setSpatial(voices.boat, 0, 0, 1e3, 0.5);
    // people calling for help: the nearest few, more often when they are in danger
    clk.shout -= dt;
    if (!e.paused && clk.shout <= 0) { clk.shout = 0.35;
      const cand = []; for (const p of e.people) { const [d, pan] = pos(p.x, p.y, 1.5); const a = fall(d, 60 + e.viewDist * 0.06); if (a > 0.03) cand.push({ p, d, pan, a }); }
      cand.sort((a, b) => b.a - a.a); let n = 0;
      for (const c of cand.slice(0, 6)) if (Math.random() < (c.p.crit ? 0.35 : 0.15) && n < 2) { shout(c.p, 0.9 * c.a, c.pan, c.d, c.p.crit); n++; }
    }
  }
  return {
    get on() { return on; }, get started() { return started; },
    start() { init(); if (ac.state === 'suspended') ac.resume(); },
    setOn(v) { on = v; if (ac) master.gain.setTargetAtTime(on ? vol : 0, ac.currentTime, 0.1); },
    thunder(dist) { if (started && on) thunder(dist); },
    setVolume(v) { vol = v; if (ac && on) master.gain.setTargetAtTime(vol, ac.currentTime, 0.1); },
    update,
  };
}
