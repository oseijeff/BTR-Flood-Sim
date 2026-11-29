// Flood engine: local-inertial 2D shallow water (Bates et al. 2010; de Almeida et al. 2012, theta scheme)
// with sub-grid river channels (Neal et al. 2012 style), SCS Curve Number runoff, storm-drain sinks,
// and SCS unit-hydrograph inflows from upstream catchments outside the grid.
// Recession physics (after the rain): saturated soil keeps soaking up ponded water on pervious ground at its
// steady rate (derived from the soil wetness / curve number), open water evaporates, soils slowly recover their
// storage between storms, and part of the infiltrated water returns to the creeks as slow subsurface flow
// (a linear reservoir), which is what keeps creeks high for a day or more after the rain.
function createSim(D, P) {
  const W = D.W, H = D.H, N = W * H, dx = D.dx, A = dx * dx, g = 9.81, TH = 0.8, NC2 = (P.nCh || 0.035) ** 2;
  const zb = Float32Array.from(D.zArr, v => v / 100), zc = Float32Array.from(D.zcArr, v => v / 100);
  const w = Float32Array.from(D.wArr), n2 = Float32Array.from(D.nArr, v => (v / 1000 * (P.nScale || 1)) ** 2);
  // outlet fix: channel cells on the edge never sit above their inland channel neighbour
  for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) { if (!(i == 0 || j == 0 || i == H - 1 || j == W - 1) || w[i * W + j] == 0) continue;
    const k = i * W + j; let m = zc[k]; for (const o of [k - 1, k + 1, k - W, k + W]) if (o >= 0 && o < W * H && w[o] > 0 && Math.abs((o % W) - j) <= 1) m = Math.min(m, zc[o] - 0.01); zc[k] = m; }
  const ch = D.chArr, imp = D.impArr, drainable = D.drainableArr;
  const cap = new Float32Array(N); for (let k = 0; k < N; k++) cap[k] = w[k] > 0 ? (w[k] / dx) * (zb[k] - zc[k]) : 0;
  const hv = new Float32Array(N), eta = new Float32Array(N), d = new Float32Array(N);
  const hmax = new Float32Array(N), tArr = new Float32Array(N).fill(-1);
  const qx = new Float32Array(H * (W + 1)), qy = new Float32Array((H + 1) * W);
  const cx = new Float32Array(H * (W + 1)), cy = new Float32Array((H + 1) * W);
  const wfx = new Float32Array(H * (W + 1)), wfy = new Float32Array((H + 1) * W);
  for (let i = 0; i < H; i++) for (let j = 1; j < W; j++) { const a = i * W + j - 1, b = a + 1; if (w[a] > 0 && w[b] > 0) wfx[i * (W + 1) + j] = Math.min(w[a], w[b]); }
  for (let i = 1; i < H; i++) for (let j = 0; j < W; j++) { const a = (i - 1) * W + j, b = i * W + j; if (w[a] > 0 && w[b] > 0) wfy[i * W + j] = Math.min(w[a], w[b]); }
  const Pc = new Float32Array(N), Qc = new Float32Array(N), Smm = new Float32Array(N), tDry = new Float32Array(N).fill(-1);
  const FC = Math.max(0.5, (92 - P.cnPervious) * 0.3) / 3600;        // mm/s, steady infiltration of wet silt-loam soils (≈4 mm/h normal, 1.5 soaked)
  const EVAP = (P.evapMmDay != null ? P.evapMmDay : 4.5) / 86400;   // mm/s, open-water evaporation for late May in Louisiana
  const BETA = P.interflow != null ? P.interflow : 0.2, KGW = (P.kGwH || 20) * 3600; // share of soaked-in water that seeps back to creeks, and its time constant
  const chList = []; let gw = 0, volInf = 0, volEvap = 0, volGw = 0;
  // sediment (suspended silt): M = mass in the water column (kg/m2), dep = net bed change (kg/m2, + = deposited)
  const SED = P.sediment !== false, M = new Float32Array(N), dep = new Float32Array(N), Cc = new Float32Array(N), erod = new Float32Array(N);
  const WS = 0.0005, TAUD = 0.5, ME = 5e-5, WASH = 0.12, CIN = 0.3, RHO = 1000; // silt; Partheniades erosion, Krone deposition
  const tauc = new Float32Array(N); for (let k = 0; k < N; k++) tauc[k] = ch[k] ? 1.5 : 3.0; // creek beds/banks vs grassed ground (Pa)
  for (let k = 0; k < N; k++) erod[k] = ch[k] ? 1 : Math.max(0, 1 - imp[k] / 255);
  for (let k = 0; k < N; k++) { const f = imp[k] / 255; const cn = ch[k] ? 99.5 : 98 * f + P.cnPervious * (1 - f); Smm[k] = 25400 / cn - 254; }
  for (let i = 1; i < H - 1; i++) for (let j = 1; j < W - 1; j++) if (ch[i * W + j]) chList.push(i * W + j);
  // storm-drain outlets: nearest channel cell (4-neighbour BFS)
  const drainTo = new Int32Array(N).fill(-1);
  { const qu = new Int32Array(N); let a = 0, b = 0;
    for (let k = 0; k < N; k++) if (ch[k]) { drainTo[k] = k; qu[b++] = k; }
    while (a < b) { const k = qu[a++], i = (k / W) | 0, j = k - i * W;
      if (j > 0 && drainTo[k - 1] < 0) { drainTo[k - 1] = drainTo[k]; qu[b++] = k - 1; }
      if (j < W - 1 && drainTo[k + 1] < 0) { drainTo[k + 1] = drainTo[k]; qu[b++] = k + 1; }
      if (i > 0 && drainTo[k - W] < 0) { drainTo[k - W] = drainTo[k]; qu[b++] = k - W; }
      if (i < H - 1 && drainTo[k + W] < 0) { drainTo[k + W] = drainTo[k]; qu[b++] = k + W; } } }
  const drainCap = P.drainInHr * 0.0254 / 3600;
  const ditchCap = (P.ditchInHr != null ? P.ditchInHr : 0.5 * P.drainInHr) * 0.0254 / 3600; // roadside ditches and culverts (too small for the 30 m grid), half the sewer rate
  const rainIdx = D.rainIdxArr;
  const inflows = D.inflows.map(f => ({ cell: f.cell, q: f.hydro }));
  const isIn = new Uint8Array(N); for (const f of inflows) isIn[f.cell] = 1;
  const gauges = (D.gauges || []).map(gg => ({ cell: gg.cell, series: [] }));
  let this_hk = -1, stepCount = 0; let t = 0, dt = 1, vol_in = 0, vol_out = 0, nextHydro = 0, nextRec = 0, rainCum = 0;
  const HYD = 60, wetThr = P.arrivalDepth || 0.15;
  let HM = 0.05, HK = -1;
  function updEta() {
    let hm = 0.05, hk = -1;
    for (let k = 0; k < N; k++) {
      const v = hv[k]; let dd;
      if (w[k] > 0) { const c = cap[k]; const e = v <= c ? zc[k] + v * dx / w[k] : zb[k] + v - c; eta[k] = e; dd = e - zc[k]; }
      else { eta[k] = zb[k] + v; dd = v; }
      if (dd > hm) { hm = dd; hk = k; }
    }
    HM = hm; HK = hk;
  }
  function hydrology(t0, tdt) {
    const r = P.rainAt(t0 + tdt / 2); const uni = typeof r === 'number';
    if (uni) rainCum += r * tdt; else { let s = 0; for (let i = 0; i < r.length; i++) s += r[i]; rainCum += s / r.length * tdt; }
    for (let k = 0; k < N; k++) {
      const ri = uni ? r : r[rainIdx[k]], dP = ri * tdt, land = w[k] === 0, perv = ch[k] ? 0 : 1 - imp[k] / 255;
      if (dP > 0) {
        const P0 = Pc[k] + dP; Pc[k] = P0; const S = Smm[k], Ia = 0.2 * S;
        const Q = P0 > Ia ? (P0 - Ia) * (P0 - Ia) / (P0 + 0.8 * S) : 0;
        const dQ = Q - Qc[k]; Qc[k] = Q; hv[k] += dQ / 1000; vol_in += dQ / 1000 * A; if (SED) M[k] += dQ / 1000 * WASH * erod[k];
        if (perv > 0) gw += BETA * (dP - dQ) / 1000 * A * perv;
      } else if (perv > 0 && Pc[k] > 0) {  // dry spell: the soil drains and regains storage (continuous-SCS recovery)
        const P0 = Math.max(0, Pc[k] - 0.5 * FC * perv * tdt), S = Smm[k], Ia = 0.2 * S; Pc[k] = P0; Qc[k] = P0 > Ia ? (P0 - Ia) * (P0 - Ia) / (P0 + 0.8 * S) : 0;
      }
      if (land && hv[k] > 0) {
        if (perv > 0 && ri < FC) { // ponded water soaks into the (saturated) pervious part of the cell
          const take = Math.min(hv[k], (FC - ri) * perv * tdt / 1000); hv[k] -= take; volInf += take * A; gw += BETA * take * A; }
        if (ri === 0 && hv[k] > 0) { const e = Math.min(hv[k], EVAP * tdt / 1000); hv[k] -= e; volEvap += e * A; }
      }
      const dc = drainable[k] ? drainCap * Math.min(1, (imp[k] / 255) * 1.5 + 0.2) : (land && !ch[k] ? ditchCap : 0);
      if (dc > 0 && hv[k] > 0.002) {   // storm sewers on the street grid; roadside ditches and culverts elsewhere
        const o = drainTo[k];
        if (o >= 0 && eta[o] < zb[k] - 0.1) {
          const take = Math.min(hv[k] - 0.001, dc * tdt);
          if (take > 0) { hv[k] -= take; hv[o] += take; }
        }
      }
    }
    if (gw > 0 && chList.length) { const q = gw * tdt / KGW, per = q / chList.length / A; gw -= q; volGw += q; for (const k of chList) hv[k] += per; }
  }
  function face(q, qL, qR, hf, deta, nn) {
    q = (TH * q + (1 - TH) * 0.5 * (qL + qR) - g * hf * dt * deta / dx) / (1 + g * dt * nn * Math.abs(q) / (hf * hf * Math.cbrt(hf)));
    const qm = hf * Math.sqrt(g * hf); return q > qm ? qm : (q < -qm ? -qm : q);
  }
  function step(tEnd, budgetMs) {
    const t0 = Date.now();
    while (t < tEnd - 1e-6) {
      updEta();
      if (t >= nextHydro - 1e-6) { hydrology(t, HYD); nextHydro = t + HYD; updEta(); }
      const hm = HM; this_hk = HK;
      dt = Math.min(0.7 * dx / Math.sqrt(g * hm), 15, nextHydro - t, tEnd - t);
      if (dt < 0.02) dt = 0.02;
      const ii = Math.floor(t / 60);
      for (const f of inflows) { const Q = ii < f.q.length ? f.q[ii] : 0; hv[f.cell] += Q * dt / A; vol_in += Q * dt; if (SED) M[f.cell] += Q * dt / A * CIN; }
      for (const f of inflows) { const k = f.cell, v = hv[k]; if (w[k] > 0) { const c = cap[k]; eta[k] = v <= c ? zc[k] + v * dx / w[k] : zb[k] + v - c; } else eta[k] = zb[k] + v; }
      // x faces
      for (let i = 0; i < H; i++) {
        const row = i * W, fr = i * (W + 1); let pq = 0, pc = 0;
        for (let j = 1; j < W; j++) {
          const a = row + j - 1, b = a + 1, f = fr + j; const ea = eta[a], eb = eta[b], em = ea > eb ? ea : eb;
          const oq = qx[f], oc = cx[f];
          const hf = em - (zb[a] > zb[b] ? zb[a] : zb[b]);
          if (hf > 1e-3) qx[f] = face(oq, pq, qx[f + 1], hf, eb - ea, 0.5 * (n2[a] + n2[b])); else qx[f] = 0;
          if (wfx[f] > 0) { const hc = em - (zc[a] > zc[b] ? zc[a] : zc[b]); cx[f] = hc > 1e-3 ? face(oc, pc, cx[f + 1], hc, eb - ea, NC2) : 0; }
          pq = oq; pc = oc;
        }
      }
      for (let j = 0; j < W; j++) {
        let pq = 0, pc = 0;
        for (let i = 1; i < H; i++) {
          const a = (i - 1) * W + j, b = a + W, f = b; const ea = eta[a], eb = eta[b], em = ea > eb ? ea : eb;
          const oq = qy[f], oc = cy[f];
          const hf = em - (zb[a] > zb[b] ? zb[a] : zb[b]);
          if (hf > 1e-3) qy[f] = face(oq, pq, i < H - 1 ? qy[f + W] : 0, hf, eb - ea, 0.5 * (n2[a] + n2[b])); else qy[f] = 0;
          if (wfy[f] > 0) { const hc = em - (zc[a] > zc[b] ? zc[a] : zc[b]); cy[f] = hc > 1e-3 ? face(oc, pc, i < H - 1 ? cy[f + W] : 0, hc, eb - ea, NC2) : 0; }
          pq = oq; pc = oc;
        }
      }
      // limiter + continuity
      for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) {
        const k = i * W + j, fl = i * (W + 1) + j, fr = fl + 1, ft = k, fb = k + W;
        // outgoing volume rates (m3/s)
        let out = 0;
        const vL = qx[fl] * dx + cx[fl] * wfx[fl], vR = qx[fr] * dx + cx[fr] * wfx[fr], vT = qy[ft] * dx + cy[ft] * wfy[ft], vB = qy[fb] * dx + cy[fb] * wfy[fb];
        if (vL < 0) out -= vL; if (vR > 0) out += vR; if (vT < 0) out -= vT; if (vB > 0) out += vB;
        const avail = hv[k] * A / dt;
        if (out > avail) { const s = avail / out;
          if (vL < 0) { qx[fl] *= s; cx[fl] *= s; } if (vR > 0) { qx[fr] *= s; cx[fr] *= s; }
          if (vT < 0) { qy[ft] *= s; cy[ft] *= s; } if (vB > 0) { qy[fb] *= s; cy[fb] *= s; } }
      }
      if (SED) {
        for (let k = 0; k < N; k++) Cc[k] = hv[k] > 0.001 ? M[k] / hv[k] : 0;
        const f2 = dt / A;
        for (let i = 0; i < H; i++) { const row = i * W, fr = i * (W + 1);
          for (let j = 1; j < W; j++) { const f = fr + j, Qv = qx[f] * dx + cx[f] * wfx[f]; if (Qv === 0) continue; const a = row + j - 1, b = a + 1;
            const Sf = (Qv > 0 ? Cc[a] : Cc[b]) * Qv * f2; M[a] -= Sf; M[b] += Sf; } }
        for (let i = 1; i < H; i++) for (let j = 0; j < W; j++) { const b = i * W + j, Qv = qy[b] * dx + cy[b] * wfy[b]; if (Qv === 0) continue; const a = b - W;
          const Sf = (Qv > 0 ? Cc[a] : Cc[b]) * Qv * f2; M[a] -= Sf; M[b] += Sf; }
      }
      const c = dt / A;
      for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) {
        const k = i * W + j, fl = i * (W + 1) + j, fr = fl + 1;
        const net = (qx[fl] - qx[fr] + qy[k] - qy[k + W]) * dx + cx[fl] * wfx[fl] - cx[fr] * wfx[fr] + cy[k] * wfy[k] - cy[k + W] * wfy[k + W];
        const nh = hv[k] + c * net; hv[k] = nh > 0 ? nh : 0;
      }
      t += dt;
      // free outflow at the domain edge
      for (let e = 0; e < 2 * (W + H); e++) { let k; if (e < W) k = e; else if (e < 2 * W) k = (H - 1) * W + (e - W); else if (e < 2 * W + H) k = (e - 2 * W) * W; else k = (e - 2 * W - H) * W + W - 1; const v = hv[k]; if (w[k] > 0) { const c = cap[k]; eta[k] = v <= c ? zc[k] + v * dx / w[k] : zb[k] + v - c; } else eta[k] = zb[k] + v; for (const o of (e < W ? [k + W] : e < 2 * W ? [k - W] : e < 2 * W + H ? [k + 1] : [k - 1])) { const u = hv[o]; if (w[o] > 0) { const c = cap[o]; eta[o] = u <= c ? zc[o] + u * dx / w[o] : zb[o] + u - c; } else eta[o] = zb[o] + u; } }
      for (let e = 0; e < 2 * (W + H); e++) {
        let k, inner;
        if (e < W) { k = e; inner = k + W; } else if (e < 2 * W) { k = (H - 1) * W + (e - W); inner = k - W; }
        else if (e < 2 * W + H) { k = (e - 2 * W) * W; inner = k + 1; } else { k = (e - 2 * W - H) * W + W - 1; inner = k - 1; }
        if (hv[k] < 0.003 || isIn[k]) continue;
        const S = Math.max((eta[inner] - eta[k]) / dx, w[k] > 0 ? 0.0005 : 0.002);
        let Q = 0; const fp = eta[k] - zb[k]; if (fp > 0) Q += Math.pow(fp, 5 / 3) * Math.sqrt(S / n2[k]) * dx;
        if (w[k] > 0) { const hc = eta[k] - zc[k]; if (hc > 0) Q += Math.pow(hc, 5 / 3) * Math.sqrt(S / NC2) * w[k]; }
        const dv = Math.min(hv[k], Q * dt / A); if (SED && hv[k] > 0) M[k] *= 1 - dv / hv[k]; hv[k] -= dv; vol_out += dv * A;
      }
      if (SED) for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) {
        const k = i * W + j, h = hv[k];
        if (h < 0.002) { if (M[k] > 0) { dep[k] += M[k]; M[k] = 0; } continue; }
        const fl = i * (W + 1) + j, fr = fl + 1;
        const Qx = 0.5 * (qx[fl] * dx + cx[fl] * wfx[fl] + qx[fr] * dx + cx[fr] * wfx[fr]), Qy = 0.5 * (qy[k] * dx + cy[k] * wfy[k] + qy[k + W] * dx + cy[k + W] * wfy[k + W]);
        const e = eta[k]; let dd = e - zb[k], Ax = (dd > 0 ? dd : 0) * dx, nn = n2[k], hh = dd;
        if (w[k] > 0) { const hc = Math.max(0, Math.min(e, zb[k]) - zc[k]); Ax += hc * w[k]; if (hc * w[k] > (dd > 0 ? dd : 0) * dx) { nn = NC2; hh = e - zc[k]; } }
        if (Ax < 0.01 * dx || hh < 0.01) continue;
        const u = Math.sqrt(Qx * Qx + Qy * Qy) / Ax, tau = RHO * g * nn * u * u / Math.cbrt(hh);
        const C = M[k] / h;
        let E = tau > tauc[k] ? Math.min(0.01, ME * (tau / tauc[k] - 1)) * erod[k] : 0;
        const Dp = tau < TAUD ? WS * C * (1 - tau / TAUD) : 0;
        let dm = (E - Dp) * dt; if (dm < -M[k]) dm = -M[k];
        M[k] += dm; dep[k] -= dm;
      }
      stepCount++;
      if (stepCount % 4 === 0 || t >= tEnd - 1e-6) { updEta(); for (let k = 0; k < N; k++) { const v = eta[k] - zb[k]; d[k] = v > 0 ? v : 0; if (v > hmax[k]) hmax[k] = v; if (v > wetThr) { if (tArr[k] < 0) tArr[k] = t; tDry[k] = -1; } else if (tArr[k] >= 0 && tDry[k] < 0) tDry[k] = t; } }
      if (t >= nextRec) { for (const gg of gauges) gg.series.push([t / 3600, eta[gg.cell]]); nextRec = t + 300; }
      if (budgetMs && Date.now() - t0 > budgetMs) break;
    }
    return t;
  }
  const vx = new Float32Array(N), vy = new Float32Array(N);
  function velocity() { // cell-centred depth-averaged velocity (m/s); x east, y south
    for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) {
      const k = i * W + j, fl = i * (W + 1) + j, fr = fl + 1;
      const dep = Math.max(0, eta[k] - zb[k]); let A = dep * dx;
      if (w[k] > 0) A += Math.max(0, Math.min(eta[k], zb[k]) - zc[k]) * w[k];
      if (A < 0.02 * dx) { vx[k] = 0; vy[k] = 0; continue; }
      const Qx = 0.5 * ((qx[fl] * dx + cx[fl] * wfx[fl]) + (qx[fr] * dx + cx[fr] * wfx[fr]));
      const Qy = 0.5 * ((qy[k] * dx + cy[k] * wfy[k]) + (qy[k + W] * dx + cy[k + W] * wfy[k + W]));
      let u = Qx / A, v = Qy / A; const sp = Math.hypot(u, v); if (sp > 4) { u *= 4 / sp; v *= 4 / sp; }
      vx[k] = u; vy[k] = v;
    }
    return [vx, vy];
  }
  function sediment() { const C = new Float32Array(N); for (let k = 0; k < N; k++) C[k] = hv[k] > 0.003 ? M[k] / hv[k] : 0; return [C, dep]; }
  function sedTotals() { let s = 0, d = 0, e = 0; for (let k = 0; k < N; k++) { s += M[k]; if (dep[k] > 0) d += dep[k]; else e -= dep[k]; } return { suspendedT: s * A / 1000, depositedT: d * A / 1000, erodedT: e * A / 1000 }; }
  function landVolume() { let v = 0; for (let k = 0; k < N; k++) if (w[k] === 0) v += hv[k]; else if (eta[k] > zb[k]) v += eta[k] - zb[k]; return v * A; }
  return { d, eta, hv, hmax, tArr, tDry, zb, zc, landVolume, losses: () => ({ infiltrated: volInf, evaporated: volEvap, seepage: volGw, gwStore: gw }), step, velocity, sediment, sedTotals, get t() { return t; }, get dt() { return dt; }, get hk() { return this_hk; }, get rainCum() { return rainCum; }, gauges, stats: () => ({ vol_in, vol_out }) };
}

const UH_T = [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2, 2.2, 2.4, 2.6, 2.8, 3, 3.2, 3.4, 3.6, 3.8, 4, 4.5, 5];
const UH_Q = [0, .03, .1, .19, .31, .47, .66, .82, .93, .99, 1, .99, .93, .86, .78, .68, .56, .39, .28, .207, .147, .107, .077, .055, .04, .029, .021, .015, .011, .005, 0];
function uh(tr) { if (tr >= 5) return 0; let i = 1; while (UH_T[i] < tr) i++; const f = (tr - UH_T[i - 1]) / (UH_T[i] - UH_T[i - 1]); return UH_Q[i - 1] + f * (UH_Q[i] - UH_Q[i - 1]); }
function hydrograph(rainMinute, areaKm2, tcH, CN, nMin, beta, kH, fcMmH) {
  // quick flow: SCS curve number + SCS unit hydrograph; slow flow: beta of the soaked-in rain through a linear reservoir (k hours)
  beta = beta == null ? 0.2 : beta; kH = kH || 20; const rec = 0.5 * (fcMmH || 3) / 60 * 0.6; // soil recovery in dry spells (mm/min, pervious share)
  const S = 25400 / CN - 254, Ia = 0.2 * S; let P = 0, Qp = 0; const ex = new Float32Array(nMin), ret = new Float32Array(nMin);
  for (let m = 0; m < nMin; m++) { const r = rainMinute[m] || 0;
    if (r > 0) { P += r; const Q = P > Ia ? (P - Ia) ** 2 / (P + 0.8 * S) : 0; ex[m] = Q - Qp; ret[m] = r - ex[m]; Qp = Q; }
    else if (P > 0) { P = Math.max(0, P - rec); Qp = P > Ia ? (P - Ia) ** 2 / (P + 0.8 * S) : 0; } }
  const Tp = 0.6 * tcH + 1 / 120;
  const ker = []; let s = 0; for (let m = 0; m < 6 * 60 * Tp + 2; m++) { const v = uh((m / 60) / Tp); ker.push(v); s += v; }
  const scale = areaKm2 * 1e6 * 0.001 / (s * 60);
  const out = new Float32Array(nMin);
  for (let m = 0; m < nMin; m++) if (ex[m] > 0) for (let k = 0; k < ker.length && m + k < nMin; k++) out[m + k] += ex[m] * ker[k] * scale;
  let G = 0; const kS = kH * 3600, v1 = areaKm2 * 1000; // m3 per mm over the catchment
  for (let m = 0; m < nMin; m++) { G += beta * ret[m] * v1; const q = G / kS; G -= q * 60; out[m] += q; }
  return out;
}
if (typeof module !== 'undefined') module.exports = { createSim, hydrograph };
