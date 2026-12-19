/* Gravity Merge - 零依赖 Canvas 2D 垂直切片 */
(function () {
  "use strict";

  // ---------- 基础配置 ----------
  var W = 600, H = 900, WALL = 14;
  var LEFT = WALL, RIGHT = W - WALL, TOP = WALL, BOTTOM = H - WALL;
  var G = 2200, REST = 0.12, FRICT = 0.94, MAX_SPEED = 2600;
  var STEP = 1 / 120, ROT_DUR = 0.8, DANGER_LIMIT = 2.5, DANGER_GAP = 58;
  var SS = 2; // 精灵超采样

  var TIERS = [
    { r: 16, c1: "#BFF6FF", c2: "#31D0E8", c3: "#0B6E82" },
    { r: 22, c1: "#D9C8FF", c2: "#8B5CF6", c3: "#4C1D95" },
    { r: 29, c1: "#FFC9E4", c2: "#F472B6", c3: "#9D174D" },
    { r: 38, c1: "#FFD9A8", c2: "#FB923C", c3: "#9A3412" },
    { r: 48, c1: "#FFF3B0", c2: "#FACC15", c3: "#A16207" },
    { r: 60, c1: "#FFFFFF", c2: "#E2F6FF", c3: "#7DD3FC" }
  ];
  var MAX_TIER = TIERS.length - 1;

  var canvas = document.getElementById("game");
  var ctx = canvas.getContext("2d");
  var bgGrad = null;

  // ---------- 状态 ----------
  var balls, particles, stars, sprites;
  var angle, rotating, rotFrom, rotTo, rotT;
  var mergesSinceRotation, totalMerges;
  var score, best, combo, lastMergeAt;
  var nextTier, aimX, aimY, dropCd, shake, dangerT, graceT, warnT;
  var state, started, time, lastT, acc;

  try {
    best = parseInt(localStorage.getItem("gm_best") || "0", 10) || 0;
  } catch (e) {
    best = 0;
  }

  // ---------- 工具 ----------
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function normAngle(a) {
    a = a % (Math.PI * 2);
    if (a < 0) a += Math.PI * 2;
    return a;
  }
  function randTier() { return Math.floor(Math.random() * 3); }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y);
    c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r);
    c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r);
    c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }

  // ---------- 预渲染球体 ----------
  function makeOrbSprite(tier) {
    var t = TIERS[tier];
    var r = t.r;
    var pad = Math.ceil(r * 0.7);
    var size = Math.ceil((r + pad) * 2);
    var c = document.createElement("canvas");
    c.width = size * SS;
    c.height = size * SS;
    var g = c.getContext("2d");
    g.scale(SS, SS);
    var cx = r + pad, cy = r + pad;

    g.shadowColor = t.c2;
    g.shadowBlur = r * 0.6;
    var grd = g.createRadialGradient(
      cx - r * 0.35, cy - r * 0.38, r * 0.08,
      cx, cy, r
    );
    grd.addColorStop(0, t.c1);
    grd.addColorStop(0.5, t.c2);
    grd.addColorStop(1, t.c3);
    g.fillStyle = grd;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();

    g.shadowBlur = 0;
    g.fillStyle = "rgba(255,255,255,0.35)";
    g.beginPath();
    g.arc(cx - r * 0.32, cy - r * 0.36, r * 0.22, 0, Math.PI * 2);
    g.fill();

    return { canvas: c, size: size };
  }

  function buildSprites() {
    sprites = [];
    for (var i = 0; i < TIERS.length; i++) sprites.push(makeOrbSprite(i));
  }

  // ---------- 背景星点 ----------
  function buildStars() {
    stars = [];
    for (var i = 0; i < 80; i++) {
      stars.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: 0.6 + Math.random() * 1.6,
        a: 0.15 + Math.random() * 0.5,
        p: Math.random() * Math.PI * 2
      });
    }
  }

  // ---------- 音效 ----------
  var actx = null;
  function initAudio() {
    if (!actx) {
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) actx = new AC();
      } catch (e) { actx = null; }
    }
    if (actx && actx.state === "suspended") actx.resume();
  }
  function beep(freq, dur, type, vol) {
    if (!actx) return;
    try {
      var o = actx.createOscillator();
      var g = actx.createGain();
      o.type = type || "sine";
      o.frequency.value = freq;
      g.gain.value = vol || 0.05;
      g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
      o.connect(g);
      g.connect(actx.destination);
      o.start();
      o.stop(actx.currentTime + dur);
    } catch (e) { /* ignore */ }
  }
  function failSound() {
    if (!actx) return;
    beep(220, 0.18, "sawtooth", 0.06);
    setTimeout(function () { beep(160, 0.22, "sawtooth", 0.05); }, 110);
  }

  // ---------- 生命周期 ----------
  function reset() {
    balls = [];
    particles = [];
    score = 0;
    combo = 0;
    lastMergeAt = -10;
    mergesSinceRotation = 0;
    totalMerges = 0;
    angle = 0;
    rotating = false;
    rotFrom = 0;
    rotTo = 0;
    rotT = 0;
    dropCd = 0.35;
    shake = 0;
    dangerT = 0;
    graceT = 0;
    warnT = 0;
    nextTier = randTier();
    aimX = W / 2;
    aimY = H / 2;
    state = "playing";
    started = true;
  }

  function gameOver() {
    if (state !== "playing") return;
    state = "over";
    shake = 18;
    burst(W / 2, H / 2, 4, 36);
    failSound();
    if (score > best) {
      best = score;
      try { localStorage.setItem("gm_best", String(best)); } catch (e) { /* ignore */ }
    }
  }

  function startRotation() {
    if (rotating) return;
    rotFrom = angle;
    rotTo = angle + Math.PI / 2;
    rotT = 0;
    rotating = true;
    dropCd = Math.max(dropCd, 0.7);
    beep(220, 0.1, "triangle", 0.045);
    setTimeout(function () { beep(330, 0.1, "triangle", 0.035); }, 120);
  }

  // ---------- 投放 ----------
  function launcherPosition(r) {
    var a = normAngle(angle);
    var gx = Math.sin(a), gy = Math.cos(a);
    var x, y;
    if (Math.abs(gy) > 0.5) {
      x = clamp(aimX, LEFT + 40, RIGHT - 40);
      y = gy > 0 ? TOP : BOTTOM;
    } else {
      y = clamp(aimY, TOP + 40, BOTTOM - 40);
      x = gx > 0 ? LEFT : RIGHT;
    }
    return { x: x + gx * (r + 4), y: y + gy * (r + 4) };
  }

  function drop() {
    if (state !== "playing" || rotating || dropCd > 0) return;
    var tier = nextTier;
    var r = TIERS[tier].r;
    var p = launcherPosition(r);
    var a = normAngle(angle);
    balls.push({
      x: p.x, y: p.y,
      vx: Math.sin(a) * 70,
      vy: Math.cos(a) * 70,
      tier: tier,
      r: r
    });
    dropCd = 0.42;
    nextTier = randTier();
    beep(150, 0.05, "square", 0.035);
  }

  // ---------- 粒子 ----------
  function burst(x, y, tier, n) {
    var c = TIERS[Math.min(tier, MAX_TIER)].c2;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var s = 60 + Math.random() * 260;
      particles.push({
        x: x, y: y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: 0.45 + Math.random() * 0.45,
        max: 0.9,
        r: 1.5 + Math.random() * 3.5,
        c: c
      });
    }
  }

  function updateParticles(dt) {
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.vy += 420 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }
  }

  // ---------- 物理 ----------
  function collideWalls(b) {
    var r = b.r;
    if (b.x - r < LEFT) { b.x = LEFT + r; if (b.vx < 0) { b.vx = -b.vx * REST; b.vy *= FRICT; } }
    if (b.x + r > RIGHT) { b.x = RIGHT - r; if (b.vx > 0) { b.vx = -b.vx * REST; b.vy *= FRICT; } }
    if (b.y - r < TOP) { b.y = TOP + r; if (b.vy < 0) { b.vy = -b.vy * REST; b.vx *= FRICT; } }
    if (b.y + r > BOTTOM) { b.y = BOTTOM - r; if (b.vy > 0) { b.vy = -b.vy * REST; b.vx *= FRICT; } }
  }

  function separate(a, b, nx, ny, overlap) {
    var im1 = 1 / (a.r * a.r);
    var im2 = 1 / (b.r * b.r);
    var sum = im1 + im2;
    a.x -= nx * overlap * (im1 / sum);
    a.y -= ny * overlap * (im1 / sum);
    b.x += nx * overlap * (im2 / sum);
    b.y += ny * overlap * (im2 / sum);
    var rvx = b.vx - a.vx;
    var rvy = b.vy - a.vy;
    var vn = rvx * nx + rvy * ny;
    if (vn < 0) {
      var j = -(1 + REST) * vn / sum;
      a.vx -= j * nx * im1;
      a.vy -= j * ny * im1;
      b.vx += j * nx * im2;
      b.vy += j * ny * im2;
    }
  }

  function registerMerge(tier, x, y) {
    combo = (time - lastMergeAt < 0.9) ? Math.min(8, combo + 1) : 1;
    lastMergeAt = time;
    score += (tier + 1) * 10 * combo;
    totalMerges++;
    mergesSinceRotation++;
    burst(x, y, tier, 10 + combo * 3);
    shake = Math.max(shake, 2 + combo * 1.2);
    beep(280 + tier * 80 + combo * 18, 0.08, "sine", 0.05);
  }

  function mergeAt(a, b) {
    var x = (a.x + b.x) / 2;
    var y = (a.y + b.y) / 2;
    var vx = (a.vx + b.vx) / 2;
    var vy = (a.vy + b.vy) / 2;
    var next = a.tier + 1;

    if (next > MAX_TIER) {
      registerMerge(MAX_TIER, x, y);
      score += 500;
      burst(x, y, MAX_TIER, 26);
      beep(660, 0.18, "triangle", 0.06);
      return null;
    }

    registerMerge(next - 1, x, y);
    var r = TIERS[next].r;
    return {
      x: clamp(x, LEFT + r, RIGHT - r),
      y: clamp(y, TOP + r, BOTTOM - r),
      vx: vx, vy: vy,
      tier: next, r: r
    };
  }

  function resolvePairs() {
    var dead = new Set();
    var created = [];

    for (var i = 0; i < balls.length; i++) {
      var a = balls[i];
      if (dead.has(a)) continue;
      for (var j = i + 1; j < balls.length; j++) {
        var b = balls[j];
        if (dead.has(b)) continue;
        var dx = b.x - a.x;
        var dy = b.y - a.y;
        var d2 = dx * dx + dy * dy;
        var min = a.r + b.r;
        if (d2 >= min * min) continue;
        var d = Math.sqrt(d2) || 0.001;

        if (a.tier === b.tier) {
          dead.add(a);
          dead.add(b);
          var nb = mergeAt(a, b);
          if (nb) created.push(nb);
        } else {
          separate(a, b, dx / d, dy / d, min - d);
        }
      }
    }

    if (dead.size) {
      balls = balls.filter(function (b) { return !dead.has(b); });
      for (var k = 0; k < created.length; k++) balls.push(created[k]);
    }
  }

  function ceilingDistance(b) {
    var a = normAngle(angle);
    if (a < Math.PI / 4 || a >= Math.PI * 7 / 4) return b.y - b.r - TOP;
    if (a < Math.PI * 3 / 4) return (b.x - b.r) - LEFT;
    if (a < Math.PI * 5 / 4) return BOTTOM - (b.y + b.r);
    return RIGHT - (b.x + b.r);
  }

  function updateDanger(dt) {
    var near = false;
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i];
      if (Math.sqrt(b.vx * b.vx + b.vy * b.vy) > 140) continue;
      if (ceilingDistance(b) < DANGER_GAP) { near = true; break; }
    }
    if (near) dangerT += dt; else dangerT = Math.max(0, dangerT - dt * 2.5);
    warnT = dangerT > 0.7 ? 1 : 0;
    if (dangerT >= DANGER_LIMIT) gameOver();
  }

  function update(dt) {
    time += dt;
    if (shake > 0) shake = Math.max(0, shake - dt * 30);
    if (dropCd > 0) dropCd -= dt;
    if (graceT > 0) graceT -= dt;

    updateParticles(dt);

    if (state !== "playing") return;

    if (rotating) {
      rotT += dt;
      var k = Math.min(1, rotT / ROT_DUR);
      var e = k < 0.5 ? 2 * k * k : -1 + (4 - 2 * k) * k;
      angle = rotFrom + (rotTo - rotFrom) * e;
      if (k >= 1) {
        rotating = false;
        angle = normAngle(rotTo);
        graceT = 1.2;
      }
    }

    var gx = Math.sin(angle) * G;
    var gy = Math.cos(angle) * G;
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i];
      b.vx += gx * dt;
      b.vy += gy * dt;
      var sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (sp > MAX_SPEED) {
        b.vx *= MAX_SPEED / sp;
        b.vy *= MAX_SPEED / sp;
      }
      b.vx *= 0.999;
      b.vy *= 0.999;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      collideWalls(b);
    }

    resolvePairs();

    if (!rotating && mergesSinceRotation >= 10) {
      mergesSinceRotation -= 10;
      startRotation();
    }

    if (!rotating && graceT <= 0) updateDanger(dt);
  }

  // ---------- 渲染 ----------
  function getBackground() {
    if (!bgGrad) {
      bgGrad = ctx.createRadialGradient(W / 2, H * 0.32, 60, W / 2, H * 0.5, H * 0.92);
      bgGrad.addColorStop(0, "#182044");
      bgGrad.addColorStop(0.55, "#10162e");
      bgGrad.addColorStop(1, "#0b1020");
    }
    return bgGrad;
  }

  function drawBackground() {
    ctx.fillStyle = getBackground();
    ctx.fillRect(0, 0, W, H);
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      var a = s.a * (0.55 + 0.45 * Math.sin(time * 0.9 + s.p));
      ctx.globalAlpha = a;
      ctx.fillStyle = "#cfe6ff";
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawContainer() {
    roundRect(ctx, LEFT, TOP, RIGHT - LEFT, BOTTOM - TOP, 24);
    ctx.fillStyle = "rgba(15,22,48,0.86)";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.stroke();
  }

  function drawDangerZone() {
    if (rotating) return;
    var a = normAngle(angle);
    var x = LEFT, y = TOP, w = RIGHT - LEFT, h = 70;
    if (a > Math.PI / 4 && a < Math.PI * 3 / 4) {
      x = LEFT; y = TOP; w = 70; h = BOTTOM - TOP;
    } else if (a > Math.PI * 3 / 4 && a < Math.PI * 5 / 4) {
      x = LEFT; y = BOTTOM - 70; w = RIGHT - LEFT; h = 70;
    } else if (a >= Math.PI * 5 / 4 && a < Math.PI * 7 / 4) {
      x = RIGHT - 70; y = TOP; w = 70; h = BOTTOM - TOP;
    }
    var alpha = warnT ? (0.10 + 0.08 * Math.sin(time * 12)) : 0.04;
    ctx.fillStyle = "rgba(255,80,80," + alpha.toFixed(3) + ")";
    ctx.fillRect(x, y, w, h);
  }

  function drawBalls() {
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i];
      var sp = sprites[b.tier];
      var s = sp.size;
      ctx.drawImage(sp.canvas, b.x - s / 2, b.y - s / 2, s, s);
    }
  }

  function drawParticles() {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.c;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawLauncher() {
    if (state !== "playing" || rotating) return;
    var r = TIERS[nextTier].r;
    var p = launcherPosition(r);
    var gx = Math.sin(angle), gy = Math.cos(angle);

    var len;
    if (Math.abs(gy) > 0.5) {
      len = gy > 0 ? (BOTTOM - p.y) : (p.y - TOP);
    } else {
      len = gx > 0 ? (RIGHT - p.x) : (p.x - LEFT);
    }

    ctx.save();
    ctx.setLineDash([6, 10]);
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + gx * len, p.y + gy * len);
    ctx.stroke();
    ctx.restore();

    var sp = sprites[nextTier];
    var s = sp.size;
    ctx.globalAlpha = 0.92;
    ctx.drawImage(sp.canvas, p.x - s / 2, p.y - s / 2, s, s);
    ctx.globalAlpha = 1;
  }

  function drawHUD() {
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 36px system-ui, -apple-system, 'Segoe UI', sans-serif";
    ctx.fillText(String(score), 24, 54);

    ctx.fillStyle = "rgba(255,255,255,0.48)";
    ctx.font = "600 15px system-ui, -apple-system, 'Segoe UI', sans-serif";
    ctx.fillText("最高 " + best, 24, 80);

    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.font = "600 15px system-ui, -apple-system, 'Segoe UI', sans-serif";
    ctx.fillText("再合成 " + (10 - mergesSinceRotation) + " 次转向", W / 2, 54);

    ctx.save();
    ctx.translate(W - 44, 48);
    ctx.rotate(angle);
    ctx.fillStyle = "rgba(255,255,255,0.68)";
    ctx.beginPath();
    ctx.moveTo(0, 11);
    ctx.lineTo(-7, -6);
    ctx.lineTo(7, -6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    if (!started) {
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.font = "600 17px system-ui, -apple-system, 'Segoe UI', sans-serif";
      ctx.fillText("移动瞄准 · 点击投放", W / 2, H - 40);
    }
  }

  function drawOverlay() {
    if (state !== "over") return;
    ctx.fillStyle = "rgba(6,10,24,0.78)";
    ctx.fillRect(0, 0, W, H);

    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.font = "600 18px system-ui, -apple-system, 'Segoe UI', sans-serif";
    ctx.fillText("本局得分", W / 2, H / 2 - 92);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 84px system-ui, -apple-system, 'Segoe UI', sans-serif";
    ctx.fillText(String(score), W / 2, H / 2 + 4);

    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.font = "600 17px system-ui, -apple-system, 'Segoe UI', sans-serif";
    ctx.fillText("最高 " + best, W / 2, H / 2 + 46);

    ctx.fillStyle = "rgba(255,255,255,0.82)";
    ctx.font = "600 19px system-ui, -apple-system, 'Segoe UI', sans-serif";
    ctx.fillText("点击任意处重开", W / 2, H / 2 + 120);
  }

  function render() {
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }
    drawBackground();
    drawContainer();
    drawDangerZone();
    drawBalls();
    drawParticles();
    drawLauncher();
    drawHUD();
    ctx.restore();
    drawOverlay();
  }

  // ---------- 输入 ----------
  function toLogical(e) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (W / rect.width),
      y: (e.clientY - rect.top) * (H / rect.height)
    };
  }

  canvas.addEventListener("pointermove", function (e) {
    var p = toLogical(e);
    aimX = p.x;
    aimY = p.y;
  });

  canvas.addEventListener("pointerdown", function (e) {
    e.preventDefault();
    initAudio();
    var p = toLogical(e);
    aimX = p.x;
    aimY = p.y;
    if (state === "over") { reset(); return; }
    started = true;
    drop();
  });

  window.addEventListener("keydown", function (e) {
    if (e.code === "Space" || e.code === "Enter" || e.code === "ArrowDown") {
      e.preventDefault();
      initAudio();
      if (state === "over") { reset(); return; }
      started = true;
      drop();
    } else if (e.code === "ArrowLeft") {
      aimX = clamp(aimX - 26, LEFT + 40, RIGHT - 40);
    } else if (e.code === "ArrowRight") {
      aimX = clamp(aimX + 26, LEFT + 40, RIGHT - 40);
    } else if (e.code === "ArrowUp") {
      aimY = clamp(aimY - 26, TOP + 40, BOTTOM - 40);
    } else if (e.code === "ArrowDown") {
      aimY = clamp(aimY + 26, TOP + 40, BOTTOM - 40);
    }
  });

  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var s = Math.min(window.innerWidth / W, window.innerHeight / H);
    canvas.style.width = (W * s) + "px";
    canvas.style.height = (H * s) + "px";
    bgGrad = null;
  }
  window.addEventListener("resize", resize);

  // ---------- 启动 ----------
  buildSprites();
  buildStars();
  resize();

  balls = [];
  particles = [];
  angle = 0;
  rotating = false;
  rotFrom = 0;
  rotTo = 0;
  rotT = 0;
  mergesSinceRotation = 0;
  totalMerges = 0;
  score = 0;
  combo = 0;
  lastMergeAt = -10;
  nextTier = randTier();
  aimX = W / 2;
  aimY = H / 2;
  dropCd = 0;
  shake = 0;
  dangerT = 0;
  graceT = 0;
  warnT = 0;
  state = "playing";
  started = false;
  time = 0;
  acc = 0;
  lastT = performance.now();

  function loop(now) {
    var frame = Math.min((now - lastT) / 1000, 0.05);
    lastT = now;
    acc += frame;
    var n = 0;
    while (acc >= STEP && n < 8) {
      update(STEP);
      acc -= STEP;
      n++;
    }
    render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
