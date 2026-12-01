/*
 * Galáxia de palavras — renderização em canvas 2D (sem bibliotecas).
 * - Projeção de um disco espiral inclinado, com rotação contínua.
 * - Gestos por Pointer Events: arrastar (explorar), pinça (zoom) e giro com dois dedos.
 * - Textura de nebulosa pré-renderizada; estrelas desenhadas em lote.
 */
(function () {
  'use strict';

  var D = window.GALAXY_DATA;
  var SERIF = '"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua","Noto Serif",Georgia,serif';

  var ARMS = 4;
  var TWIST = 4.2;                       // quanto os braços se enrolam (rad)
  var MIN_ZOOM = 0.7, MAX_ZOOM = 7;
  var AUTO_SPEED = 0.02;                 // rad/s — rotação lenta e contínua
  var TAU = Math.PI * 2;

  var COLORS = { soft: '#EAE6F5', sky: '#8BC8FF', violet: '#9875E8' };
  var COLOR_KEYS = ['soft', 'sky', 'violet'];

  var reduceMq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var reduced = reduceMq.matches;
  if (reduceMq.addEventListener) {
    reduceMq.addEventListener('change', function (e) { reduced = e.matches; dirty = true; });
  }

  /* ---------- estado ---------- */
  var canvas, ctx, opts = {};
  var W = 0, H = 0, dpr = 1, R = 300, cosT = 0.7, sinT = 0.71;
  var view = { zoom: 1, panX: 0, panY: 0, rot: 0 };
  var auto = 0;                          // ângulo da rotação automática
  var velX = 0, velY = 0, rotVel = 0;
  var tween = null;
  var mode = 'explore';                  // 'explore' | 'reading'
  var spread = 0, spreadTarget = 0;
  var dim = 0;
  var flash = 0;
  var quality = 1;
  var dirty = true;
  var raf = 0, lastT = 0, emaDt = 0.016, qualityTimer = 0;
  var coreX = 0, coreY = 0;
  var sel = null;
  var movedState = false;

  var items = [], order = [];
  var hits = [];
  var backStars = [];
  var dustGroups = [[], [], []];
  var particles = [];
  var sprites = {};
  var nebula = null;

  /* ---------- utilidades ---------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var rnd = mulberry32(20201201);
  function gauss() { return (rnd() + rnd() + rnd() + rnd() - 2) * 1.73; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function smooth(a, b, v) { var t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function easeInOut(t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function spiralAngle(arm, t) { return arm * (TAU / ARMS) + t * TWIST; }

  function makeSprite(size, rgb, stops) {
    var c = document.createElement('canvas');
    c.width = c.height = size;
    var g = c.getContext('2d');
    var gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (var i = 0; i < stops.length; i++) {
      gr.addColorStop(stops[i][0], 'rgba(' + rgb + ',' + stops[i][1] + ')');
    }
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function buildSprites() {
    var soft = [[0, 1], [0.35, 0.35], [1, 0]];
    sprites.glowSoft = makeSprite(64, '234,230,245', soft);
    sprites.glowSky = makeSprite(64, '139,200,255', soft);
    sprites.glowViolet = makeSprite(64, '152,117,232', soft);
    sprites.glow = [sprites.glowSoft, sprites.glowSky, sprites.glowViolet];
    sprites.coreHalo = makeSprite(256, '152,117,232', [[0, .55], [.25, .28], [.6, .08], [1, 0]]);
    sprites.coreBlue = makeSprite(256, '139,200,255', [[0, .5], [.3, .18], [1, 0]]);
    sprites.coreWhite = makeSprite(128, '234,230,245', [[0, 1], [.18, .75], [.5, .12], [1, 0]]);
    sprites.shade = makeSprite(64, '5,5,11', [[0, .85], [.55, .5], [1, 0]]);
    sprites.mote = makeSprite(24, '234,230,245', [[0, 1], [.4, .3], [1, 0]]);
  }

  /* ---------- nebulosa pré-renderizada (corpo da galáxia) ---------- */
  function buildNebula() {
    var N = Math.min(1024, Math.max(640, Math.round(Math.max(W, H) * 0.9)));
    var c = document.createElement('canvas');
    c.width = c.height = N;
    var g = c.getContext('2d');
    var half = N / 2;
    var rr = half / 1.15;                     // 1.0 do disco = rr px na textura
    var cols = [
      makeSprite(64, '128,96,215', [[0, 1], [.5, .35], [1, 0]]),
      makeSprite(64, '98,140,225', [[0, 1], [.5, .35], [1, 0]]),
      makeSprite(64, '210,205,240', [[0, 1], [.5, .3], [1, 0]]),
      makeSprite(64, '70,50,140', [[0, 1], [.5, .4], [1, 0]])
    ];
    g.globalCompositeOperation = 'lighter';

    function blob(x, y, size, alpha, ci) {
      g.globalAlpha = alpha;
      g.drawImage(cols[ci], half + x * rr - size / 2, half + y * rr - size / 2, size, size);
    }

    var r2 = mulberry32(777);
    function gs() { return (r2() + r2() + r2() + r2() - 2) * 1.73; }

    // braços
    for (var i = 0; i < 1500; i++) {
      var arm = i % ARMS;
      var weight = (arm % 2 === 0) ? 1 : 0.55;
      if (r2() > weight) continue;
      var t = 0.06 + 0.94 * Math.pow(r2(), 0.85);
      var ang = spiralAngle(arm, t) + gs() * (0.13 + 0.14 * t);
      var x = t * Math.cos(ang), y = t * Math.sin(ang);
      var size = (30 + 80 * r2()) * (N / 900) * (1.05 - 0.4 * t);
      var ci = t < 0.35 ? (r2() < .5 ? 2 : 1) : (r2() < .55 ? 0 : (r2() < .5 ? 1 : 3));
      blob(x, y, size, 0.02 + 0.03 * r2(), ci);
    }
    // nuvens difusas maiores (nebulosas)
    for (var k = 0; k < 14; k++) {
      var a2 = r2() * TAU, t2 = 0.3 + 0.65 * r2();
      var ang2 = spiralAngle(k % ARMS, t2) + gs() * 0.2;
      blob(t2 * Math.cos(ang2), t2 * Math.sin(ang2), (180 + 160 * r2()) * (N / 900), 0.035 + 0.03 * r2(), r2() < .6 ? 0 : 1);
      void a2;
    }
    // bojo central
    for (var b = 0; b < 12; b++) {
      var ba = r2() * TAU, bd = Math.pow(r2(), 1.6) * 0.2;
      blob(bd * Math.cos(ba), bd * Math.sin(ba), (110 + 150 * r2()) * (N / 900), 0.022 + 0.022 * r2(), b % 3 === 0 ? 2 : (b % 3 === 1 ? 1 : 0));
    }
    nebula = c;
    nebula.rr = rr;
  }

  /* ---------- estrelas e partículas ---------- */
  function buildStars() {
    backStars = [];
    for (var i = 0; i < 230; i++) {
      var layer = i % 3;
      backStars.push({
        x: rnd(), y: rnd(), l: layer,
        s: 0.7 + rnd() * (layer === 2 ? 1.5 : 0.9),
        a: 0.25 + rnd() * 0.65,
        sp: 0.4 + rnd() * 1.6, ph: rnd() * TAU,
        c: rnd() < .7 ? 0 : (rnd() < .6 ? 1 : 2)
      });
    }
    dustGroups = [[], [], []];
    for (var j = 0; j < 1000; j++) {
      var inArm = rnd() < 0.82;
      var x, y;
      if (inArm) {
        var arm = (rnd() * ARMS) | 0;
        var t = 0.05 + 0.95 * Math.pow(rnd(), 0.8);
        var ang = spiralAngle(arm, t) + gauss() * (0.16 + 0.13 * t);
        x = t * Math.cos(ang); y = t * Math.sin(ang);
      } else {
        var rr = Math.sqrt(rnd()) * 1.08, aa = rnd() * TAU;
        x = rr * Math.cos(aa); y = rr * Math.sin(aa);
      }
      var rad = Math.sqrt(x * x + y * y);
      var ci = rad < 0.3 ? (rnd() < .6 ? 0 : 1) : (rnd() < .5 ? 0 : (rnd() < .5 ? 1 : 2));
      dustGroups[ci].push({
        x: x, y: y,
        s: 0.7 + rnd() * 1.4 + (rad < 0.25 ? 0.3 : 0),
        a: 0.2 + rnd() * 0.65,
        tw: rnd() < 0.3, sp: 0.5 + rnd() * 1.8, ph: rnd() * TAU
      });
    }
    particles = [];
    for (var p = 0; p < 40; p++) {
      particles.push({
        x: rnd(), y: rnd(),
        vx: (rnd() - .5) * 0.006, vy: -0.002 - rnd() * 0.006,
        s: 5 + rnd() * 11, a: 0.1 + rnd() * 0.28,
        sp: 0.3 + rnd() * 0.8, ph: rnd() * TAU, f: 0.2 + rnd() * 0.4
      });
    }
  }

  /* ---------- palavras e trechos ---------- */
  function wrapLines(text, max) {
    var words = text.split(' '), lines = [], cur = '';
    for (var i = 0; i < words.length; i++) {
      var test = cur ? cur + ' ' + words[i] : words[i];
      if (test.length > max && cur) { lines.push(cur); cur = words[i]; }
      else cur = test;
    }
    if (cur) lines.push(cur);
    return lines;
  }

  function buildItems() {
    items = [];
    var specs = [];
    var K = D.keywords;
    var i;
    for (i = 0; i < K.length; i++) specs.push({ t: K[i][0], tier: K[i][1], kind: 'w' });
    for (i = 0; i < K.length; i++) {
      if (K[i][0] === 'você') continue;
      specs.push({ t: K[i][0], tier: i % 2 ? 2 : 1, kind: 'w' });
    }
    for (i = 0; i < 6; i++) specs.push({ t: 'você', tier: i < 2 ? 2 : 1, kind: 'w' });
    for (i = 0; i < D.extras.length; i++) specs.push({ t: D.extras[i], tier: i % 2 ? 2 : 1, kind: 'w' });
    for (i = 0; i < D.fragments.length; i++) specs.push({ t: D.fragments[i], tier: 0, kind: 'f' });

    // fragmentos primeiro (ocupam mais espaço), depois palavras maiores
    specs.sort(function (a, b) {
      if (a.kind !== b.kind) return a.kind === 'f' ? -1 : 1;
      return b.tier - a.tier;
    });

    var base = { 1: 9.5, 2: 13, 3: 18.5, 4: 25 };
    var alphaBase = { 1: 0.34, 2: 0.62, 3: 0.86, 4: 0.97 };
    var Rref = 300;
    var placed = [];
    var m = ctx;
    m.save();

    for (i = 0; i < specs.length; i++) {
      var sp = specs[i], it = { text: sp.t, kind: sp.kind, tier: sp.tier };
      if (sp.kind === 'w') {
        it.size = base[sp.tier] * (0.9 + rnd() * 0.25);
        m.font = it.size + 'px ' + SERIF;
        it.fontTail = 'px ' + SERIF;
        it.fontHead = '';
        m.font = '10px ' + SERIF;
        it.w10 = m.measureText(sp.t).width;
        it.al = alphaBase[sp.tier] * (sp.tier === 1 ? (0.6 + rnd() * 0.6) : (0.85 + rnd() * 0.15));
        it.ci = sp.tier === 4 ? 0 : (rnd() < .55 ? 0 : (rnd() < .55 ? 1 : 2));
        it.glow = sp.tier >= 3;
        it.trail = sp.tier >= 3 && rnd() < 0.7;
        it.rho = Math.max(it.w10 * it.size / 10 * 0.46, it.size * 1.05) / Rref;
      } else {
        it.size = 6.4 + rnd() * 0.8;
        it.fontHead = 'italic ';
        it.fontTail = 'px ' + SERIF;
        it.lines = wrapLines(sp.t, 22);
        m.font = 'italic 10px ' + SERIF;
        var mw = 0;
        for (var l = 0; l < it.lines.length; l++) mw = Math.max(mw, m.measureText(it.lines[l]).width);
        it.w10 = mw;
        it.al = 0.9;
        it.ci = rnd() < .5 ? 0 : (rnd() < .6 ? 1 : 2);
        it.rho = 0.1 + it.lines.length * 0.012;
      }
      it.col = COLORS[COLOR_KEYS[it.ci]];
      it.ph = rnd() * TAU;
      it.tsp = 0.4 + rnd() * 0.9;
      it.z = (rnd() - .5) * 0.16;

      // posicionamento em braços da espiral evitando sobreposição
      var bestX = 0, bestY = 0, ok = false, shrink = 1;
      for (var tries = 0; tries < 90 && !ok; tries++) {
        if (tries === 45) shrink = 0.75;
        var armPick = rnd();
        var arm = armPick < 0.32 ? 0 : armPick < 0.64 ? 2 : armPick < 0.82 ? 1 : 3;
        var t = 0.19 + 0.81 * Math.pow(rnd(), 0.8);
        var ang = spiralAngle(arm, t) + gauss() * (0.2 + 0.1 * t);
        var x = t * Math.cos(ang), y = t * Math.sin(ang);
        ok = true;
        for (var q = 0; q < placed.length; q++) {
          var dx = x - placed[q].x, dy = y - placed[q].y;
          var need = (it.rho + placed[q].rho) * shrink;
          if (placed[q].text === it.text) need = Math.max(need, 0.5);
          if (dx * dx + dy * dy < need * need) { ok = false; break; }
        }
        bestX = x; bestY = y;
      }
      it.x = bestX; it.y = bestY;
      placed.push({ x: bestX, y: bestY, rho: it.rho, text: it.text });
      items.push(it);
    }
    m.restore();
    order = items.slice();
  }

  /* ---------- dimensionamento ---------- */
  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (W * H * dpr * dpr > 2400000) dpr = Math.sqrt(2400000 / (W * H));
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    R = Math.hypot(W, H) * 0.34;
    cosT = W < H ? 0.8 : 0.62;
    sinT = Math.sqrt(1 - cosT * cosT);
    if (!nebula || Math.abs(nebula.width - Math.min(1024, Math.max(640, Math.round(Math.max(W, H) * 0.9)))) > 200) {
      // a textura só precisa ser refeita se o tamanho mudar muito
    }
    clampPan();
    dirty = true;
  }

  function clampPan() {
    var mx = R * view.zoom * 0.95 + W * 0.1;
    var my = R * view.zoom * cosT * 0.95 + H * 0.1;
    view.panX = clamp(view.panX, -mx, mx);
    view.panY = clamp(view.panY, -my, my);
  }

  function zoomAt(fx, fy, nz) {
    nz = clamp(nz, MIN_ZOOM, MAX_ZOOM);
    var k = nz / view.zoom;
    var ox = fx - W / 2, oy = fy - H / 2;
    view.panX = ox - k * (ox - view.panX);
    view.panY = oy - k * (oy - view.panY);
    view.zoom = nz;
    clampPan();
    dirty = true;
  }

  function flyTo(z, px, py, dur) {
    if (reduced) dur = 1;
    tween = { t0: performance.now(), dur: dur, z0: view.zoom, x0: view.panX, y0: view.panY, z1: z, x1: px, y1: py };
    velX = velY = rotVel = 0;
    dirty = true;
  }

  /* ---------- desenho ---------- */
  function drawBackStars(t, zoom, dimA) {
    var cols = [COLORS.soft, COLORS.sky, COLORS.violet];
    var facs = [0.05, 0.1, 0.18];
    var n = Math.floor(backStars.length * Math.max(0.5, quality));
    for (var c = 0; c < 3; c++) {
      ctx.fillStyle = cols[c];
      for (var i = 0; i < n; i++) {
        var s = backStars[i];
        if (s.c !== c) continue;
        var f = facs[s.l];
        var px = ((s.x * W + view.panX * f) % W + W) % W;
        var py = ((s.y * H + view.panY * f) % H + H) % H;
        var zs = 1 + (zoom - 1) * f * 0.6;
        px = W / 2 + (px - W / 2) * zs;
        py = H / 2 + (py - H / 2) * zs;
        var a = s.a * (reduced ? 1 : (0.62 + 0.38 * Math.sin(t * s.sp + s.ph)));
        ctx.globalAlpha = a * dimA;
        ctx.fillRect(px - s.s / 2, py - s.s / 2, s.s, s.s);
      }
    }
  }

  function render(now) {
    var t = now / 1000;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.globalCompositeOperation = 'source-over';

    var zoom = view.zoom;
    var cx = W / 2 + view.panX, cy = H / 2 + view.panY;
    var theta = auto + view.rot, c = Math.cos(theta), s = Math.sin(theta);
    var zEff = zoom * (1 + 0.28 * spread);
    var sc = R * zEff;
    var dimA = 1 - 0.6 * dim;
    var spreadFade = 1 - 0.5 * spread;
    coreX = cx; coreY = cy;

    drawBackStars(t, zoom, dimA);

    // nebulosa
    if (nebula) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(zEff, zEff * cosT);
      ctx.rotate(theta);
      ctx.globalAlpha = 0.95 * dimA / (1 + 0.16 * (zoom - 1));
      var half = nebula.width / 2 / nebula.rr * R;
      ctx.drawImage(nebula, -half, -half, half * 2, half * 2);
      ctx.restore();
    }

    // poeira de estrelas da galáxia
    var szk = 0.9 + 0.16 * zoom;
    for (var g = 0; g < 3; g++) {
      var grp = dustGroups[g];
      var cnt = Math.floor(grp.length * quality);
      ctx.fillStyle = COLORS[COLOR_KEYS[g]];
      for (var i = 0; i < cnt; i++) {
        var st = grp[i];
        var rx = st.x * c - st.y * s, ry = st.x * s + st.y * c;
        var sx = cx + rx * sc, sy = cy + ry * sc * cosT;
        if (sx < -4 || sx > W + 4 || sy < -4 || sy > H + 4) continue;
        var a = st.a;
        if (st.tw && !reduced) a *= 0.6 + 0.4 * Math.sin(t * st.sp + st.ph);
        ctx.globalAlpha = a * dimA * spreadFade;
        var sz = st.s * szk;
        ctx.fillRect(sx - sz / 2, sy - sz / 2, sz, sz);
      }
    }

    // núcleo
    var pulse = reduced ? 1 : 1 + 0.05 * Math.sin(t * 0.8);
    var coreFade = 1 / (1 + 0.28 * (zoom - 1));
    var cR = R * 0.4 * Math.pow(zEff, 0.8) * pulse;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.8 * coreFade * (1 - 0.35 * dim);
    ctx.drawImage(sprites.coreHalo, cx - cR, cy - cR * (0.55 + 0.45 * cosT), cR * 2, cR * 2 * (0.55 + 0.45 * cosT));
    ctx.globalAlpha = 0.7 * coreFade;
    var bR = cR * 0.52;
    ctx.drawImage(sprites.coreBlue, cx - bR, cy - bR * 0.8, bR * 2, bR * 1.6);
    ctx.globalAlpha = Math.min(1, 0.95 * coreFade + 0.1);
    var wR = Math.max(R * 0.07 * Math.pow(zEff, 0.7), 14) * pulse;
    ctx.drawImage(sprites.coreWhite, cx - wR, cy - wR, wR * 2, wR * 2);

    // anel que convida ao toque
    if (!reduced && mode === 'explore') {
      var ph = (t % 4.2) / 4.2;
      var ringR = (22 + ph * 52) * Math.min(1 + (zoom - 1) * 0.5, 2);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = (1 - ph) * 0.35;
      ctx.strokeStyle = COLORS.soft;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, TAU);
      ctx.stroke();
    }

    // clarão ao abrir a carta
    if (flash > 0.01) {
      ctx.globalCompositeOperation = 'lighter';
      var fR = R * (0.5 + (1 - flash) * 1.6);
      ctx.globalAlpha = flash * 0.5;
      ctx.drawImage(sprites.coreHalo, cx - fR, cy - fR, fR * 2, fR * 2);
    }
    ctx.globalCompositeOperation = 'source-over';

    // projeção das palavras
    var zWord = Math.pow(zoom, 0.62), zFrag = Math.pow(zoom, 0.95);
    var fragFade = smooth(1.25, 2.0, zoom);
    var labelA = (mode === 'explore' ? 1 : 0) * (1 - smooth(1.5, 2.4, zoom));
    var labelTop = 26 + 16 * Math.min(zoom, 2.4);
    hits.length = 0;
    for (var k = 0; k < items.length; k++) {
      var it = items[k];
      var rx2 = it.x * c - it.y * s, ry2 = it.x * s + it.y * c;
      it.sx = cx + rx2 * sc;
      it.sy = cy + (ry2 * cosT + it.z * sinT * 0.3) * sc;
      var depth = ry2 * sinT + it.z;
      it.dp = depth;
      var p = 1 + depth * 0.22;
      var fs = it.size * (it.kind === 'w' ? zWord : zFrag) * p;
      if (it.kind === 'f') fs = Math.min(fs, 23);
      it.fs = Math.round(fs * 2) / 2;
      var al;
      if (it.kind === 'w') {
        al = it.al * (0.8 + 0.2 * p) * (reduced ? 1 : (0.82 + 0.18 * Math.sin(t * it.tsp + it.ph)));
        al = Math.min(1, al * (1 + 0.1 * (zoom - 1))) * (1 - 0.45 * fragFade);
      } else {
        al = it.al * fragFade * (0.8 + 0.2 * p);
      }
      it.alpha = al * dimA * spreadFade;
      if (labelA > 0.05 && Math.abs(it.sx - cx) < 150 && it.sy > cy + labelTop - 10 && it.sy < cy + labelTop + 104) it.alpha *= 1 - 0.85 * labelA;
      var wpx, hpx;
      if (it.kind === 'w') { wpx = it.w10 * it.fs / 10; hpx = it.fs * 1.2; }
      else { wpx = it.w10 * it.fs / 10; hpx = it.lines.length * it.fs * 1.32; }
      it.vis = it.sx > -wpx && it.sx < W + wpx && it.sy > -hpx && it.sy < H + hpx;
      it.bw = wpx; it.bh = hpx;
    }
    order.sort(function (a, b) { return a.dp - b.dp; });

    // rastros de luz
    if (!reduced && quality > 0.5) {
      ctx.lineWidth = 1;
      for (var m = 0; m < order.length; m++) {
        var tw = order[m];
        if (!tw.trail || !tw.vis) continue;
        var px0 = tw.sx, py0 = tw.sy;
        ctx.strokeStyle = tw.col;
        for (var j = 1; j <= 7; j++) {
          var tt = theta - j * 0.03;
          var ct = Math.cos(tt), stt = Math.sin(tt);
          var ax = tw.x * ct - tw.y * stt, ay = tw.x * stt + tw.y * ct;
          var qx = cx + ax * sc, qy = cy + (ay * cosT + tw.z * sinT * 0.3) * sc;
          ctx.globalAlpha = 0.32 * (1 - j / 8) * tw.alpha;
          ctx.beginPath(); ctx.moveTo(px0, py0 + tw.fs * 0.1); ctx.lineTo(qx, qy + tw.fs * 0.1); ctx.stroke();
          px0 = qx; py0 = qy;
        }
      }
    }

    // palavras e trechos (do fundo para a frente; trechos por cima)
    for (var n = 0; n < order.length * 2; n++) {
      var o = order[n % order.length];
      if (!o.vis) continue;
      if ((n < order.length) === (o.kind === 'f')) continue;
      if (o.kind === 'w') {
        if (o.alpha < 0.03) continue;
        if (o.glow && o.alpha > 0.3) {
          var gw = o.bw * 1.5 + o.fs * 2, gh = o.fs * 3.2;
          ctx.globalAlpha = o.alpha * 0.2 * (reduced ? 1 : (0.8 + 0.2 * Math.sin(t * 0.9 + o.ph)));
          ctx.drawImage(sprites.glow[o.ci], o.sx - gw / 2, o.sy - gh / 2, gw, gh);
        }
        ctx.globalAlpha = o.alpha;
        ctx.fillStyle = o.col;
        ctx.font = o.fs + o.fontTail;
        ctx.fillText(o.text, o.sx, o.sy);
        if (o.alpha > 0.1) hits.push(o);
      } else if (fragFade < 0.04) {
        // ainda distante: o trecho é só uma pequena estrela
        var da = 0.75 * dimA * spreadFade * (0.8 + 0.2 * (reduced ? 1 : Math.sin(t * o.tsp + o.ph)));
        ctx.globalAlpha = da;
        ctx.fillStyle = o.col;
        ctx.beginPath(); ctx.arc(o.sx, o.sy, 1.7, 0, TAU); ctx.fill();
        ctx.globalAlpha = da * 0.35;
        ctx.strokeStyle = o.col; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(o.sx, o.sy, 5, 0, TAU); ctx.stroke();
        o.dot = true; hits.push(o);
      } else {
        o.dot = false;
        if (o.alpha < 0.03) continue;
        ctx.globalAlpha = Math.min(1, o.alpha * 0.8);
        ctx.drawImage(sprites.shade, o.sx - o.bw * 0.78, o.sy - o.bh * 1.0, o.bw * 1.56, o.bh * 2.0);
        ctx.globalAlpha = o.alpha;
        ctx.fillStyle = o.col;
        ctx.font = o.fontHead + o.fs + o.fontTail;
        var lh = o.fs * 1.32, y0 = o.sy - (o.lines.length - 1) * lh / 2;
        for (var li = 0; li < o.lines.length; li++) ctx.fillText(o.lines[li], o.sx, y0 + li * lh);
        hits.push(o);
      }
    }

    // partículas luminosas flutuando
    ctx.globalCompositeOperation = 'lighter';
    var np = Math.floor(particles.length * quality);
    for (var pi = 0; pi < np; pi++) {
      var pt = particles[pi];
      var ppx = ((pt.x * W + view.panX * pt.f) % W + W) % W;
      var ppy = ((pt.y * H + view.panY * pt.f) % H + H) % H;
      ctx.globalAlpha = pt.a * dimA * (reduced ? 1 : (0.5 + 0.5 * Math.sin(t * pt.sp + pt.ph)));
      ctx.drawImage(sprites.mote, ppx - pt.s / 2, ppy - pt.s / 2, pt.s, pt.s);
    }
    ctx.globalCompositeOperation = 'source-over';

    // fragmento / palavra selecionados
    if (sel) drawSelection(now);

    ctx.globalAlpha = 1;
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawSelection(now) {
    var it = sel.it, age = now - sel.t0;
    var a = age < 300 ? age / 300 : (age > 3700 ? Math.max(0, 1 - (age - 3700) / 800) : 1);
    if (a <= 0) { sel = null; return; }
    var x = it.sx, y = it.sy;
    if (it.kind === 'w') {
      var fs = Math.max(it.fs * 1.35, 20);
      ctx.font = fs + it.fontTail;
      var w = ctx.measureText(it.text).width;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.55 * a;
      ctx.drawImage(sprites.glowViolet, x - w, y - fs * 2.2, w * 2, fs * 4.4);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = a;
      ctx.fillStyle = '#fff';
      ctx.fillText(it.text, x, y);
      ctx.globalAlpha = 0.5 * a;
      ctx.strokeStyle = COLORS.sky; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x, y, Math.max(w / 2 + 14, 26) + (1 - a) * 8, 0, TAU); ctx.stroke();
    } else {
      var f = clamp(it.fs * 1.1, 14, 17.5);
      ctx.font = it.fontHead + f + it.fontTail;
      var maxW = 0;
      for (var i = 0; i < it.lines.length; i++) maxW = Math.max(maxW, ctx.measureText(it.lines[i]).width);
      var lh = f * 1.42, pw = maxW + 30, ph = it.lines.length * lh + 22;
      var bx = clamp(x, pw / 2 + 8, W - pw / 2 - 8), by = clamp(y, ph / 2 + 8, H - ph / 2 - 8);
      ctx.globalAlpha = 0.9 * a;
      ctx.fillStyle = 'rgba(5,5,11,.86)';
      roundRect(bx - pw / 2, by - ph / 2, pw, ph, 12); ctx.fill();
      ctx.globalAlpha = 0.5 * a;
      ctx.strokeStyle = COLORS.violet; ctx.lineWidth = 1; ctx.stroke();
      ctx.globalAlpha = a;
      ctx.fillStyle = '#fff';
      var y0 = by - (it.lines.length - 1) * lh / 2;
      for (var j = 0; j < it.lines.length; j++) ctx.fillText(it.lines[j], bx, y0 + j * lh);
    }
  }

  /* ---------- atualização ---------- */
  function update(dt, now) {
    var moving = pointers.size > 0;

    if (!reduced) {
      var slow = sel ? 0.3 : 1;
      if (mode === 'reading') slow *= 0.6;
      if (!moving) auto += AUTO_SPEED * slow * dt;
      dirty = true;
    }

    if (Math.abs(rotVel) > 0.0005) {
      view.rot += rotVel * dt;
      rotVel *= Math.exp(-dt * 2.4);
      dirty = true;
    } else rotVel = 0;

    if (!moving && !tween && (Math.abs(velX) > 2 || Math.abs(velY) > 2)) {
      view.panX += velX * dt; view.panY += velY * dt;
      var d = Math.exp(-dt * 3.2);
      velX *= d; velY *= d;
      clampPan();
      dirty = true;
    }

    if (tween) {
      var k = clamp((now - tween.t0) / tween.dur, 0, 1), e = easeInOut(k);
      view.zoom = tween.z0 + (tween.z1 - tween.z0) * e;
      view.panX = tween.x0 + (tween.x1 - tween.x0) * e;
      view.panY = tween.y0 + (tween.y1 - tween.y0) * e;
      if (k >= 1) tween = null;
      dirty = true;
    }

    var ds = spreadTarget - spread;
    if (Math.abs(ds) > 0.001) { spread += ds * (1 - Math.exp(-dt * 2.3)); dirty = true; }
    else spread = spreadTarget;
    var dd = spreadTarget - dim;
    if (Math.abs(dd) > 0.001) { dim += dd * (1 - Math.exp(-dt * 2.3)); dirty = true; }
    else dim = spreadTarget;
    if (flash > 0.01) { flash *= Math.exp(-dt * 1.6); dirty = true; } else flash = 0;

    if (sel) {
      if (now - sel.t0 > 4500) sel = null;
      dirty = true;
    }

    // adapta a qualidade para celulares intermediários
    emaDt = emaDt * 0.95 + dt * 0.05;
    qualityTimer += dt;
    if (qualityTimer > 2.5) {
      qualityTimer = 0;
      if (emaDt > 0.026 && quality > 0.45) quality = Math.max(0.45, quality - 0.2);
      else if (emaDt < 0.019 && quality < 1) quality = Math.min(1, quality + 0.1);
    }
  }

  function updateOverlay() {
    var label = opts.coreLabel;
    if (label) {
      var z = view.zoom;
      var off = 26 + 16 * Math.min(z, 2.4);
      var o = 1 - smooth(1.5, 2.4, z);
      label.style.transform = 'translate3d(' + coreX.toFixed(1) + 'px,' + (coreY + off).toFixed(1) + 'px,0)';
      label.style.setProperty('--o', o.toFixed(2));
    }
    var moved = view.zoom > 1.15 || Math.abs(view.panX) > 24 || Math.abs(view.panY) > 24;
    if (moved !== movedState) {
      movedState = moved;
      if (opts.resetBtn) opts.resetBtn.classList.toggle('is-visible', moved && mode === 'explore');
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (document.hidden) { lastT = now; return; }
    var dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    update(dt, now);
    if (mode === 'reading' && spread > 0.98 && !reduced && (frameCount++ & 1)) return;  // economiza bateria com a carta aberta
    if (dirty) {
      render(now);
      updateOverlay();
      if (reduced) dirty = false;
    }
  }
  var frameCount = 0;

  /* ---------- gestos ---------- */
  var pointers = new Map();
  var gest = null, tap = null, lastTap = null, lastMoveT = 0;
  var interacted = false;

  function markInteracted() {
    if (interacted) return;
    interacted = true;
    if (opts.hud) setTimeout(function () { opts.hud.classList.add('is-hidden'); }, 1200);
  }

  function twoPointers() {
    var arr = [];
    pointers.forEach(function (p) { if (arr.length < 2) arr.push(p); });
    var a = arr[0], b = arr[1];
    return {
      mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2,
      d: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)),
      ang: Math.atan2(b.y - a.y, b.x - a.x)
    };
  }

  function onDown(e) {
    if (mode !== 'explore') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ok */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    tween = null; velX = velY = 0; rotVel = 0;
    if (pointers.size === 1) {
      tap = { x: e.clientX, y: e.clientY, t: performance.now(), ok: true };
      lastMoveT = performance.now();
    } else {
      if (tap) tap.ok = false;
      if (pointers.size >= 2) gest = twoPointers();
    }
    canvas.classList.add('is-dragging');
    markInteracted();
    dirty = true;
  }

  function onMove(e) {
    var p = pointers.get(e.pointerId);
    if (!p || mode !== 'explore') return;
    var nx = e.clientX, ny = e.clientY;
    if (pointers.size === 1) {
      var dx = nx - p.x, dy = ny - p.y;
      p.x = nx; p.y = ny;
      if (tap && tap.ok && Math.hypot(nx - tap.x, ny - tap.y) > 9) tap.ok = false;
      if (!tap || !tap.ok) {
        view.panX += dx; view.panY += dy;
        clampPan();
        var now = performance.now(), dt = Math.max(1, now - lastMoveT) / 1000;
        lastMoveT = now;
        velX = velX * 0.5 + (dx / dt) * 0.5;
        velY = velY * 0.5 + (dy / dt) * 0.5;
      }
    } else {
      p.x = nx; p.y = ny;
      var g = twoPointers();
      if (gest) {
        view.panX += g.mx - gest.mx;
        view.panY += g.my - gest.my;
        var da = g.ang - gest.ang;
        if (da > Math.PI) da -= TAU; else if (da < -Math.PI) da += TAU;
        view.rot += da;
        rotVel = da * 40 * 0.3 + rotVel * 0.7;
        zoomAt(g.mx, g.my, view.zoom * (g.d / gest.d));
      }
      gest = g;
    }
    dirty = true;
  }

  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    var now = performance.now();
    if (pointers.size === 0) {
      canvas.classList.remove('is-dragging');
      gest = null;
      if (tap && tap.ok && now - tap.t < 500 && e.type === 'pointerup') {
        handleTap(tap.x, tap.y);
        velX = velY = 0;
      } else if (now - lastMoveT > 90) {
        velX = velY = 0;
      }
      tap = null;
      if (Math.abs(rotVel) < 0.15) rotVel = 0;
    } else if (pointers.size === 1) {
      gest = null; tap = null; velX = velY = 0;
    } else {
      gest = twoPointers();
    }
    dirty = true;
  }

  function selectAt(x, y) {
    var best = null, bd = 1e12;
    for (var i = 0; i < hits.length; i++) {
      var h = hits[i];
      var w = h.kind === 'f' && h.dot ? 26 : h.bw, hh = h.kind === 'f' && h.dot ? 26 : h.bh;
      var dx = Math.abs(x - h.sx), dy = Math.abs(y - h.sy);
      if (dx <= w / 2 + 12 && dy <= hh / 2 + 12) {
        var d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = h; }
      }
    }
    return best;
  }

  function handleTap(x, y) {
    var now = performance.now();
    var coreHit = 66 * Math.min(1 + (view.zoom - 1) * 0.5, 2.2);
    if (Math.hypot(x - coreX, y - coreY) < coreHit) {
      lastTap = null;
      if (opts.onCoreTap) opts.onCoreTap();
      return;
    }
    var h = selectAt(x, y);
    if (h) {
      sel = (sel && sel.it === h) ? null : { it: h, t0: now };
      lastTap = null;
      dirty = true;
      return;
    }
    sel = null;
    if (lastTap && now - lastTap.t < 330 && Math.hypot(x - lastTap.x, y - lastTap.y) < 36) {
      lastTap = null;
      if (view.zoom > 1.8) flyTo(1, 0, 0, 700);
      else {
        var nz = 2.8, k = nz / view.zoom;
        var ox = x - W / 2, oy = y - H / 2;
        flyTo(nz, ox - k * (ox - view.panX), oy - k * (oy - view.panY), 700);
      }
    } else lastTap = { x: x, y: y, t: now };
  }

  function onWheel(e) {
    if (mode !== 'explore') return;
    e.preventDefault();
    tween = null;
    var dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAt(e.clientX, e.clientY, view.zoom * Math.exp(-dy * 0.0016));
    markInteracted();
  }

  function onKey(e) {
    if (mode !== 'explore') return;
    if (e.key === '+' || e.key === '=') { zoomAt(W / 2, H / 2, view.zoom * 1.2); markInteracted(); }
    else if (e.key === '-' || e.key === '_') { zoomAt(W / 2, H / 2, view.zoom / 1.2); markInteracted(); }
    else if (e.key === '0') flyTo(1, 0, 0, 600);
    else if (e.key === 'Enter' && document.activeElement === canvas && opts.onCoreTap) opts.onCoreTap();
  }

  /* ---------- API pública ---------- */
  function init(o) {
    opts = o;
    canvas = o.canvas;
    ctx = canvas.getContext('2d', { alpha: true });
    buildSprites();
    resize();
    buildItems();
    buildStars();
    buildNebula();

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('lostpointercapture', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', function () { setTimeout(resize, 200); });
    // impede o zoom nativo do Safari (iOS) durante a pinça na galáxia
    ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (n) {
      document.addEventListener(n, function (e) { e.preventDefault(); });
    });
    document.addEventListener('visibilitychange', function () { lastT = performance.now(); dirty = true; });

    if (opts.resetBtn) opts.resetBtn.addEventListener('click', function () { flyTo(1, 0, 0, 800); });
    if (opts.hud) setTimeout(function () { opts.hud.classList.add('is-hidden'); }, 14000);

    lastT = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function setReading(on) {
    mode = on ? 'reading' : 'explore';
    spreadTarget = on ? 1 : 0;
    if (on) {
      flash = 1; sel = null; pointers.clear(); tween = null;
      velX = velY = rotVel = 0;
      canvas.classList.remove('is-dragging');
      if (opts.resetBtn) opts.resetBtn.classList.remove('is-visible');
    } else {
      movedState = !movedState;      // força atualização do botão de reset
    }
    dirty = true;
  }

  window.Galaxy = {
    init: init,
    setReading: setReading,
    resetView: function () { flyTo(1, 0, 0, 800); },
    // utilitários para testes
    _debug: function () { return { view: view, items: items.length, quality: quality, mode: mode }; },
    _focus: function (z, px, py) { view.zoom = z; view.panX = px || 0; view.panY = py || 0; dirty = true; }
  };
})();
