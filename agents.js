// People, vehicles, emergency services, volunteer boats and the helicopter rescue game.
// Pure logic in local site metres (x east, y south); rendering lives in index.html.
// Flood effects use the model's depth d and velocity v at each agent:
//   vehicles slow in >=15 cm, stall at >=30 cm (1 ft) and float away in >=60 cm of moving water;
//   people are stranded at >=30 cm; danger uses the flood hazard rating HR = d (v + 0.5) (Defra/EA FD2321):
//   walking in HR >= 1.25 can knock someone over and sweep them away; exposure to dangerous water accumulates in
//   model time and ~60 min of it is fatal (people swept away last far less).
// How people react follows flood-behaviour studies: most shelter at home and call for help when water comes in,
// about a quarter leave early for higher ground, and a minority (sightseers, people driving or wading through water)
// take risks; most drivers turn around at a flooded road, some drive in and stall, and drivers of stalled cars climb
// onto the roof or wade out. Once the water is down and slow, everyone who survived moves on, and cars that only
// stood in shallow water restart.
export const LIMIT = 3600; // model seconds of dangerous exposure before drowning
export const CAR_VALUE = 22000; // average vehicle value, 2021 US$

export function createAgents(D, lanes, opt) {
  const W = D.W, H = D.H, dx = D.dx, rnd = mulberry(opt.seed || 7);
  // ---------- lane graph
  const nN = lanes.nx.length, nS = lanes.a.length, adj = Array.from({ length: nN }, () => []);
  for (let s = 0; s < nS; s++) { adj[lanes.a[s]].push(s); if (!lanes.ow[s]) adj[lanes.b[s]].push(s); }
  const segLen = new Float32Array(nS);
  for (let s = 0; s < nS; s++) segLen[s] = Math.hypot(lanes.nx[lanes.b[s]] - lanes.nx[lanes.a[s]], lanes.ny[lanes.b[s]] - lanes.ny[lanes.a[s]]) || 1;
  // bridge decks (real OSM bridges): lane segments on a deck only flood when water rises over the deck
  const deck = new Float32Array(nS).fill(NaN); for (const [sg, cm] of (opt.bridges || [])) if (sg < deck.length) deck[sg] = cm / 100;
  const SPEED = [110, 90, 70, 60, 50, 35, 20]; // visual m/s (sped up so traffic reads at map scale)
  const other = (s, n) => lanes.a[s] === n ? lanes.b[s] : lanes.a[s];
  const nearestNode = (x, y) => { let b = -1, bd = 1e18; for (let i = 0; i < nN; i++) { const d2 = (lanes.nx[i] - x) ** 2 + (lanes.ny[i] - y) ** 2; if (d2 < bd) { bd = d2; b = i; } } return [b, Math.sqrt(bd)]; };
  // ---------- environment sampling (set each frame by the page)
  let S = null, rainNow = 0, simRate = 1, rate = 1, DT = 0; // S = { d, eta, vx, vy }, rainNow in in/h; rate = model seconds per real second (the playback speed)
  // everything moves at its real speed in model time, so at real-time playback a car drives at 30 mph and a person walks at 3 mph
  const adv = (visual, real) => real * rate * DT;
  const REAL = [29, 25, 20, 16, 13, 11, 7];   // m/s by road class: 65, 55, 45, 35, 30, 25, 15 mph
  const cell = (x, y) => Math.min(H - 1, Math.max(0, (y / dx) | 0)) * W + Math.min(W - 1, Math.max(0, (x / dx) | 0));
  const depth = (x, y) => S ? S.d[cell(x, y)] : 0;
  const vel = (x, y) => { if (!S || !S.vx) return [0, 0]; const k = cell(x, y); return [S.vx[k], S.vy[k]]; };
  const segDepth = (s, x, y) => { const z = deck[s]; if (z !== z) return depth(x, y); if (!S || !S.eta) return 0; const k = cell(x, y); return S.d[k] > 0.01 ? Math.max(0, S.eta[k] - z) : 0; };
  const segMid = s => [(lanes.nx[lanes.a[s]] + lanes.nx[lanes.b[s]]) / 2, (lanes.ny[lanes.a[s]] + lanes.ny[lanes.b[s]]) / 2];
  const stats = { carsStalled: 0, carsSwept: 0, carsWaiting: 0, carsRestarted: 0, turnedAround: 0, droveIn: 0, carsDamaged: 0, carDamageUSD: 0,
    stranded: 0, critical: 0, rescuedGround: 0, rescuedBoat: 0, rescuedAir: 0, lost: 0, swept: 0, everStranded: 0, evacuated: 0, sheltering: 0,
    walkedOut: 0, returnedHome: 0, boats: 0, crewsBusy: 0, abandonedCars: 0 };

  // ---------- high ground: each home's nearest spot at least 1 m higher and out of the FEMA zone (for people who evacuate on foot)
  const zc = k => D.zArr[k] / 100;
  function refugeFor(x, y) {
    const i0 = Math.min(H - 1, Math.max(0, (y / dx) | 0)), j0 = Math.min(W - 1, Math.max(0, (x / dx) | 0)), z0 = zc(i0 * W + j0);
    for (let r = 2; r <= 30; r++) { let best = null, bz = -1e9;
      for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2 + r, i = Math.round(i0 + Math.sin(a) * r), j = Math.round(j0 + Math.cos(a) * r);
        if (i < 0 || j < 0 || i >= H || j >= W) continue; const c = i * W + j; if (D.chArr[c] || D.femaArr[c]) continue; const z = zc(c); if (z >= z0 + 1 && z > bz) { bz = z; best = [(j + 0.5) * dx, (i + 0.5) * dx]; } }
      if (best) return best; }
    return null;
  }

  // ---------- vehicles: moving traffic plus cars parked along residential streets
  const nCars = Math.min(opt.cars || 700, Math.floor(nS / 12)), nParked = Math.min(opt.parked || 450, Math.floor(nS / 10));
  // vehicle models (index into vehicles.bin): sedan, suv, hatch, sports, lux, van, truck, delivery, taxi, police; cumulative shares
  const MIX = [[0, 0.30], [1, 0.50], [2, 0.60], [3, 0.65], [4, 0.73], [5, 0.81], [6, 0.91], [7, 0.94], [8, 0.97], [9, 1.01]], PAINT = 10;
  const pickModel = () => { const r = rnd(); let m = 0; for (const [k, w] of MIX) { m = k; if (r < w) break; } return m; };
  const cars = [];
  // state: 0 driving, 1 slowed, 2 stalled, 3 swept away, 4 stopped short of water / pulled over, 5 parked, 6 written off (flooded, left where it stopped)
  for (let i = 0; i < nCars; i++) { const s = (rnd() * nS) | 0; const fwd = lanes.ow[s] ? 1 : (rnd() < 0.5 ? 1 : -1);
    cars.push({ s, dir: fwd, t: rnd(), x: 0, y: 0, yaw: 0, state: 0, col: (rnd() * PAINT) | 0, spin: 0, m: pickModel(), deck: NaN, pk: 0, risk: rnd(), wait: 0, dry: 0, occ: true, side: 0 }); }
  const resSeg = []; for (let s = 0; s < nS; s++) if (lanes.cls[s] >= 4 && segLen[s] > 25 && deck[s] !== deck[s]) resSeg.push(s);
  for (let i = 0; i < nParked && resSeg.length; i++) { const s = resSeg[(rnd() * resSeg.length) | 0];
    cars.push({ s, dir: 1, t: 0.1 + rnd() * 0.8, x: 0, y: 0, yaw: 0, state: 5, col: (rnd() * PAINT) | 0, spin: 0, m: pickModel() % 7, deck: NaN, pk: 0, risk: rnd(), wait: 0, dry: 0, occ: false, side: rnd() < 0.5 ? 4 : -4 }); }
  function carPos(c) { const a = c.dir > 0 ? lanes.a[c.s] : lanes.b[c.s], b = other(c.s, a), ax = lanes.nx[a], ay = lanes.ny[a], bx = lanes.nx[b], by = lanes.ny[b];
    c.yaw = Math.atan2(by - ay, bx - ax); const L = segLen[c.s];
    c.x = ax + (bx - ax) * c.t - (by - ay) / L * c.side; c.y = ay + (by - ay) * c.t + (bx - ax) / L * c.side; c.deck = c.side ? NaN : deck[c.s]; return b; }
  cars.forEach(carPos);
  function driverOut(c, d) { // the driver of a stalled or swept car: climbs on the roof, wades out, or is swept away with it
    if (!c.occ) return; c.occ = false; stats.abandonedCars++;
    const p = newPerson(c.x, c.y, c.x + (rnd() - 0.5) * 300, c.y + (rnd() - 0.5) * 300, rnd() < 0.5 ? 'risky' : 'stay'); p.fromCar = true; p.x = c.x + 2; p.y = c.y + 2;
    if (c.state === 3) { p.state = 'swept'; stats.swept++; }
    else if (d >= 0.6) { p.state = 'stranded'; p.roof = true; stats.everStranded++; }
    else { p.state = 'wade'; const r = refugeFor(c.x, c.y); if (r) { p.tx = r[0]; p.ty = r[1]; p.refuge = r; } else { p.state = 'stranded'; stats.everStranded++; } }
  }
  function stepCar(c, dt, simDt) {
    if (c.state === 5 || c.state === 6) { // parked or written off: floats away in deep moving water
      const d = segDepth(c.s, c.x, c.y); if (d > c.pk) c.pk = d;
      if (d >= 0.6) { const [u, v] = vel(c.x, c.y); if (Math.hypot(u, v) > 0.8) { c.state = 3; stats.carsSweptEver = (stats.carsSweptEver || 0) + 1; } }
      else if (c.state === 5 && c.pk < 0.3 && d < 0.02 && rainNow < 0.05 && S && rnd() < dt * rate / 3600 * 0.15) { c.state = 0; c.side = 0; c.occ = true; } // owner heads out again
      return;
    }
    if (c.state === 3) { const d = depth(c.x, c.y); if (d > c.pk) c.pk = d;
      if (d >= 0.3) { const [u, v] = vel(c.x, c.y), sw = adv(40, 1); c.x += u * sw; c.y += v * sw; c.spin += dt * 0.8; c.yaw += dt * 0.8 * Math.min(1, Math.hypot(u, v)); }
      c.deck = NaN; return; }
    const d = segDepth(c.s, c.x, c.y); if (d > c.pk) c.pk = d;
    if (d >= 0.6) { const [u, v] = vel(c.x, c.y); if (Math.hypot(u, v) > 0.4) { c.state = 3; stats.carsSweptEver = (stats.carsSweptEver || 0) + 1; driverOut(c, d); return; } }
    if (c.state === 2) { // stalled: waits for the water to go down and stay down
      if (d < 0.05) { c.dry += simDt; if (c.dry > 1800) { if (c.pk < 0.45) { c.state = 0; c.occ = true; stats.carsRestarted++; } else c.state = 6; } } else c.dry = 0;
      if (c.occ && d >= 0.45) driverOut(c, d);
      return; }
    if (d >= 0.3) { c.state = 2; c.dry = 0; if (rnd() < (d >= 0.45 ? 0.8 : 0.35)) driverOut(c, d); return; }
    if (c.state === 4) { // stopped short of the water: wait for the road ahead to drain, or turn around
      c.wait -= dt * Math.max(1, rate / 30); if (c.wait > 0) return;
      const [ax, ay] = ahead(c, 30); if (segDepth(c.s, ax, ay) < 0.15) c.state = 0;
      else if (rnd() < 0.3 && (!lanes.ow[c.s] || (c.tries = (c.tries || 0) + 1) > 3)) { c.dir = -c.dir; c.t = 1 - c.t; c.state = 0; c.tries = 0; stats.turnedAround++; } else { c.wait = 2 + rnd() * 3; return; }
    }
    c.state = d >= 0.15 ? 1 : 0;
    // look ahead: most drivers stop or turn around at water they can see is deep ("turn around, don't drown"); a few drive on
    if (c.state === 0) { const [ax, ay] = ahead(c, 35); const da = segDepth(c.s, ax, ay);
      if (da >= 0.25 && !c.cleared) { if (c.risk < 0.88) { if (!lanes.ow[c.s] && rnd() < 0.6) { c.dir = -c.dir; c.t = 1 - c.t; stats.turnedAround++; } else { c.state = 4; c.wait = 2 + rnd() * 3; carPos(c); return; } }
        else { c.cleared = true; stats.droveIn++; } } }
    // real speed in model time; when playing fast, traffic is capped at a legible on-screen speed (it is scenery, not timing)
    let move = Math.min(REAL[lanes.cls[c.s]] * rate, SPEED[lanes.cls[c.s]]) * (c.state ? 0.35 : 1) * dt;
    while (move > 0) {
      const rem = (1 - c.t) * segLen[c.s];
      if (move < rem) { c.t += move / segLen[c.s]; move = 0; break; }
      move -= rem; const end = c.dir > 0 ? lanes.b[c.s] : lanes.a[c.s];
      let opts = adj[end].filter(s => s !== c.s); if (!opts.length) opts = adj[end];
      if (!opts.length) { c.dir = -c.dir; c.t = 0; break; } // dead end: turn around
      const dry = opts.filter(s => { const [mx, my] = segMid(s); return segDepth(s, mx, my) < 0.15; });
      const pick = dry.length && c.risk < 0.9 ? dry : opts; const ns = pick[(rnd() * pick.length) | 0];
      c.s = ns; c.dir = lanes.a[ns] === end ? 1 : -1; c.t = 0; c.cleared = false;
    }
    carPos(c);
  }
  function ahead(c, m) { const a = c.dir > 0 ? lanes.a[c.s] : lanes.b[c.s], b = other(c.s, a), f = Math.min(1, c.t + m / segLen[c.s]);
    return [lanes.nx[a] + (lanes.nx[b] - lanes.nx[a]) * f, lanes.ny[a] + (lanes.ny[b] - lanes.ny[a]) * f]; }

  // ---------- people (placed at homes; more of them near flood-prone homes so rescues matter)
  const nPeople = opt.people || 900, people = [];
  const bx = D.bxm, by = D.bym, nb = bx.length;
  const prone = []; for (let i = 0; i < nb; i++) { const k = D.bcellA[i]; if (D.femaArr[k] || D.zArr[k] / 100 < (D.lowZ || 0)) prone.push(i); }
  function newPerson(hx, hy, tx, ty, kind) {
    const p = { hx, hy, x: hx, y: hy, tx, ty, wait: rnd() * 3, state: 'ok', exp: 0, hr: 0, d: 0, assigned: -1, id: people.length, yaw: rnd() * 6.28, phase: rnd() * 8, moving: false,
      kind, refuge: null, dryT: 0, roof: false, look: [(rnd() * 6) | 0, (rnd() * 5) | 0, (rnd() * 12) | 0, (rnd() * 8) | 0] };   // skin, hair, shirt, trousers palette indices
    people.push(p); return p;
  }
  for (let i = 0; i < nPeople; i++) {
    const b = prone.length && rnd() < (opt.game ? 0.7 : 0.45) ? prone[(rnd() * prone.length) | 0] : (rnd() * nb) | 0;
    const hx = bx[b] + (rnd() - 0.5) * 30, hy = by[b] + (rnd() - 0.5) * 30, r = rnd();
    const p = newPerson(hx, hy, hx, hy, r < 0.25 ? 'cautious' : r < 0.82 ? 'stay' : 'risky'); p.home = b;
  }
  const walkTo = (p, sp, dt) => { const dd = Math.hypot(p.tx - p.x, p.ty - p.y); if (dd < 2) return true; const st = Math.min(dd, adv(sp, sp * 0.22));   // 6 visual m/s ~ 1.3 m/s walking
    p.x += (p.tx - p.x) / dd * st; p.y += (p.ty - p.y) / dd * st; p.yaw = Math.atan2(p.ty - p.y, p.tx - p.x); p.moving = true; p.phase += st * 1.3; return false; };
  function stepPerson(p, dt, simDt) {
    p.moving = false;
    if (p.state === 'onboard' || p.state === 'lost') return;
    const d = depth(p.x, p.y), [u, v] = vel(p.x, p.y), sp = Math.hypot(u, v), hr = d * (sp + 0.5); p.hr = hr; p.d = d;
    const dHome = depth(p.hx, p.hy), calm = rainNow < 0.05;
    switch (p.state) {
      case 'rescued': // in a shelter or hospital; comes home once the house has been dry for a while after the storm
        if (dHome < 0.05 && calm) { p.dryT += simDt; if (p.dryT > 4 * 3600 && rnd() < dt * rate / 3600) { p.state = 'ok'; p.x = p.hx; p.y = p.hy; p.exp = 0; stats.returnedHome++; } } else p.dryT = 0; return;
      case 'indoor': // sheltering at home; the cautious leave for higher ground when water reaches the yard
        if (dHome >= 0.3) { p.state = 'stranded'; p.x = p.hx; p.y = p.hy; p.atHome = true; stats.everStranded++; }
        else if (dHome >= 0.1 && !p.decided) { p.decided = true; if (p.kind === 'cautious' || rnd() < 0.15) { const r = refugeFor(p.hx, p.hy); if (r) { p.state = 'evac'; p.refuge = r; p.tx = r[0] + (rnd() - 0.5) * 20; p.ty = r[1] + (rnd() - 0.5) * 20; stats.evacuated++; } } }
        else if (calm && dHome < 0.1 && rnd() < dt * rate / 3600 * 0.4) p.state = 'ok';
        return;
      case 'look': // sightseers walk to the water's edge and watch; the bolder ones wade in
        if (d >= 0.1) { if (p.kind === 'risky' && rnd() < 0.3 && !p.decided) { p.decided = true; p.state = 'wade'; p.tx = p.x + (p.tx - p.hx) * 0.5; p.ty = p.y + (p.ty - p.hy) * 0.5; return; }
          p.state = 'watch'; p.wait = 600 + rnd() * 1200; return; }
        if (walkTo(p, 6, dt)) { p.state = 'watch'; p.wait = 600 + rnd() * 1200; } return;
      case 'watch':
        p.phase += dt; p.wait -= dt * rate;   // watches for 10–30 model minutes if (d >= 0.3) { p.state = 'stranded'; stats.everStranded++; return; }
        if (p.wait <= 0) { p.state = 'return'; p.tx = p.hx; p.ty = p.hy; } return;
      case 'swept': { // carried by the current: may grab something or reach shallow water, or drown
        const sw = adv(30, 1); p.x = Math.min(W * dx - 5, Math.max(5, p.x + u * sw)); p.y = Math.min(H * dx - 5, Math.max(5, p.y + v * sw)); p.phase += dt * 6;
        p.exp += simDt * 2;
        if (p.exp >= LIMIT) { p.state = 'lost'; stats.lost++; logLoss(); return; }
        if (d < 0.3) { p.state = 'stranded'; p.roof = false; stats.everStranded++; return; }
        if (rnd() < simDt / 3600 * 3) { p.state = 'stranded'; stats.everStranded++; } // caught a tree or a fence
        return; }
      case 'stranded': {
        p.phase += dt * 5;
        // at home people can go upstairs or into the attic; outside, or in a car, the water itself is the danger
        const f = p.atHome ? (d >= 2.4 ? 1 : d >= 1.5 ? 0.3 : 0) : (hr >= 2 ? 2 : hr >= 1.25 ? 1 : hr >= 0.75 ? 0.35 : d >= 0.9 ? 0.5 : 0);
        p.exp += simDt * f;
        if (p.exp >= LIMIT) { p.state = 'lost'; stats.lost++; logLoss(); return; }
        if (!p.atHome && !p.roof && hr >= 1.5 && rnd() < simDt / 3600 * 2) { p.state = 'swept'; stats.swept++; p.assigned = -1; return; }
        // the water has gone down and slowed: safe to move again
        if (d < 0.1 && sp < 0.3) { p.dryT += simDt; if (p.dryT > 900) { p.state = p.atHome ? 'ok' : 'return'; p.assigned = -1; p.roof = false; p.atHome = false; p.tx = p.hx; p.ty = p.hy; stats.walkedOut++; } }
        else p.dryT = 0;
        return; }
      case 'evac': case 'wade': {
        const slow = d >= 0.1 ? 2.5 : 6; if (d >= 0.1) p.state = 'wade'; else if (p.state === 'wade') p.state = 'evac';
        if (hr >= 1.25 && rnd() < simDt / 3600 * (p.kind === 'risky' ? 4 : 2.5)) { p.state = 'swept'; stats.swept++; return; }
        if (d >= (p.kind === 'risky' ? 0.7 : 0.5)) { p.state = 'stranded'; stats.everStranded++; return; }
        p.exp += simDt * (hr >= 1.25 ? 0.5 : 0);
        if (walkTo(p, slow, dt)) { if (!p.refuge) { p.state = 'return'; p.tx = p.hx; p.ty = p.hy; } else { p.state = 'safe'; p.wait = 0; } } return; }
      case 'safe': // on high ground, watching; goes home when the house is clear
        if (dHome < 0.05 && calm) { p.dryT += simDt; if (p.dryT > 2 * 3600) { p.state = 'return'; p.tx = p.hx; p.ty = p.hy; } } else p.dryT = 0;
        p.wait -= dt; if (p.wait <= 0 && Math.hypot(p.tx - p.x, p.ty - p.y) < 2) { p.tx = p.x + (rnd() - 0.5) * 20; p.ty = p.y + (rnd() - 0.5) * 20; p.wait = 3 + rnd() * 6; }
        walkTo(p, 2, dt); return;
      case 'return':
        if (d >= 0.3) { p.state = 'stranded'; stats.everStranded++; return; }
        if (walkTo(p, d >= 0.1 ? 2.5 : 6, dt)) { p.state = 'ok'; stats.returnedHome++; } return;
    }
    // 'ok': out and about near home
    if (d >= 0.3) { p.state = 'stranded'; stats.everStranded++; return; }
    if (dHome >= 0.1 || d >= 0.1) { // water is coming
      if (!p.decided && (p.kind === 'cautious' || (p.kind === 'stay' && dHome >= 0.2 && rnd() < 0.3))) { p.decided = true; const r = refugeFor(p.hx, p.hy); if (r) { p.state = 'evac'; p.refuge = r; p.tx = r[0] + (rnd() - 0.5) * 20; p.ty = r[1] + (rnd() - 0.5) * 20; stats.evacuated++; return; } }
      if (p.kind === 'stay') { p.state = 'indoor'; p.x = p.hx; p.y = p.hy; return; }
    }
    if (rainNow > 0.4 && p.kind !== 'risky' && rnd() < dt * rate / 300) { p.state = 'indoor'; p.x = p.hx; p.y = p.hy; return; } // heavy rain: most go indoors
    if (p.kind === 'risky' && d < 0.1 && S && rnd() < dt * rate / 3600 * 0.5) { // sightseers walk to look at the water
      let wk = -1; for (let k = 0; k < 12; k++) { const a = rnd() * 6.28, r = 40 + rnd() * 200, x = p.hx + Math.cos(a) * r, y = p.hy + Math.sin(a) * r; if (depth(x, y) >= 0.2) { wk = 1; p.tx = x; p.ty = y; break; } }
      if (wk > 0) { p.wait = 0; p.state = 'look'; return; }
    }
    p.wait -= dt;
    if (p.wait <= 0) { if (walkTo(p, 6, dt)) { p.tx = p.hx + (rnd() - 0.5) * 80; p.ty = p.hy + (rnd() - 0.5) * 80; p.wait = 1 + rnd() * 4; } }
  }
  function logLoss() { if (game.active) { game.score -= 50; game.lost++; game.log('Lost one person to the water', 'bad'); } }

  // ---------- emergency services: ambulances at ERs, high-water fire trucks at fire stations, volunteer boats ("Cajun Navy")
  const units = [];
  const bases = (D.hosp || []).map(h => ({ x: h.x, y: h.y, kind: h.kind === 'fire' ? 'fire' : 'amb', name: h.name })).concat((D.fire || []).map(f => ({ x: f.x, y: f.y, kind: 'fire', name: f.name || 'Fire station' })));
  const uniq = []; for (const b of bases) if (!uniq.some(u => Math.hypot(u.x - b.x, u.y - b.y) < 150)) uniq.push(b);
  for (const b of uniq.slice(0, 10)) { const [n] = nearestNode(b.x, b.y); for (let k = 0; k < 2; k++)
    units.push({ kind: b.kind, cap: b.kind === 'amb' ? 2 : 6, wade: b.kind === 'amb' ? 0.3 : 0.6, flash: 0, home: n, node: n, x: lanes.nx[n], y: lanes.ny[n], yaw: 0, path: null, pi: 0, t: 0, target: null, load: [], busy: 0, state: 'idle', base: b.name }); }
  const helipads = uniq.map(b => ({ x: b.x, y: b.y, name: b.name }));
  const blockedA = new Uint8Array(nS), blockedF = new Uint8Array(nS);
  function updateBlocked() { for (let s = 0; s < nS; s++) { const a = lanes.a[s], b = lanes.b[s], [mx, my] = segMid(s);
    const dm = Math.max(segDepth(s, lanes.nx[a], lanes.ny[a]), segDepth(s, lanes.nx[b], lanes.ny[b]), segDepth(s, mx, my)); blockedA[s] = dm >= 0.3 ? 1 : 0; blockedF[s] = dm >= 0.6 ? 1 : 0; } }
  function route(src, blocked) { // Dijkstra over open lanes; returns {dist, prev}
    const dist = new Float64Array(nN).fill(Infinity), prev = new Int32Array(nN).fill(-1), hk = [], hv = [];
    const push = (k, v) => { hk.push(k); hv.push(v); let i = hk.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (hv[p] <= hv[i]) break; [hk[p], hk[i]] = [hk[i], hk[p]]; [hv[p], hv[i]] = [hv[i], hv[p]]; i = p; } };
    dist[src] = 0; push(src, 0);
    while (hk.length) { const u = hk[0], du = hv[0], lk = hk.pop(), lv = hv.pop(); if (hk.length) { hk[0] = lk; hv[0] = lv; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < hk.length && hv[l] < hv[m]) m = l; if (r < hk.length && hv[r] < hv[m]) m = r; if (m === i) break; [hk[m], hk[i]] = [hk[i], hk[m]]; [hv[m], hv[i]] = [hv[i], hv[m]]; i = m; } }
      if (du > dist[u]) continue;
      for (const s of adj[u]) { if (blocked[s]) continue; const v = other(s, u), nd = du + segLen[s] / SPEED[lanes.cls[s]]; if (nd < dist[v]) { dist[v] = nd; prev[v] = s; push(v, nd); } } }
    return { dist, prev };
  }
  const pathTo = (R, src, dst) => { const path = []; let n = dst; while (n !== src) { const s = R.prev[n]; if (s < 0) return null; path.push([s, n]); n = other(s, n); } return path.reverse(); };
  const personNode = new Map();
  const needy = p => (p.state === 'stranded' || p.state === 'swept') && p.assigned < 0;
  const urgency = p => p.state === 'swept' ? 3 : p.exp > 0 ? 2 : p.atHome ? 0.5 : 1;   // people in the water outside first, then people trapped at home
  function dispatch() {
    updateBlocked();
    const waiting = people.filter(p => needy(p) && p.state === 'stranded' && (p.d || 0) < 0.9);
    for (const u of units) {
      if (u.state !== 'idle' || u.load.length >= u.cap) continue;
      const B = u.kind === 'amb' ? blockedA : blockedF, R = route(u.node, B); let best = null, bt = Infinity;
      for (const p of waiting) { if (p.assigned >= 0 || (p.d || 0) >= u.wade + 0.3) continue; let pn = personNode.get(p.id); if (!pn || pn.x !== p.x) { pn = nearestNode(p.x, p.y); pn.x = p.x; personNode.set(p.id, pn); }
        if (pn[1] > 250) continue; const t = R.dist[pn[0]] / urgency(p); if (t < bt) { bt = t; best = p; } }
      if (best && isFinite(bt)) { const path = pathTo(R, u.node, personNode.get(best.id)[0]); if (path) { best.assigned = units.indexOf(u); u.target = best; u.path = path; u.pi = 0; u.t = 0; u.state = 'enroute'; continue; } }
      if (u.node !== u.home && (u.load.length || !waiting.some(p => p.assigned < 0))) { const path = pathTo(R, u.node, u.home); if (path && path.length) { u.path = path; u.pi = 0; u.t = 0; u.state = 'return'; }
        else if (u.load.length && depth(u.x, u.y) < 0.1) unloadUnit(u); }   // home cut off: hand people over to another crew on dry ground
    }
  }
  function stepUnit(u, dt) {
    u.flash += dt;
    if (u.state === 'onscene') { u.busy -= dt * rate; if (u.busy > 0) return;   // ~10 model minutes on scene
      const p = u.target; if (p && p.state === 'stranded') { p.state = 'onboard'; u.load.push(p); }
      // pick up anyone else stranded right there
      for (const q of people) if (u.load.length < u.cap && q.state === 'stranded' && Math.hypot(q.x - u.x, q.y - u.y) < 60 && (q.d || 0) < u.wade + 0.3) { q.state = 'onboard'; u.load.push(q); }
      u.target = null; u.state = 'idle'; return; }
    if (!u.path) { if (u.state === 'return' || (u.node === u.home && u.load.length)) unloadUnit(u); return; }
    const B = u.kind === 'amb' ? blockedA : blockedF; let move = adv(80, 13);   // ~30 mph through flooded streets
    while (move > 0 && u.pi < u.path.length) {
      const [s, to] = u.path[u.pi];
      if (B[s] && u.t === 0) { if (u.target) u.target.assigned = -1; u.target = null; u.path = null; u.state = 'idle'; return; } // road flooded since: reroute next round
      const L = segLen[s], rem = (1 - u.t) * L;
      if (move < rem) { u.t += move / L; move = 0; } else { move -= rem; u.t = 0; u.pi++; u.node = to; }
      const a = u.pi < u.path.length ? other(u.path[u.pi][0], u.path[u.pi][1]) : u.node, b = u.pi < u.path.length ? u.path[u.pi][1] : u.node;
      u.deck = u.pi < u.path.length ? deck[u.path[u.pi][0]] : NaN;
      u.x = lanes.nx[a] + (lanes.nx[b] - lanes.nx[a]) * u.t; u.y = lanes.ny[a] + (lanes.ny[b] - lanes.ny[a]) * u.t; if (a !== b) u.yaw = Math.atan2(lanes.ny[b] - lanes.ny[a], lanes.nx[b] - lanes.nx[a]);
    }
    if (u.pi >= u.path.length) { u.path = null; if (u.state === 'enroute') { if (u.target && u.target.state === 'stranded') { u.state = 'onscene'; u.busy = 600; } else { if (u.target) u.target.assigned = -1; u.target = null; u.state = 'idle'; } } else if (u.state === 'return') unloadUnit(u); else u.state = 'idle'; }
  }
  function unloadUnit(u) { for (const p of u.load) { p.state = 'rescued'; p.dryT = 0; p.exp = 0; p.assigned = -1; stats.rescuedGround++; if (game.active) game.log('Road crew brought someone to safety', 'good'); } u.load = []; u.state = 'idle'; }

  // volunteer and fire-department boats: launched from the nearest dry road to people in deep water, arriving over the first hours
  const boats = []; let firstSOS = -1, simClock = 0;
  const MAXB = opt.boats || 10;
  function launchNear(x, y) { let b = -1, bd = 1e18; for (let i = 0; i < nN; i++) { const dd = (lanes.nx[i] - x) ** 2 + (lanes.ny[i] - y) ** 2; if (dd < bd && dd < 2500 * 2500 && depth(lanes.nx[i], lanes.ny[i]) < 0.05) { bd = dd; b = i; } } return b; }
  function stepBoats(dt, simDt) {
    if (firstSOS < 0 && people.some(p => p.state === 'stranded' || p.state === 'swept')) firstSOS = simClock;
    if (firstSOS >= 0) { const want = Math.min(MAXB, Math.floor((simClock - firstSOS - 1800) / 1200) + 1); // first boat ~30 min after the first call, then one every 20 min
      while (boats.length < want) boats.push({ x: 0, y: 0, yaw: 0, state: 'wait', launch: null, load: [], target: null, busy: 0, cap: 6, on: false }); }
    stats.boats = boats.filter(b => b.on).length;
    for (const b of boats) {
      if (b.state === 'wait') { // pick the most urgent person in deep water (or anyone a truck can't reach), then launch nearby
        let best = null, bs = -1; for (const p of people) if (needy(p) && (p.d >= 0.6 || p.state === 'swept' || p.waitT > 600)) { const s = urgency(p) * 1000 + (p.waitT || 0) / 60 - (b.on ? Math.hypot(p.x - b.x, p.y - b.y) / 100 : 0); if (s > bs) { bs = s; best = p; } }
        if (!best) { if (b.load.length) b.state = 'back'; else if (b.on && !people.some(needy)) b.state = 'home'; continue; }
        const ln = launchNear(best.x, best.y); if (ln < 0) continue;
        if (!b.on) { b.on = true; b.x = lanes.nx[ln]; b.y = lanes.ny[ln]; }
        b.launch = [lanes.nx[ln], lanes.ny[ln]]; b.target = best; best.assigned = 1000 + boats.indexOf(b); b.state = 'go'; continue; }
      if (b.state === 'home') { if (people.some(needy)) b.state = 'wait'; continue; }
      const tgt = b.state === 'go' ? b.target : null, tx = tgt ? tgt.x : b.launch[0], ty = tgt ? tgt.y : b.launch[1];
      if (b.state === 'go' && (!tgt || (tgt.state !== 'stranded' && tgt.state !== 'swept'))) { b.target = null; b.state = b.load.length ? 'back' : 'wait'; continue; }
      const dd = Math.hypot(tx - b.x, ty - b.y), sp = depth(b.x, b.y) > 0.3 ? adv(45, 4) : adv(25, 2);   // boats ~8 knots, slower in shallows
      if (dd > 4) { b.yaw = Math.atan2(ty - b.y, tx - b.x); const st = Math.min(dd, sp); b.x += (tx - b.x) / dd * st; b.y += (ty - b.y) / dd * st; continue; }
      if (b.state === 'go') { b.busy += dt * rate; if (b.busy < 600) continue; b.busy = 0;   // ~10 model minutes to get people aboard
        for (const q of people) if (b.load.length < b.cap && (q.state === 'stranded' || q.state === 'swept') && Math.hypot(q.x - b.x, q.y - b.y) < 70) { q.state = 'onboard'; b.load.push(q); }
        b.target = null;
        // more people waiting close by? keep loading before heading back
        let nxt = null, nd = 400; for (const q of people) if (needy(q) && b.load.length < b.cap) { const e = Math.hypot(q.x - b.x, q.y - b.y); if (e < nd) { nd = e; nxt = q; } }
        if (nxt) { b.target = nxt; nxt.assigned = 1000 + boats.indexOf(b); } else b.state = 'back'; continue; }
      if (b.state === 'back') { b.busy += dt * rate; if (b.busy < 450) continue; b.busy = 0;
        for (const p of b.load) { p.state = 'rescued'; p.dryT = 0; p.exp = 0; p.assigned = -1; p.x = b.x; p.y = b.y; stats.rescuedBoat++; if (game.active) game.log('A boat brought people to dry ground', 'good'); }
        b.load = []; b.state = 'wait'; }
    }
  }

  // ---------- helicopter rescue game
  const game = { active: false, score: 0, rescued: 0, lost: 0, onboard: [], cap: 5, heli: null, msgs: [], target: null, ended: false,
    log(t, kind) { this.msgs.push({ t, kind, age: 0 }); if (this.msgs.length > 4) this.msgs.shift(); } };
  function startGame() {
    const pad = helipads[0] || { x: D.WM / 2, y: D.HM / 2 };
    Object.assign(game, { active: true, ended: false, score: 0, rescued: 0, lost: 0, onboard: [], msgs: [], target: null,
      heli: { x: pad.x, y: pad.y, alt: 120, yaw: -Math.PI / 2, vx: 0, vy: 0, rotor: 0, hoist: 0, hoistTarget: null, unload: 0 } });
    game.log('SOS received: fly to the pins, hover low to winch people up, land at an H helipad.', 'info');
  }
  function stepHeli(dt, input) {
    const h = game.heli; if (!h) return; h.rotor += dt * 40;
    // input: manual {fx, fy} in local metres per second direction, {up}; or autopilot towards game.target
    let ax = 0, ay = 0, wantAlt = h.alt;
    if (input && (input.fx || input.fy)) { ax = input.fx; ay = input.fy; game.target = null; }
    else if (game.target) { const dxx = game.target.x - h.x, dyy = game.target.y - h.y, dd = Math.hypot(dxx, dyy);
      if (dd > 15) { ax = dxx / dd; ay = dyy / dd; const slow = Math.min(1, dd / 400); ax *= slow; ay *= slow; } wantAlt = dd < 350 ? 45 : 140; }
    if (input && input.up) wantAlt = h.alt + input.up * 120 * dt * 4;
    const MAXV = 230; h.vx += (ax * MAXV - h.vx) * Math.min(1, dt * 2.2); h.vy += (ay * MAXV - h.vy) * Math.min(1, dt * 2.2);
    h.x = Math.min(D.WM - 20, Math.max(20, h.x + h.vx * dt)); h.y = Math.min(D.HM - 20, Math.max(20, h.y + h.vy * dt));
    if (Math.hypot(h.vx, h.vy) > 8) { const ty = Math.atan2(h.vy, h.vx); let dyaw = ty - h.yaw; while (dyaw > Math.PI) dyaw -= 2 * Math.PI; while (dyaw < -Math.PI) dyaw += 2 * Math.PI; h.yaw += dyaw * Math.min(1, dt * 3); }
    h.alt += (Math.max(25, Math.min(400, wantAlt)) - h.alt) * Math.min(1, dt * 1.6);
    const speed = Math.hypot(h.vx, h.vy);
    // winch: low, slow and close to a stranded person
    if (!h.hoistTarget && game.onboard.length < game.cap && h.alt < 90 && speed < 45) {
      let best = null, bd = 70; for (const p of people) if (p.state === 'stranded') { const d = Math.hypot(p.x - h.x, p.y - h.y); if (d < bd) { bd = d; best = p; } }
      if (best) { h.hoistTarget = best; h.hoist = 0; }
    }
    if (h.hoistTarget) {
      const p = h.hoistTarget; if (p.state !== 'stranded' || Math.hypot(p.x - h.x, p.y - h.y) > 90 || h.alt > 110) { h.hoistTarget = null; h.hoist = 0; }
      else { h.hoist += dt; if (h.hoist >= 2.2) { p.state = 'onboard'; p.remain = Math.max(0, 1 - p.exp / LIMIT); game.onboard.push(p); h.hoistTarget = null; h.hoist = 0;
        game.log(`Winched up 1 person (${game.onboard.length}/${game.cap} aboard)`, 'good'); if (game.target && game.target.p === p) game.target = null; } }
    }
    // unload at a helipad
    if (game.onboard.length && h.alt < 100) for (const pad of helipads) if (Math.hypot(pad.x - h.x, pad.y - h.y) < 140) {
      h.unload += dt; if (h.unload > 1) { h.unload = 0; const p = game.onboard.shift(); p.state = 'rescued'; stats.rescuedAir++; game.rescued++;
        const pts = 100 + Math.round(50 * (p.remain || 0)); game.score += pts; game.log(`Delivered to ${pad.name}: +${pts}`, 'good'); }
      break; }
  }
  function endGame() { if (!game.active) return; for (const p of game.onboard) { p.state = 'rescued'; stats.rescuedAir++; game.rescued++; game.score += 100; } game.onboard = []; game.active = false; game.ended = true; }

  // ---------- update loop
  let dispatchClock = 0, hold = false;   // hold: road crews and boats stand by while the player flies a solo mission
  function update(dt, state, simDt, input, env) {
    S = state; rainNow = env && env.rain != null ? env.rain : 0; simClock += simDt; DT = dt;
    if (dt > 0) simRate += (simDt / dt - simRate) * Math.min(1, dt * 2);
    rate = env && env.rate > 0 ? env.rate : Math.max(1, simRate);   // the chosen playback speed, or the measured one when running flat out
    for (const c of cars) stepCar(c, dt, simDt);
    for (const p of people) { if (p.state === 'stranded') p.waitT = (p.waitT || 0) + simDt; stepPerson(p, dt, simDt); }
    const held = hold && game.active;
    if (!held) { dispatchClock -= dt; if (S && dispatchClock <= 0) { dispatchClock = 1.2; dispatch(); }
      for (const u of units) stepUnit(u, dt);
      if (S) stepBoats(dt, simDt); }
    if (game.active) { stepHeli(dt, input); for (const m of game.msgs) m.age += dt; game.msgs = game.msgs.filter(m => m.age < 7); }
    let st = 0, sw = 0, wt = 0, dmg = 0, usd = 0; for (const c of cars) { if (c.state === 2) st++; if (c.state === 3) sw++; if (c.state === 4) wt++;
      if (c.pk >= 0.3 || c.state === 3) { dmg++; usd += c.state === 3 || c.pk >= 0.6 ? CAR_VALUE : c.pk >= 0.45 ? 0.6 * CAR_VALUE : 0.3 * CAR_VALUE; } }
    let sr = 0, cr = 0, sh = 0; for (const p of people) { if (p.state === 'stranded' || p.state === 'swept') { sr++; if (p.exp > 0 || p.state === 'swept') cr++; } if (p.state === 'indoor') sh++; }
    let busy = 0; for (const u of units) if (u.state !== 'idle' || u.load.length) busy++;
    Object.assign(stats, { carsStalled: st, carsSwept: sw, carsWaiting: wt, carsDamaged: dmg, carDamageUSD: usd, stranded: sr, critical: cr, sheltering: sh, crewsBusy: busy });
  }
  return { cars, people, units, boats, helipads, game, stats, update, startGame, endGame, nearestNode, lanes, LIMIT, deck,
    setHold(v) { hold = !!v; if (hold) for (const p of people) if (p.assigned >= 0 && (p.state === 'stranded' || p.state === 'swept')) p.assigned = -1; }, get held() { return hold && game.active; },
    setTarget(x, y) { if (!game.active) return; let p = null, bd = 120; for (const q of people) if (q.state === 'stranded') { const d = Math.hypot(q.x - x, q.y - y); if (d < bd) { bd = d; p = q; } }
      game.target = p ? { x: p.x, y: p.y, p } : { x, y }; } };
}

export function parseLanes(buf) {
  const dv = new DataView(buf); const nN = dv.getInt32(0, true), nS = dv.getInt32(4, true); let o = 8;
  const nx = new Float32Array(nN), ny = new Float32Array(nN); for (let i = 0; i < nN; i++) { nx[i] = dv.getUint16(o, true) / 2; ny[i] = dv.getUint16(o + 2, true) / 2; o += 4; }
  const a = new Int32Array(nS), b = new Int32Array(nS), cls = new Uint8Array(nS), ow = new Uint8Array(nS);
  for (let i = 0; i < nS; i++) { a[i] = dv.getInt32(o, true); b[i] = dv.getInt32(o + 4, true); cls[i] = dv.getUint8(o + 8); ow[i] = dv.getUint8(o + 9); o += 10; }
  return { nx, ny, a, b, cls, ow };
}
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
