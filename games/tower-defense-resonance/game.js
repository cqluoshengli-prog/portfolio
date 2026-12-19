/* Resonance Field · 共鸣光域 — 零依赖 Canvas 2D 塔防原型
   核心：塔不发射子弹，只投射能量场；敌人只在场内受伤，多场重叠伤害倍增。 */
(function () {
  "use strict";

  // ============================================================
  // 0. 画布
  // ============================================================
  var W = 960, H = 640;
  var canvas = document.getElementById("game");
  var ctx = canvas.getContext("2d");
  var DPR = Math.min(2, window.devicePixelRatio || 1);

  function fit() {
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    var s = Math.min(window.innerWidth / W, window.innerHeight / H) * 0.98;
    canvas.style.width = (W * s) + "px";
    canvas.style.height = (H * s) + "px";
  }
  window.addEventListener("resize", fit);
  fit();

  // ============================================================
  // 1. 工具
  // ============================================================
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rr(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
  function poly(cx, cy, r, n, rot) {
    ctx.beginPath();
    for (var i = 0; i < n; i++) {
      var a = rot + i * Math.PI * 2 / n;
      var px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath();
  }
  function hexA(hex, a) {
    var h = hex.replace("#", "");
    var r = parseInt(h.substring(0, 2), 16);
    var g = parseInt(h.substring(2, 4), 16);
    var b = parseInt(h.substring(4, 6), 16);
    return "rgba(" + r + "," + g + "," + b + "," + a + ")";
  }
  function fmt(n) { return String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }

  // ============================================================
  // 2. 路径 / 建造位
  // ============================================================
  var PATH = [[-40, 150], [760, 150], [760, 330], [200, 330], [200, 520], [720, 520]];
  var SEGS = [], TOTAL = 0;
  for (var si = 1; si < PATH.length; si++) {
    var pa = PATH[si - 1], pb = PATH[si];
    var plen = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    SEGS.push({ a: pa, b: pb, len: plen, s: TOTAL });
    TOTAL += plen;
  }
  function posAt(d) {
    if (d <= 0) return { x: PATH[0][0], y: PATH[0][1] };
    for (var i = 0; i < SEGS.length; i++) {
      var s = SEGS[i];
      if (d <= s.s + s.len) {
        var t = (d - s.s) / s.len;
        return { x: s.a[0] + (s.b[0] - s.a[0]) * t, y: s.a[1] + (s.b[1] - s.a[1]) * t };
      }
    }
    var L = PATH[PATH.length - 1];
    return { x: L[0], y: L[1] };
  }
  var CORE = { x: 720, y: 520 };

  // 中排 / 下排的建造位天然同时覆盖两条相邻路径 —— 这是本作的核心策略空间
  var PADS = [
    // 上排：只覆盖上面那条路
    [120, 98], [285, 98], [450, 98], [615, 98],
    // 中排：同时覆盖第 1、2 段路（间距 90，小于最小半径）
    [80, 240], [250, 240], [420, 240], [590, 240], [700, 240],
    // 下排：同时覆盖第 2、3 段路
    [95, 425], [265, 425], [435, 425], [605, 425],
    // 右侧转角
    [835, 340]
  ];

  // ============================================================
  // 3. 数据
  // ============================================================
  var TD = {
    prism: { name: "棱镜", en: "PRISM", cost: 60, color: "#3fe4ff", hot: "1", dps: 16, pulse: 26, r: 120, up: [50, 80], desc: "均衡连锁" },
    abyss: { name: "深渊", en: "ABYSS", cost: 80, color: "#c7a2ff", hot: "2", dps: 26, pulse: 36, r: 92, up: [70, 105], desc: "高爆脉冲" },
    frost: { name: "霜环", en: "FROST", cost: 55, color: "#93cfff", hot: "3", dps: 7, pulse: 16, r: 132, up: [45, 75], desc: "减速连锁", slow: 0.25 },
    lance: { name: "长矛", en: "LANCE", cost: 95, color: "#6dffc0", hot: "4", dps: 20, pulse: 32, r: 108, up: [85, 120], desc: "破甲脉冲", pierce: true }
  };
  var TKEYS = ["prism", "abyss", "frost", "lance"];

  var ED = {
    grunt:    { hp: 55, speed: 92, bounty: 8, dmg: 1, r: 13, sides: 5, color: "#ff8fa3", armor: 0 },
    runner:   { hp: 38, speed: 158, bounty: 7, dmg: 1, r: 11, sides: 3, color: "#ffd166", armor: 0 },
    swarm:    { hp: 18, speed: 122, bounty: 5, dmg: 1, r: 8, sides: 4, color: "#ff7a4d", armor: 0 },
    armored:  { hp: 120, speed: 58, bounty: 16, dmg: 2, r: 16, sides: 6, color: "#a8b6d4", armor: 4 },
    shield:   { hp: 75, speed: 82, bounty: 15, dmg: 1, r: 14, sides: 6, color: "#d9e6ff", armor: 0, fieldResist: 0.72 },
    splitter: { hp: 85, speed: 74, bounty: 12, dmg: 1, r: 14, sides: 4, color: "#b48cff", armor: 0,
                split: { type: "shard", n: 2 } },
    shard:    { hp: 26, speed: 104, bounty: 3, dmg: 1, r: 8, sides: 4, color: "#cbb2ff", armor: 0 },
    boss:     { hp: 560, speed: 48, bounty: 120, dmg: 6, r: 26, sides: 8, color: "#ff2d55", armor: 4 }
  };

  var WAVES = [
    { groups: [{ t: "grunt", n: 5, gap: 0.9 }] },
    { groups: [{ t: "grunt", n: 8, gap: 0.75 }] },
    { groups: [{ t: "runner", n: 9, gap: 0.5 }] },
    { groups: [{ t: "grunt", n: 8, gap: 0.6 }, { t: "runner", n: 5, gap: 0.45 }, { t: "shield", n: 1, gap: 1 }], g: 0.8 },
    { groups: [{ t: "swarm", n: 20, gap: 0.24 }, { t: "shield", n: 1, gap: 1 }] },
    { groups: [{ t: "armored", n: 4, gap: 1.3 }, { t: "shield", n: 2, gap: 1.0 }], g: 0.8 },
    { groups: [{ t: "swarm", n: 16, gap: 0.24 }, { t: "shield", n: 3, gap: 0.9 }, { t: "runner", n: 6, gap: 0.45 }], g: 0.7 },
    { groups: [{ t: "armored", n: 6, gap: 1.0 }, { t: "grunt", n: 10, gap: 0.5 }], g: 0.8 },
    { groups: [{ t: "splitter", n: 8, gap: 0.8 }, { t: "shield", n: 4, gap: 0.8 }], g: 0.7 },
    { groups: [{ t: "boss", n: 1, gap: 1 }, { t: "shield", n: 4, gap: 0.8 }, { t: "grunt", n: 10, gap: 0.5 }, { t: "swarm", n: 18, gap: 0.25 }], g: 0.9 }
  ];
  var TIPS = {
    2: "点击塔发射光脉冲；光域重叠时，脉冲会连锁跳跃",
    4: "保持连击：连续发射脉冲会让伤害越来越高",
    5: "棱盾：光域被动伤害被大幅削弱，必须用脉冲打",
    6: "装甲：护甲抵消光域伤害，脉冲和长矛无视护甲",
    7: "先脉冲打掉棱盾，否则它们会顶到最后",
    8: "分裂体：死亡后裂成两只小体",
    9: "BOSS：漏掉它扣 6 点生命"
  };

  function genWave(i) {
    var t = i - WAVES.length;
    var pool = ["grunt", "runner", "swarm", "grunt"];
    if (t >= 1) pool.push("armored");
    if (t >= 3) pool.push("splitter");
    var count = 10 + Math.floor(t * 1.4);
    var groups = [];
    if (t % 5 === 4) groups.push({ t: "boss", n: 1 + Math.floor(t / 12), gap: 1.6 });
    groups.push({ t: pool[t % pool.length], n: Math.ceil(count * 0.6), gap: 0.5 });
    groups.push({ t: pool[(t + 1) % pool.length], n: Math.max(1, Math.floor(count * 0.4)), gap: 0.4 });
    return { groups: groups, g: 0.8 };
  }
  function getWave(i) { return i < WAVES.length ? WAVES[i] : genWave(i); }
  function waveTotal() {
    var w = getWave(G.waveIndex); if (!w) return 1;
    var n = 0;
    for (var i = 0; i < w.groups.length; i++) n += w.groups[i].n;
    return n;
  }

  // 波间三选一：规则型强化
  var CARD_POOL = [
    { id: "chainhop", name: "折射回路", desc: "脉冲连锁额外多跳 1 次", tag: "可叠加", color: "#3fe4ff", once: false,
      apply: function (m) { m.chainHop += 1; } },
    { id: "branch", name: "分光棱镜", desc: "每次脉冲多连锁 1 座塔", tag: "可叠加", color: "#c7a2ff", once: false,
      apply: function (m) { m.chainBranch += 1; } },
    { id: "pulsedmg", name: "高能脉冲", desc: "脉冲伤害 +30%", tag: "可叠加", color: "#ffb347", once: false,
      apply: function (m) { m.pulseDmg *= 1.3; } },
    { id: "pulsecd", name: "快充回路", desc: "脉冲冷却 -30%", tag: "可叠加", color: "#93cfff", once: false,
      apply: function (m) { m.pulseCdMul = Math.max(0.35, m.pulseCdMul * 0.7); } },
    { id: "burn", name: "灼热脉冲", desc: "被脉冲命中的敌人燃烧 3 秒", tag: "唯一", color: "#ff8a5c", once: true,
      apply: function (m) { m.burn = true; } },
    { id: "slowpulse", name: "凝滞脉冲", desc: "被脉冲命中的敌人减速 40%，持续 2 秒", tag: "唯一", color: "#93cfff", once: true,
      apply: function (m) { m.slowPulse = true; } },
    { id: "supercharge", name: "超载电容", desc: "超新星充能速度 +40%", tag: "可叠加", color: "#7dffc4", once: false,
      apply: function (m) { m.superCharge *= 1.4; } },
    { id: "superpower", name: "超新星核", desc: "超新星伤害 +30%，范围 +15%", tag: "可叠加", color: "#7dffc4", once: false,
      apply: function (m) { m.superPower *= 1.3; m.superRadius *= 1.15; } },
    { id: "combo", name: "连击大师", desc: "连击伤害成长 +20%，上限更高", tag: "可叠加", color: "#ffcf5c", once: false,
      apply: function (m) { m.comboSlope += 0.006; m.comboCap += 15; } },
    { id: "killcharge", name: "收割充能", desc: "每次击杀额外获得 6 点超新星充能", tag: "可叠加", color: "#7dffc4", once: false,
      apply: function (m) { m.killCharge += 6; } },
    { id: "shieldbreak", name: "破盾脉冲", desc: "脉冲对棱盾额外造成 +50% 伤害", tag: "可叠加", color: "#d9e6ff", once: false,
      apply: function (m) { m.shieldBonus += 0.5; } },
    { id: "fieldboost", name: "常驻光域", desc: "光域被动伤害 +60%", tag: "可叠加", color: "#3fe4ff", once: false,
      apply: function (m) { m.fieldBoost += 0.6; } },
    { id: "lifeclear", name: "余晖护盾", desc: "每清完一波回复 1 点生命", tag: "可叠加", color: "#7dffc4", once: false,
      apply: function (m) { m.lifeclear += 1; } },
    { id: "bounty", name: "战利增幅", desc: "所有击杀金币 +20%", tag: "可叠加", color: "#ffcf5c", once: false,
      apply: function (m) { m.bountyBonus += 0.2; } }
  ];

  // ============================================================
  // 4. 音效（振荡器合成，无外部文件）
  // ============================================================
  var actx = null;
  function audioStart() {
    if (!actx) {
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) actx = new AC();
      } catch (e) { actx = null; }
    }
    if (actx && actx.state === "suspended") actx.resume();
  }
  function tone(f0, f1, dur, type, vol) {
    if (!actx) return;
    try {
      var t = actx.currentTime;
      var o = actx.createOscillator();
      var g = actx.createGain();
      o.type = type || "sine";
      o.frequency.setValueAtTime(f0, t);
      if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* ignore */ }
  }
  function sfxBuild() { tone(440, 660, 0.09, "triangle", 0.05); }
  var lastPulseSfx = 0;
  function sfxPulse(hop, combo) {
    if (G.time - lastPulseSfx < 0.045) return;
    lastPulseSfx = G.time;
    var base = 520 + Math.min(combo, 20) * 14 + hop * 90;
    tone(base, base * 1.5, 0.07, "triangle", 0.028);
  }
  function sfxSuper() {
    tone(220, 1400, 0.35, "sawtooth", 0.06);
    setTimeout(function () { tone(880, 1800, 0.3, "sine", 0.05); }, 80);
  }
  function sfxKill() { tone(420, 720, 0.07, "sine", 0.02); }
  function sfxLeak() { tone(150, 60, 0.28, "sawtooth", 0.06); }
  function sfxWave() { tone(330, 330, 0.16, "sine", 0.04); setTimeout(function () { tone(495, 495, 0.22, "sine", 0.035); }, 120); }
  function sfxCard() { tone(660, 990, 0.12, "triangle", 0.05); setTimeout(function () { tone(990, 1320, 0.16, "sine", 0.04); }, 90); }
  function sfxResonance() { tone(520, 1040, 0.12, "sine", 0.018); }
  function sfxOver() { tone(220, 60, 0.7, "sawtooth", 0.06); }
  function sfxWin() { tone(523, 523, 0.16, "sine", 0.05); setTimeout(function () { tone(659, 659, 0.16, "sine", 0.05); }, 140); setTimeout(function () { tone(784, 784, 0.3, "sine", 0.05); }, 280); }

  // ============================================================
  // 5. 状态
  // ============================================================
  var G = {};
  var BEST = 0, BEST_WAVE = 0;
  try {
    BEST = parseInt(localStorage.getItem("rf_best") || "0", 10) || 0;
    BEST_WAVE = parseInt(localStorage.getItem("rf_wave") || "0", 10) || 0;
  } catch (e) { BEST = 0; BEST_WAVE = 0; }

  var dust = [];
  for (var di = 0; di < 80; di++) {
    dust.push({
      x: Math.random() * W, y: Math.random() * H,
      r: 0.5 + Math.random() * 1.7,
      a: 0.06 + Math.random() * 0.26,
      ph: Math.random() * Math.PI * 2,
      sp: 4 + Math.random() * 10
    });
  }

  function freshMods() {
    return {
      chainHop: 0, chainBranch: 0, pulseDmg: 1, pulseCdMul: 1,
      burn: false, slowPulse: false,
      superCharge: 1, superPower: 1, superRadius: 1,
      comboSlope: 0.03, comboCap: 30,
      killCharge: 0, shieldBonus: 0, fieldBoost: 1,
      lifeclear: 0, bountyBonus: 0
    };
  }

  function reset() {
    G = {
      state: "build",
      endless: false,
      waveIndex: 0,
      lives: 20,
      gold: 240,
      score: 0,
      speed: 1,
      time: 0,
      flow: 0,
      countdown: 9,
      spawnQ: [],
      spawnT: 0,
      enemies: [],
      towers: [],
      parts: [],
      floats: [],
      arcs: [],
      queue: [],
      selBuild: null,
      selTower: null,
      hoverPad: -1,
      hoverCard: -1,
      hoverTower: -1,
      panel: null,
      banner: null,
      bannerT: 0,
      shake: 0,
      flash: 0,
      hurt: 0,
      buildFlash: 0,
      mods: freshMods(),
      cardTaken: {},
      cardOffer: [],
      combo: 0,
      comboT: 0,
      charge: 0,
      superFlash: 0,
      pulseFlash: 0,
      chainT: 0,
      resFlash: 0
    };
    G.banner = { title: "共鸣光域", sub: "点击塔发射光脉冲；光域重叠时，脉冲会连锁跳跃" };
    G.bannerT = 5.0;
  }

  // ============================================================
  // 6. 特效工具
  // ============================================================
  function burst(x, y, color, n, scale) {
    scale = scale || 1;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var sp = (30 + Math.random() * 120) * scale;
      G.parts.push({
        x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        r: (1.2 + Math.random() * 2.4) * scale,
        color: color, life: 0.35 + Math.random() * 0.45, max: 0.8, ring: false
      });
    }
  }
  function ring(x, y, color, r0, r1, life) {
    G.parts.push({ x: x, y: y, color: color, r0: r0, r1: r1, life: life, max: life, ring: true });
  }
  function floatText(x, y, text, color) {
    G.floats.push({ x: x, y: y, text: text, color: color, life: 0.9, max: 0.9 });
  }
  function arc(x1, y1, x2, y2, color, width, life) {
    G.arcs.push({ x1: x1, y1: y1, x2: x2, y2: y2, color: color, w: width || 2, life: life || 0.12, max: life || 0.12 });
  }

  // ============================================================
  // 7. 塔
  // ============================================================
  function towerDpsBase(t) {
    return TD[t.type].dps * Math.pow(1.5, t.level - 1);
  }
  function towerDps(t) { return towerDpsBase(t); }
  function towerRadius(t) {
    return (TD[t.type].r + (t.level - 1) * 8);
  }
  function towerEffRadius(t) { return towerRadius(t); }
  function pulseCooldown(t) { return 0.85 * G.mods.pulseCdMul; }
  function pulseDamage(t) {
    return TD[t.type].pulse * Math.pow(1.5, t.level - 1) * G.mods.pulseDmg;
  }
  function comboMult() {
    return 1 + Math.min(G.combo, G.mods.comboCap) * G.mods.comboSlope;
  }
  function fieldsOverlap(a, b) {
    var d = Math.hypot(a.x - b.x, a.y - b.y);
    return d <= (towerRadius(a) + towerRadius(b)) * 0.92;
  }

  // 核心主动技：发射脉冲，命中当前光域内的所有敌人，并连锁到相邻光域
  function towerPulse(t, dmgMul, hop, visited, isActive, superMode) {
    visited = visited || {};
    var key = String(t.pad);
    if (visited[key]) return;
    visited[key] = true;

    if (isActive) {
      if (t.cd > 0) return;
      t.cd = pulseCooldown(t);
      t.cdMax = t.cd;
    }

    var def = TD[t.type];
    var R = towerRadius(t) * (superMode ? G.mods.superRadius : 1);
    var base = pulseDamage(t) * dmgMul * (superMode ? 2.6 * G.mods.superPower : 1);
    var hits = 0;

    for (var i = 0; i < G.enemies.length; i++) {
      var e = G.enemies[i];
      if (e.dead) continue;
      if (Math.hypot(e.pos.x - t.x, e.pos.y - t.y) > R + e.r) continue;
      var dmg = base;
      if (e.type === "shield") dmg *= (1 + G.mods.shieldBonus);
      e.hp -= dmg;
      e.hitFlash = 0.1;
      hits++;
      if (G.mods.burn) { e.burnT = Math.max(e.burnT, 3); e.burnTick = 0; }
      if (G.mods.slowPulse) { e.pulseSlowT = 2; e.pulseSlowMul = 0.4; }
      arc(t.x, t.y, e.pos.x, e.pos.y, def.color, superMode ? 3 : 1.6, 0.09);
      if (e.hp <= 0) killEnemy(e);
    }

    ring(t.x, t.y, def.color, 8, R, superMode ? 0.5 : 0.3);
    burst(t.x, t.y, def.color, superMode ? 16 : 5, superMode ? 1.2 : 0.65);
    t.flash = 0.18;
    sfxPulse(hop, G.combo);

    if (isActive) {
      G.combo += 1 + Math.max(0, hits - 1) * 0.25;
      G.comboT = 2.6;
      G.charge = Math.min(100, G.charge + (hits * 5 + 3) * G.mods.superCharge);
      G.pulseFlash = 1;
    }

    // 连锁到相邻光域
    var maxHop = 1 + G.mods.chainHop;
    if (hop < maxHop) {
      var cands = [];
      for (var k = 0; k < G.towers.length; k++) {
        var o = G.towers[k];
        if (o === t || visited[String(o.pad)]) continue;
        if (fieldsOverlap(t, o)) cands.push(o);
      }
      cands.sort(function (a, b) {
        return Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y);
      });
      var branches = 2 + G.mods.chainBranch;
      var nextDmg = dmgMul * 0.72;
      for (var q = 0; q < cands.length && q < branches; q++) {
        (function (nt) {
          G.queue.push({
            t: 0.07 * (hop + 1),
            fn: function () { towerPulse(nt, nextDmg, hop + 1, visited, false, superMode); }
          });
        })(cands[q]);
      }
    }
  }

  function fireSuper() {
    if (G.charge < 100 || G.state !== "wave") return;
    G.charge = 0;
    G.superFlash = 1;
    G.flash = 1;
    G.shake = 14;
    var mul = comboMult();
    for (var i = 0; i < G.towers.length; i++) {
      (function (tw, idx) {
        G.queue.push({
          t: 0.04 * idx,
          fn: function () { towerPulse(tw, mul, 0, {}, false, true); }
        });
      })(G.towers[i], i);
    }
    ring(W / 2, H / 2, "#eaffff", 30, 720, 0.75);
    sfxSuper();
  }

  function padFree(i) {
    for (var k = 0; k < G.towers.length; k++) {
      if (G.towers[k].pad === i) return false;
    }
    return true;
  }
  function towerAtPad(i) {
    for (var k = 0; k < G.towers.length; k++) {
      if (G.towers[k].pad === i) return G.towers[k];
    }
    return null;
  }

  function build(i, type) {
    if (G.state === "over" || G.state === "cleared" || G.state === "cards") return false;
    var def = TD[type];
    if (!def) return false;
    if (!padFree(i)) return false;
    if (G.gold < def.cost) return false;
    G.gold -= def.cost;
    var p = PADS[i];
    var t = {
      type: type, pad: i, x: p[0], y: p[1], level: 1,
      spent: def.cost, aim: 0, cd: 0, cdMax: pulseCooldown(),
      flash: 0, spin: Math.random() * Math.PI * 2
    };
    G.towers.push(t);
    G.selTower = t;
    G.selBuild = null;
    burst(t.x, t.y, def.color, 16, 0.9);
    ring(t.x, t.y, def.color, 8, 46, 0.5);
    G.buildFlash = 0.4;
    sfxBuild();
    return true;
  }
  function upgrade(t) {
    var def = TD[t.type];
    if (t.level >= 3) return;
    var cost = def.up[t.level - 1];
    if (G.gold < cost) return;
    G.gold -= cost;
    t.spent += cost;
    t.level++;
    burst(t.x, t.y, def.color, 18, 1);
    ring(t.x, t.y, def.color, 10, 54, 0.55);
    sfxBuild();
  }
  function sell(t) {
    var refund = Math.floor(t.spent * 0.7);
    G.gold += refund;
    floatText(t.x, t.y - 16, "+" + refund, "#ffc94a");
    burst(t.x, t.y, "#8fa6cc", 10, 0.6);
    G.towers = G.towers.filter(function (o) { return o !== t; });
    if (G.selTower === t) G.selTower = null;
    sfxBuild();
  }

  // ============================================================
  // 8. 波次
  // ============================================================
  function startWave(early) {
    if (G.state !== "build") return false;
    if (early && G.countdown > 0.5) {
      var bonus = Math.floor(G.countdown * 3);
      G.gold += bonus;
      floatText(W / 2, 300, "提前开战 +" + bonus + " 金", "#ffc94a");
    }
    G.state = "wave";
    G.countdown = 0;
    G.spawnQ = [];
    var wave = getWave(G.waveIndex);
    var t = 0;
    for (var i = 0; i < wave.groups.length; i++) {
      var grp = wave.groups[i];
      for (var k = 0; k < grp.n; k++) G.spawnQ.push({ t: t + k * grp.gap, type: grp.t });
      t += (grp.n - 1) * grp.gap + (wave.g || 0.8);
    }
    G.spawnT = 0;
    G.banner = { title: "第 " + (G.waveIndex + 1) + " 波", sub: TIPS[G.waveIndex] || "把光域叠起来，三重共鸣伤害最高" };
    G.bannerT = 2.2;
    sfxWave();
    return true;
  }

  function spawn(type) {
    var d = ED[type];
    var scale = Math.pow(1.16, G.waveIndex);
    var hp = d.hp * scale;
    G.enemies.push({
      type: type,
      hp: hp, maxHp: hp,
      speed: d.speed,
      bounty: Math.round(d.bounty + G.waveIndex * 0.7),
      dmg: d.dmg, r: d.r, sides: d.sides, color: d.color,
      armor: d.armor || 0,
      fieldResist: d.fieldResist || 0,
      dist: 0,
      slowMul: 0,
      spin: Math.random() * Math.PI * 2,
      pos: posAt(0),
      dead: false,
      hitFlash: 0,
      n: 0, fieldT: 0,
      burnT: 0, burnTick: 0,
      pulseSlowT: 0, pulseSlowMul: 0,
      cover: null
    });
  }
  function splitEnemy(e) {
    var d = ED[e.type];
    if (!d.split) return;
    for (var i = 0; i < d.split.n; i++) {
      var sd = ED[d.split.type];
      var dd = Math.max(0, e.dist - 6 - i * 10);
      G.enemies.push({
        type: d.split.type,
        hp: e.maxHp * 0.34, maxHp: e.maxHp * 0.34,
        speed: sd.speed, bounty: 3, dmg: 1, r: sd.r, sides: sd.sides,
        color: sd.color, armor: 0, fieldResist: 0,
        dist: dd,
        slowMul: 0, spin: Math.random() * 6,
        pos: posAt(dd),
        dead: false, hitFlash: 0,
        n: 0, fieldT: 0,
        burnT: 0, burnTick: 0,
        pulseSlowT: 0, pulseSlowMul: 0, cover: null
      });
    }
  }

  function saveBest() {
    if (G.score > BEST) BEST = G.score;
    if (G.waveIndex > BEST_WAVE) BEST_WAVE = G.waveIndex;
    try {
      localStorage.setItem("rf_best", String(BEST));
      localStorage.setItem("rf_wave", String(BEST_WAVE));
    } catch (e) { /* ignore */ }
  }

  function waveClear() {
    var bonus = 25 + (G.waveIndex + 1) * 8;
    G.gold += bonus;
    G.score += 100 + G.waveIndex * 40;
    floatText(W / 2, 260, "波次清除  +" + bonus + " 金", "#7dffc4");
    if (G.mods.lifeclear > 0) {
      G.lives = Math.min(20, G.lives + G.mods.lifeclear);
      floatText(W / 2, 292, "余晖护盾  +" + G.mods.lifeclear + " 生命", "#7dffc4");
    }
    G.waveIndex++;
    saveBest();
    if (!G.endless && G.waveIndex >= WAVES.length) {
      G.state = "cleared";
      G.shake = 7;
      ring(CORE.x, CORE.y, "#7dffc4", 20, 150, 0.9);
      burst(CORE.x, CORE.y, "#7dffc4", 36, 1.5);
      sfxWin();
      return;
    }
    offerCards();
  }

  function offerCards() {
    var pool = [];
    for (var i = 0; i < CARD_POOL.length; i++) {
      var c = CARD_POOL[i];
      if (c.once && G.cardTaken[c.id]) continue;
      pool.push(c);
    }
    // 洗牌取 3
    for (var j = pool.length - 1; j > 0; j--) {
      var r = Math.floor(Math.random() * (j + 1));
      var tmp = pool[j]; pool[j] = pool[r]; pool[r] = tmp;
    }
    G.cardOffer = pool.slice(0, 3);
    while (G.cardOffer.length < 3) {
      G.cardOffer.push({ id: "gold", name: "光能补给", desc: "立即获得 120 金", tag: "补给", color: "#ffcf5c", once: false,
        apply: function (m) { G.gold += 120; } });
    }
    G.state = "cards";
    G.selTower = null;
    G.selBuild = null;
    sfxCard();
  }

  function pickCard(idx) {
    if (G.state !== "cards") return;
    var c = G.cardOffer[idx];
    if (!c) return;
    if (c.id !== "gold") {
      G.cardTaken[c.id] = (G.cardTaken[c.id] || 0) + 1;
      c.apply(G.mods);
    } else {
      c.apply(G.mods);
    }
    G.cardOffer = [];
    G.state = "build";
    G.countdown = 14;
    G.banner = { title: c.name, sub: c.desc };
    G.bannerT = 2.0;
    ring(W / 2, H / 2, c.color, 30, 460, 0.7);
    sfxCard();
  }

  function continueEndless() {
    if (G.state !== "cleared") return;
    G.endless = true;
    G.state = "build";
    G.countdown = 14;
    G.banner = { title: "无尽模式", sub: "光域会越来越吃力，看你能撑到第几波" };
    G.bannerT = 2.6;
    sfxWave();
  }

  function gameOver() {
    if (G.state === "over") return;
    G.state = "over";
    G.shake = 22;
    G.hurt = 1;
    saveBest();
    sfxOver();
  }

  // ============================================================
  // 9. 战斗
  // ============================================================
  function killEnemy(e) {
    if (e.dead) return;
    e.dead = true;
    var goldGain = Math.round(e.bounty * (1 + G.mods.bountyBonus));
    G.gold += goldGain;
    G.score += e.bounty * 10;
    if (G.mods.killCharge > 0) {
      G.charge = Math.min(100, G.charge + G.mods.killCharge * G.mods.superCharge);
    }
    burst(e.pos.x, e.pos.y, e.color, e.type === "boss" ? 34 : 9, e.type === "boss" ? 1.8 : 0.9);
    if (e.type === "boss") {
      G.shake = 16;
      ring(e.pos.x, e.pos.y, e.color, 20, 150, 0.8);
      floatText(e.pos.x, e.pos.y - 30, "BOSS 击杀", "#ff8fa3");
    }
    floatText(e.pos.x, e.pos.y - e.r - 6, "+" + goldGain, "#ffc94a");
    splitEnemy(e);
    sfxKill();
  }

  function leak(e) {
    e.dead = true;
    G.lives -= e.dmg;
    G.hurt = 1;
    G.shake = 12;
    burst(CORE.x, CORE.y, "#ff5c7a", 14, 1.2);
    floatText(CORE.x, CORE.y - 40, "-" + e.dmg, "#ff5c7a");
    sfxLeak();
    if (G.lives <= 0) { G.lives = 0; gameOver(); }
  }

  // 光域被动伤害（脉冲是主要输出）
  function dpsAgainst(t, e) {
    var def = TD[t.type];
    var d = towerDps(t) * 0.45 * G.mods.fieldBoost;
    if (e.armor > 0) {
      if (!def.pierce) d = Math.max(0.8, d - e.armor * 0.6);
    }
    if (e.fieldResist > 0) d *= (1 - e.fieldResist);
    return d;
  }

  // ============================================================
  // 10. 更新
  // ============================================================
  function update(dt) {
    G.time += dt;
    G.flow += dt * 55;
    if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 46);
    if (G.flash > 0) G.flash = Math.max(0, G.flash - dt * 1.6);
    if (G.hurt > 0) G.hurt = Math.max(0, G.hurt - dt * 2.2);
    if (G.buildFlash > 0) G.buildFlash = Math.max(0, G.buildFlash - dt * 2);
    if (G.pulseFlash > 0) G.pulseFlash = Math.max(0, G.pulseFlash - dt * 4);
    if (G.superFlash > 0) G.superFlash = Math.max(0, G.superFlash - dt * 2);
    if (G.resFlash > 0) G.resFlash = Math.max(0, G.resFlash - dt * 4);
    if (G.bannerT > 0) G.bannerT = Math.max(0, G.bannerT - dt);

    // 连击衰减
    if (G.state === "wave") {
      if (G.comboT > 0) {
        G.comboT -= dt;
        if (G.comboT <= 0) { G.comboT = 0; G.combo = 0; }
      }
    } else {
      G.combo = 0;
      G.comboT = 0;
    }

    // 塔的脉冲冷却与闪光
    for (var ti = 0; ti < G.towers.length; ti++) {
      var tw = G.towers[ti];
      tw.spin += dt * 0.5;
      if (tw.cd > 0) tw.cd = Math.max(0, tw.cd - dt);
      if (tw.flash > 0) tw.flash = Math.max(0, tw.flash - dt);
    }

    var sdt = 0;
    if (G.state === "build") {
      G.countdown -= dt;
      if (G.countdown <= 0) startWave(false);
    } else if (G.state === "wave") {
      sdt = dt * G.speed;
    } else if (G.state === "cards") {
      // 暂停
    }

    // 生成
    if (G.state === "wave") {
      G.spawnT += sdt;
      while (G.spawnQ.length && G.spawnQ[0].t <= G.spawnT) {
        spawn(G.spawnQ.shift().type);
      }
    }

    // 连锁脉冲队列
    if (G.queue.length) {
      var due = [];
      for (var qi = G.queue.length - 1; qi >= 0; qi--) {
        G.queue[qi].t -= sdt;
        if (G.queue[qi].t <= 0) {
          due.push(G.queue[qi].fn);
          G.queue.splice(qi, 1);
        }
      }
      for (var di = 0; di < due.length; di++) due[di]();
    }

    // 敌人移动
    var alive = 0;
    var i, e;
    for (i = 0; i < G.enemies.length; i++) {
      e = G.enemies[i];
      if (e.dead) continue;
      if (e.hitFlash > 0) e.hitFlash -= sdt;
      e.spin += sdt * (1.4 + e.speed * 0.006);
      var moveSlow = e.slowMul;
      if (e.pulseSlowT > 0) {
        moveSlow = Math.max(moveSlow, e.pulseSlowMul);
        e.pulseSlowT = Math.max(0, e.pulseSlowT - sdt);
      }
      e.dist += e.speed * (1 - moveSlow) * sdt;
      e.pos = posAt(e.dist);
      if (e.dist >= TOTAL) { leak(e); continue; }
      alive++;
    }

    // 光域被动伤害 + 共振视觉
    if (G.state === "wave") {
      for (i = 0; i < G.enemies.length; i++) {
        e = G.enemies[i];
        if (e.dead) continue;

        var n = 0, sumDps = 0, slow = 0;
        var cover = [];
        for (var k = 0; k < G.towers.length; k++) {
          var t = G.towers[k];
          if (Math.hypot(e.pos.x - t.x, e.pos.y - t.y) <= towerRadius(t) + e.r) {
            n++;
            sumDps += dpsAgainst(t, e);
            cover.push(t);
            if (TD[t.type].slow) slow = Math.max(slow, TD[t.type].slow);
          }
        }
        e.slowMul = slow;
        e.cover = n > 0 ? cover : null;

        if (n > 0) {
          var mult = 1 + 0.22 * (n - 1);
          if (n >= 3) mult *= 1.35;
          e.hp -= sumDps * mult * sdt;
          e.hitFlash = Math.max(e.hitFlash, 0.05);
          e.fieldT = n;
          e.n = n;

          // 三重覆盖的共振电弧
          if (n >= 3) {
            e.arcT -= sdt;
            if (e.arcT <= 0) {
              e.arcT = 0.14;
              for (var c = 0; c < cover.length; c++) {
                if (Math.random() < 0.5) {
                  arc(cover[c].x, cover[c].y, e.pos.x, e.pos.y, "#bff4ff", 1.8, 0.1);
                }
              }
            }
          }
        } else {
          e.fieldT = 0;
          e.n = 0;
        }

        // 脉冲灼烧
        if (e.burnT > 0) {
          e.burnT -= sdt;
          e.hp -= 14 * sdt;
          e.burnTick -= sdt;
          if (e.burnTick <= 0) {
            e.burnTick = 0.25;
            burst(e.pos.x, e.pos.y, "#ffb347", 2, 0.4);
          }
        }

        if (e.hp <= 0) killEnemy(e);
      }
    }

    // 同步覆盖层数
    for (i = 0; i < G.enemies.length; i++) {
      e = G.enemies[i];
      if (e.dead) continue;
      e.n = e.fieldT || 0;
    }

    // 清理
    if (G.enemies.length) {
      G.enemies = G.enemies.filter(function (o) { return !o.dead; });
    }

    // 粒子
    for (var p = G.parts.length - 1; p >= 0; p--) {
      var pt = G.parts[p];
      pt.life -= dt;
      if (pt.life <= 0) { G.parts.splice(p, 1); continue; }
      if (!pt.ring) {
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vx *= (1 - 2.2 * dt);
        pt.vy *= (1 - 2.2 * dt);
      }
    }
    for (var f = G.floats.length - 1; f >= 0; f--) {
      var ft = G.floats[f];
      ft.life -= dt;
      ft.y -= dt * 34;
      if (ft.life <= 0) G.floats.splice(f, 1);
    }
    for (var a2 = G.arcs.length - 1; a2 >= 0; a2--) {
      G.arcs[a2].life -= dt;
      if (G.arcs[a2].life <= 0) G.arcs.splice(a2, 1);
    }

    // 波次结算
    if (G.state === "wave" && G.spawnQ.length === 0 && alive === 0) {
      waveClear();
    }
  }

  // ============================================================
  // 11. 渲染
  // ============================================================
  function strokePath(width, color) {
    ctx.beginPath();
    ctx.moveTo(PATH[0][0], PATH[0][1]);
    for (var i = 1; i < PATH.length; i++) ctx.lineTo(PATH[i][0], PATH[i][1]);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function drawBg() {
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#060a14");
    g.addColorStop(0.55, "#080e1c");
    g.addColorStop(1, "#04070e");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    var rg = ctx.createRadialGradient(CORE.x, CORE.y, 10, CORE.x, CORE.y, 440);
    rg.addColorStop(0, "rgba(60,120,255,0.10)");
    rg.addColorStop(1, "rgba(60,120,255,0)");
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);

    for (var i = 0; i < dust.length; i++) {
      var d = dust[i];
      var a = d.a * (0.55 + 0.45 * Math.sin(G.time * 0.9 + d.ph));
      ctx.fillStyle = "rgba(150,190,255," + a + ")";
      ctx.beginPath();
      ctx.arc(d.x, d.y - (G.time * d.sp % 40), d.r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = "rgba(90,130,200,0.04)";
    ctx.lineWidth = 1;
    for (var x = 0; x <= W; x += 48) {
      ctx.beginPath(); ctx.moveTo(x + 0.5, 48); ctx.lineTo(x + 0.5, 578); ctx.stroke();
    }
    for (var y = 48; y <= 578; y += 48) {
      ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); ctx.stroke();
    }
  }

  function drawPath() {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    strokePath(64, "rgba(70,110,220,0.05)");
    strokePath(54, "#0b1224");
    strokePath(44, "#141d38");
    strokePath(42, "rgba(120,170,255,0.05)");
    ctx.setLineDash([3, 26]);
    ctx.lineDashOffset = -G.flow;
    strokePath(3, "rgba(90,200,255,0.28)");
    ctx.setLineDash([]);
    ctx.restore();

    ctx.save();
    for (var d = 0; d < TOTAL; d += 90) {
      var dd = (d + G.flow) % TOTAL;
      var p = posAt(dd);
      var fade = 0.16 + 0.22 * Math.sin((dd / TOTAL) * Math.PI);
      ctx.fillStyle = "rgba(90,200,255," + fade + ")";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPortal() {
    var t = G.time;
    ctx.save();
    ctx.translate(6, 150);
    var g = ctx.createRadialGradient(0, 0, 2, 0, 0, 46);
    g.addColorStop(0, "rgba(120,220,255,0.5)");
    g.addColorStop(1, "rgba(120,220,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 46, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(120,220,255,0.32)";
    ctx.lineWidth = 2;
    for (var i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, 16 + i * 9 + Math.sin(t * 2 + i) * 2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawCore() {
    var t = G.time;
    var pulse = 1 + Math.sin(t * 3) * 0.06;
    ctx.save();
    ctx.translate(CORE.x, CORE.y);

    var g = ctx.createRadialGradient(0, 0, 4, 0, 0, 74);
    g.addColorStop(0, "rgba(90,255,200,0.26)");
    g.addColorStop(1, "rgba(90,255,200,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 74, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(110,255,210,0.22)";
    ctx.lineWidth = 2;
    for (var i = 0; i < 2; i++) {
      var rr2 = (30 + i * 16 + (t * 14) % 16);
      ctx.globalAlpha = 1 - i * 0.4;
      ctx.beginPath();
      ctx.arc(0, 0, rr2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    ctx.rotate(t * 0.5);
    ctx.shadowColor = "#6dffd0";
    ctx.shadowBlur = 22;
    poly(0, 0, 20 * pulse, 6, 0);
    var cg = ctx.createLinearGradient(0, -20, 0, 20);
    cg.addColorStop(0, "#c9fff0");
    cg.addColorStop(0.5, "#4ff0c0");
    cg.addColorStop(1, "#0d7f68");
    ctx.fillStyle = cg;
    ctx.fill();
    ctx.shadowBlur = 0;
    poly(0, 0, 9 * pulse, 6, Math.PI / 6);
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.fill();
    ctx.restore();
  }

  // 光域之间的连接网格：让"连锁网络"可见
  function drawLattice() {
    if (G.towers.length < 2) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (var i = 0; i < G.towers.length; i++) {
      for (var j = i + 1; j < G.towers.length; j++) {
        var a = G.towers[i], b = G.towers[j];
        if (!fieldsOverlap(a, b)) continue;
        var al = 0.055 + 0.03 * Math.sin(G.time * 1.6 + i * 1.3 + j);
        ctx.strokeStyle = "rgba(120,220,255," + al + ")";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.fillStyle = "rgba(160,240,255," + (al * 1.5) + ")";
        ctx.beginPath();
        ctx.arc((a.x + b.x) / 2, (a.y + b.y) / 2, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // 光域：加色发光圆，重叠自然变亮
  function drawFields() {
    var t = G.time;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (var i = 0; i < G.towers.length; i++) {
      var tw = G.towers[i];
      var def = TD[tw.type];
      var R = towerEffRadius(tw);
      var lift = tw.flash > 0 ? clamp(tw.flash / 0.18, 0, 1) : 0;
      var g = ctx.createRadialGradient(tw.x, tw.y, R * 0.12, tw.x, tw.y, R);
      g.addColorStop(0, hexA(def.color, 0.22 + 0.18 * lift));
      g.addColorStop(0.55, hexA(def.color, 0.105 + 0.08 * lift));
      g.addColorStop(1, hexA(def.color, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(tw.x, tw.y, R, 0, Math.PI * 2);
      ctx.fill();

      // 内层光晕，暗示场域层级
      ctx.strokeStyle = hexA(def.color, 0.13 + 0.2 * lift);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(tw.x, tw.y, R * 0.62, 0, Math.PI * 2);
      ctx.stroke();

      // 场边缘环
      ctx.strokeStyle = hexA(def.color, 0.24 + 0.35 * lift);
      ctx.lineWidth = 1.1 + 0.8 * lift;
      ctx.beginPath();
      ctx.arc(tw.x, tw.y, R, 0, Math.PI * 2);
      ctx.stroke();

      // 旋转刻度
      ctx.save();
      ctx.translate(tw.x, tw.y);
      ctx.rotate(t * 0.18 + tw.spin);
      ctx.strokeStyle = hexA(def.color, 0.2 + 0.4 * lift);
      ctx.lineWidth = 1.4;
      var ticks = 12;
      for (var k = 0; k < ticks; k++) {
        var a = k * Math.PI * 2 / ticks;
        var r1 = R - 6;
        var r2 = R - 1;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function drawPads() {
    for (var i = 0; i < PADS.length; i++) {
      if (!padFree(i)) continue;
      var p = PADS[i];
      var hover = (G.hoverPad === i);
      var canBuild = G.selBuild && G.gold >= TD[G.selBuild].cost;
      ctx.save();
      ctx.translate(p[0], p[1]);

      if (hover && G.selBuild) {
        var def = TD[G.selBuild];
        var R = def.r;
        ctx.fillStyle = canBuild ? hexA(def.color, 0.06) : "rgba(255,90,110,0.05)";
        ctx.beginPath();
        ctx.arc(0, 0, R, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = canBuild ? hexA(def.color, 0.33) : "rgba(255,90,110,0.28)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.fillStyle = hover ? "rgba(60,110,190,0.28)" : "rgba(26,40,70,0.5)";
      ctx.fill();
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = hover ? "rgba(120,210,255,0.62)" : "rgba(100,150,220,0.26)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.setLineDash([]);
      if (hover) {
        ctx.fillStyle = "rgba(150,220,255,0.8)";
        ctx.font = "600 15px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("+", 0, 1);
      }
      ctx.restore();
    }
  }

  // 六边形棱镜塔
  function drawTower(t, def) {
    var lvl = t.level;
    var active = t.flash > 0;
    var lift = active ? clamp(t.flash / 0.18, 0, 1) : 0;
    ctx.save();
    ctx.translate(t.x, t.y);

    // 影子
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.beginPath();
    ctx.ellipse(0, 13, 20, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    // 底座六边形
    poly(0, 0, 19, 6, Math.PI / 6);
    var bg = ctx.createLinearGradient(0, -19, 0, 19);
    bg.addColorStop(0, "#1b2742");
    bg.addColorStop(1, "#0b1220");
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = hexA(def.color, 0.55);
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 等级环
    ctx.strokeStyle = hexA(def.color, 0.95);
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, 19, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (lvl / 3));
    ctx.stroke();

    // 内芯
    var pulse = 1 + Math.sin(G.time * 3 + t.spin) * 0.08;
    ctx.save();
    ctx.rotate(t.spin);
    ctx.shadowColor = def.color;
    ctx.shadowBlur = 12 + 16 * lift;
    poly(0, 0, (lvl >= 3 ? 12 : 10) * pulse, 6, 0);
    var ig = ctx.createLinearGradient(0, -12, 0, 12);
    ig.addColorStop(0, "#ffffff");
    ig.addColorStop(0.35, def.color);
    ig.addColorStop(1, hexA(def.color, 0.35));
    ctx.fillStyle = ig;
    ctx.fill();
    ctx.shadowBlur = 0;
    poly(0, 0, 5.4, 6, Math.PI / 6);
    ctx.fillStyle = "rgba(6,10,20,0.7)";
    ctx.fill();
    ctx.restore();

    // 发射闪光
    if (active) {
      ctx.strokeStyle = "rgba(255,255,255," + (0.85 * lift) + ")";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 24 + (1 - lift) * 12, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 脉冲冷却环（剩余冷却）
    if (t.cd > 0) {
      var pct = clamp(t.cd / (t.cdMax || 0.85), 0, 1);
      ctx.strokeStyle = hexA(def.color, 0.55);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
      ctx.stroke();
    }

    ctx.restore();

    // 等级点
    for (var k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(t.x - 8 + k * 8, t.y + 24, 2.1, 0, Math.PI * 2);
      ctx.fillStyle = k < t.level ? def.color : "rgba(120,150,200,0.2)";
      ctx.fill();
    }
  }

  function drawTowers() {
    for (var i = 0; i < G.towers.length; i++) {
      var t = G.towers[i];
      var def = TD[t.type];
      // 只在鼠标悬停该塔时显示射程指引圈，避免长期残留
      if (G.hoverTower === i) {
        ctx.save();
        ctx.strokeStyle = hexA(def.color, 0.45);
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 8]);
        ctx.beginPath();
        ctx.arc(t.x, t.y, towerEffRadius(t), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
      drawTower(t, def);
    }
  }

  // 光域正在伤害敌人时，用细光线把塔和敌人连起来，让"攻击"可见
  function drawBeams() {
    if (G.state !== "wave") return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (var i = 0; i < G.enemies.length; i++) {
      var e = G.enemies[i];
      if (e.dead || !e.cover || !e.cover.length) continue;
      for (var k = 0; k < e.cover.length; k++) {
        var tw = e.cover[k];
        var def = TD[tw.type];
        var a = 0.12 + 0.06 * Math.sin(G.time * 16 + i * 1.7 + k * 2.1);
        ctx.strokeStyle = hexA(def.color, a);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(tw.x, tw.y);
        ctx.lineTo(e.pos.x, e.pos.y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawLightning(x1, y1, x2, y2, color, width, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    var segs = 6;
    for (var i = 1; i < segs; i++) {
      var u = i / segs;
      var mx = lerp(x1, x2, u) + (Math.random() - 0.5) * 18;
      var my = lerp(y1, y2, u) + (Math.random() - 0.5) * 18;
      ctx.lineTo(mx, my);
    }
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  function drawArcs() {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (var i = 0; i < G.arcs.length; i++) {
      var s = G.arcs[i];
      var a = clamp(s.life / s.max, 0, 1);
      drawLightning(s.x1, s.y1, s.x2, s.y2, s.color, s.w, a);
    }
    ctx.restore();
  }

  function drawEnemies() {
    for (var i = 0; i < G.enemies.length; i++) {
      var e = G.enemies[i];
      if (e.dead) continue;
      var p = e.pos;
      var r = e.r;
      ctx.save();
      ctx.translate(p.x, p.y);

      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.beginPath();
      ctx.ellipse(0, r * 0.7, r * 0.9, r * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();

      var flash = e.hitFlash > 0;

      // 被 3 层以上覆盖：白热核心 + 外环
      if (e.n >= 3) {
        ctx.strokeStyle = "rgba(190,244,255,0.55)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, r + 5, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (e.type === "boss") {
        ctx.strokeStyle = "rgba(255,45,85,0.35)";
        ctx.lineWidth = 2;
        for (var b = 0; b < 2; b++) {
          ctx.beginPath();
          ctx.arc(0, 0, r + 10 + b * 9 + Math.sin(G.time * 3 + b) * 3, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      ctx.shadowColor = e.color;
      ctx.shadowBlur = flash ? 26 : 12;
      poly(0, 0, r, e.sides, e.spin);
      var g = ctx.createLinearGradient(0, -r, 0, r);
      g.addColorStop(0, flash ? "#ffffff" : hexA(e.color, 1));
      g.addColorStop(1, hexA(e.color, 0.45));
      ctx.fillStyle = g;
      ctx.fill();
      ctx.shadowBlur = 0;

      poly(0, 0, r * 0.46, e.sides, -e.spin);
      ctx.fillStyle = "rgba(12,16,30,0.55)";
      ctx.fill();

      if (e.armor) {
        ctx.strokeStyle = "rgba(225,238,255,0.72)";
        ctx.lineWidth = 2;
        poly(0, 0, r + 3, e.sides, e.spin);
        ctx.stroke();
      }

      // 棱盾：外圈旋转护盾
      if (e.fieldResist > 0) {
        ctx.strokeStyle = "rgba(217,230,255,0.9)";
        ctx.lineWidth = 2.2;
        poly(0, 0, r + 6, 6, -e.spin * 1.4);
        ctx.stroke();
        ctx.strokeStyle = "rgba(160,200,255,0.35)";
        ctx.lineWidth = 1;
        poly(0, 0, r + 10, 6, -e.spin * 1.4 + Math.PI / 6);
        ctx.stroke();
      }

      if (e.slowMul > 0 || e.pulseSlowT > 0) {
        ctx.strokeStyle = "rgba(150,225,255,0.8)";
        ctx.lineWidth = 2;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, r + 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (e.burnT > 0) {
        ctx.shadowColor = "#ffb347";
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(0, 0, r + 2, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255,179,71,0.75)";
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      ctx.restore();

      if (e.hp < e.maxHp) {
        var w = Math.max(20, r * 2.1);
        var hx = p.x - w / 2, hy = p.y - r - 10;
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        rr(hx - 1, hy - 1, w + 2, 5, 2.5);
        ctx.fill();
        var ratio = clamp(e.hp / e.maxHp, 0, 1);
        var col = ratio > 0.55 ? "#5be7a9" : (ratio > 0.25 ? "#ffc94a" : "#ff5c7a");
        ctx.fillStyle = col;
        rr(hx, hy, w * ratio, 3, 1.5);
        ctx.fill();
      }

      if (e.type === "boss") {
        ctx.fillStyle = "rgba(255,90,120,0.9)";
        ctx.font = "700 10px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("BOSS", p.x, p.y - r - 18);
      }
    }
  }

  function drawParticles() {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (var i = 0; i < G.parts.length; i++) {
      var p = G.parts[i];
      var a = clamp(p.life / p.max, 0, 1);
      if (p.ring) {
        var rr3 = lerp(p.r0, p.r1, 1 - a);
        ctx.globalAlpha = a * 0.7;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.5 * a + 0.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, rr3, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (0.4 + a * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawFloats() {
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (var i = 0; i < G.floats.length; i++) {
      var f = G.floats[i];
      var a = clamp(f.life / f.max, 0, 1);
      ctx.globalAlpha = a;
      ctx.font = "700 15px system-ui, sans-serif";
      ctx.fillStyle = f.color;
      ctx.shadowColor = "rgba(0,0,0,0.8)";
      ctx.shadowBlur = 6;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
  }

  // ---------- HUD ----------
  var UIBTN = {};

  function drawIconHeart(x, y, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(0, s * 0.35);
    ctx.bezierCurveTo(-s, -s * 0.45, -s * 0.42, -s, 0, -s * 0.42);
    ctx.bezierCurveTo(s * 0.42, -s, s, -s * 0.45, 0, s * 0.35);
    ctx.closePath();
    ctx.fillStyle = "#ff5c7a";
    ctx.fill();
    ctx.restore();
  }
  function drawIconCoin(x, y, s) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, s, 0, Math.PI * 2);
    var g = ctx.createLinearGradient(x, y - s, x, y + s);
    g.addColorStop(0, "#ffe9a3");
    g.addColorStop(1, "#e0a022");
    ctx.fillStyle = g;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, s * 0.55, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(120,70,0,0.35)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  function drawTopBar() {
    ctx.fillStyle = "rgba(6,10,20,0.86)";
    ctx.fillRect(0, 0, W, 48);
    var g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, "rgba(70,200,255,0)");
    g.addColorStop(0.5, "rgba(90,180,255,0.28)");
    g.addColorStop(1, "rgba(70,200,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 47, W, 1);

    ctx.textBaseline = "middle";
    ctx.textAlign = "left";

    drawIconHeart(28, 25, 9);
    ctx.font = "700 19px system-ui, sans-serif";
    ctx.fillStyle = G.lives <= 8 ? "#ff5c7a" : "#e8eeff";
    ctx.fillText(String(G.lives), 46, 26);

    drawIconCoin(104, 24, 8);
    ctx.fillStyle = "#ffcf5c";
    ctx.fillText(String(Math.floor(G.gold)), 120, 26);

    ctx.textAlign = "center";
    var shown = G.endless ? (G.waveIndex + 1) : Math.min(G.waveIndex + 1, WAVES.length);
    var waveLabel = G.state === "wave" ? ("第 " + shown + " 波") :
                    (G.state === "cards" ? "强化选择" : ("下一波 " + shown));
    ctx.font = "600 13px system-ui, sans-serif";
    ctx.fillStyle = "#7f93b8";
    ctx.fillText(G.endless ? ("WAVE " + shown + " · 无尽") : ("WAVE " + shown + " / " + WAVES.length), W / 2, 17);
    ctx.font = "700 16px system-ui, sans-serif";
    ctx.fillStyle = "#dbe8ff";
    ctx.fillText(waveLabel, W / 2, 34);

    ctx.textAlign = "right";
    ctx.font = "600 12px system-ui, sans-serif";
    ctx.fillStyle = "#6b7f9f";
    ctx.fillText("SCORE", W - 22, 15);
    ctx.font = "700 18px system-ui, sans-serif";
    ctx.fillStyle = "#cfe2ff";
    ctx.fillText(fmt(G.score), W - 22, 33);

    ctx.textAlign = "left";
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.fillStyle = "#4f6584";
    ctx.fillText("BEST " + fmt(BEST), 104, 44);
  }

  // 连击反馈：显示在顶部下方
  function drawCombo() {
    if (G.combo < 1) return;
    var cm = comboMult();
    var cx = W / 2, cy = 66;
    var hot = clamp(G.combo / 30, 0, 1);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "800 18px system-ui, sans-serif";
    ctx.fillStyle = hot > 0.66 ? "#ffe9a3" : "#bff4ff";
    ctx.shadowColor = hot > 0.66 ? "#ffcf5c" : "#3fe4ff";
    ctx.shadowBlur = 14;
    ctx.fillText("COMBO ×" + Math.round(G.combo), cx, cy);
    ctx.shadowBlur = 0;
    ctx.font = "600 10px system-ui, sans-serif";
    ctx.fillStyle = "rgba(150,200,240,0.85)";
    ctx.fillText("脉冲伤害 ×" + cm.toFixed(2), cx, cy + 16);
    // 连击计时条
    var bw = 110;
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    rr(cx - bw / 2, cy + 25, bw, 3, 1.5);
    ctx.fill();
    ctx.fillStyle = hot > 0.66 ? "rgba(255,207,92,0.9)" : "rgba(120,230,255,0.9)";
    rr(cx - bw / 2, cy + 25, bw * clamp(G.comboT / 2.6, 0, 1), 3, 1.5);
    ctx.fill();
    ctx.restore();
  }

  function drawBuildCards() {
    for (var i = 0; i < TKEYS.length; i++) {
      var key = TKEYS[i];
      var def = TD[key];
      var x = 12 + i * 116, y = 588, w = 110, h = 44;
      var sel = G.selBuild === key;
      var afford = G.gold >= def.cost;

      ctx.save();
      rr(x, y, w, h, 10);
      var bg2 = ctx.createLinearGradient(x, y, x, y + h);
      bg2.addColorStop(0, sel ? hexA(def.color, 0.26) : "rgba(22,32,55,0.9)");
      bg2.addColorStop(1, sel ? hexA(def.color, 0.12) : "rgba(13,20,36,0.9)");
      ctx.fillStyle = bg2;
      ctx.fill();
      ctx.strokeStyle = sel ? hexA(def.color, 0.95) : "rgba(90,130,200,0.22)";
      ctx.lineWidth = sel ? 2 : 1;
      ctx.stroke();
      if (!afford) {
        ctx.fillStyle = "rgba(4,7,14,0.42)";
        rr(x, y, w, h, 10);
        ctx.fill();
      }

      var ix = x + 21, iy = y + h / 2;
      ctx.fillStyle = hexA(def.color, afford ? 0.95 : 0.4);
      ctx.shadowColor = def.color;
      ctx.shadowBlur = sel ? 16 : 8;
      ctx.beginPath();
      ctx.arc(ix, iy, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(8,14,26,0.85)";
      ctx.beginPath();
      ctx.arc(ix, iy, 4.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = "700 14px system-ui, sans-serif";
      ctx.fillStyle = afford ? "#e6eeff" : "#6a7a96";
      ctx.fillText(def.name, x + 38, y + 16);

      ctx.font = "600 12px system-ui, sans-serif";
      ctx.fillStyle = afford ? "#ffcf5c" : "#7c6a44";
      ctx.fillText("◆ " + def.cost, x + 38, y + 32);

      ctx.textAlign = "right";
      ctx.font = "700 10px system-ui, sans-serif";
      ctx.fillStyle = sel ? hexA(def.color, 0.9) : "rgba(110,140,190,0.55)";
      ctx.fillText(def.hot, x + w - 8, y + 11);
      ctx.restore();

      UIBTN["card" + i] = { x: x, y: y, w: w, h: h, key: key };
    }
  }

  function drawActionArea() {
    if (G.state === "build") {
      var wave = getWave(G.waveIndex);
      var uniq = {};
      for (var gi = 0; gi < wave.groups.length; gi++) {
        var gt = wave.groups[gi].t;
        if (!uniq[gt]) uniq[gt] = 0;
        uniq[gt] += wave.groups[gi].n;
      }
      var types = Object.keys(uniq);
      var px = 506;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillStyle = "#6e83a6";
      ctx.fillText("下一波", px, 577);
      var offx = px + 54;
      for (var ti = 0; ti < types.length && ti < 3; ti++) {
        var ed = ED[types[ti]];
        ctx.fillStyle = ed.color;
        ctx.shadowColor = ed.color;
        ctx.shadowBlur = 8;
        poly(offx, 577, 6, ed.sides, 0.3);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = "#93a6c4";
        ctx.font = "600 10px system-ui, sans-serif";
        ctx.fillText("×" + uniq[types[ti]], offx + 9, 578);
        offx += 42;
      }
    }

    var b = { x: 486, y: 588, w: 152, h: 44 };
    UIBTN.start = b;
    var active = G.state === "build";
    ctx.save();
    rr(b.x, b.y, b.w, b.h, 12);
    var bg3 = ctx.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
    if (active) {
      bg3.addColorStop(0, "rgba(64,230,255,0.30)");
      bg3.addColorStop(1, "rgba(20,120,190,0.22)");
    } else {
      bg3.addColorStop(0, "rgba(26,38,62,0.9)");
      bg3.addColorStop(1, "rgba(14,22,38,0.9)");
    }
    ctx.fillStyle = bg3;
    ctx.fill();
    ctx.strokeStyle = active ? "rgba(80,230,255,0.8)" : "rgba(90,130,200,0.2)";
    ctx.lineWidth = active ? 2 : 1;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (active) {
      ctx.font = "700 15px system-ui, sans-serif";
      ctx.fillStyle = "#d6fbff";
      ctx.fillText("开战 ▶", b.x + b.w / 2, b.y + 18);
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillStyle = "rgba(160,220,255,0.75)";
      var bonus = Math.floor(G.countdown * 3);
      ctx.fillText("自动 " + Math.ceil(G.countdown) + "s · 提前 +" + bonus, b.x + b.w / 2, b.y + 34);
    } else {
      ctx.font = "700 15px system-ui, sans-serif";
      ctx.fillStyle = "#9fb4d8";
      ctx.fillText(G.state === "cards" ? "选择强化…" : "战斗中…", b.x + b.w / 2, b.y + 22);
      if (G.state === "wave") {
        var remain = G.enemies.length + G.spawnQ.length;
        var pr = 1 - clamp(remain / Math.max(1, waveTotal()), 0, 1);
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        rr(b.x + 14, b.y + b.h - 9, b.w - 28, 4, 2);
        ctx.fill();
        ctx.fillStyle = "rgba(80,230,255,0.85)";
        rr(b.x + 14, b.y + b.h - 9, (b.w - 28) * pr, 4, 2);
        ctx.fill();
      }
    }
    ctx.restore();

    var sp = { x: 646, y: 588, w: 42, h: 44 };
    UIBTN.speed = sp;
    ctx.save();
    rr(sp.x, sp.y, sp.w, sp.h, 12);
    ctx.fillStyle = "rgba(22,32,55,0.9)";
    ctx.fill();
    ctx.strokeStyle = "rgba(90,130,200,0.22)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 16px system-ui, sans-serif";
    ctx.fillStyle = G.speed > 1 ? "#7dffc4" : "#93a6c4";
    ctx.fillText(G.speed + "×", sp.x + sp.w / 2, sp.y + sp.h / 2);
    ctx.restore();

    // 超新星按钮
    var cx = 730, cy = 610, cr = 27;
    UIBTN.super = { x: cx - cr, y: cy - cr, w: cr * 2, h: cr * 2, cx: cx, cy: cy, r: cr };
    var ready = G.charge >= 100;
    var halo = 12 + (ready ? Math.sin(G.time * 6) * 6 : 0);
    ctx.save();
    var sg = ctx.createRadialGradient(cx, cy, 2, cx, cy, cr + halo);
    sg.addColorStop(0, ready ? "rgba(120,255,220,0.35)" : "rgba(90,140,255,0.10)");
    sg.addColorStop(1, "rgba(120,255,220,0)");
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(cx, cy, cr + halo, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, cr, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(12,22,38,0.95)";
    ctx.fill();
    ctx.strokeStyle = ready ? "rgba(120,255,220,0.95)" : "rgba(90,130,200,0.3)";
    ctx.lineWidth = ready ? 2.5 : 1.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, cr - 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(G.charge / 100, 0, 1));
    ctx.strokeStyle = ready ? "#7dffc4" : "rgba(120,210,255,0.7)";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.stroke();

    // 星形图标
    ctx.translate(cx, cy);
    ctx.rotate(G.time * 0.6);
    ctx.beginPath();
    for (var sk = 0; sk < 8; sk++) {
      var ang = sk * Math.PI / 4;
      var rad = sk % 2 === 0 ? 9 : 4;
      var px = Math.cos(ang) * rad, py = Math.sin(ang) * rad;
      if (sk) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = ready ? "#c8fff2" : "rgba(120,170,220,0.45)";
    ctx.fill();
    ctx.restore();

    // 底部提示
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "600 10px system-ui, sans-serif";
    ctx.fillStyle = "rgba(120,150,190,0.78)";
    ctx.fillText("点击塔发脉冲 · 光域重叠会连锁", 770, 599);
    ctx.fillStyle = "rgba(90,115,150,0.65)";
    ctx.fillText("连击越高伤害越高 · 超新星清场", 770, 617);
  }

  function drawTowerPanel() {
    G.panel = null;
    var t = G.selTower;
    if (!t || G.state === "over" || G.state === "cleared") return;
    var def = TD[t.type];
    var w = 220, h = 104;
    var x = clamp(t.x + 26, 8, W - w - 8);
    var y = clamp(t.y - h - 24, 56, 566 - h);
    ctx.save();
    rr(x, y, w, h, 12);
    ctx.fillStyle = "rgba(9,15,28,0.96)";
    ctx.fill();
    ctx.strokeStyle = hexA(def.color, 0.6);
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "700 15px system-ui, sans-serif";
    ctx.fillStyle = def.color;
    ctx.fillText(def.name, x + 14, y + 18);
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.fillStyle = "#7f93b8";
    ctx.fillText("Lv." + t.level + " · " + def.desc, x + 14 + ctx.measureText(def.name).width + 18, y + 18);

    var L = towerDpsBase(t);
    var R = towerRadius(t);
    var P = pulseDamage(t);
    var cdTxt = t.cd > 0 ? ("脉冲冷却 " + t.cd.toFixed(1) + "s") : "脉冲就绪";
    var stat = "光域 " + L.toFixed(1) + "/s · 脉冲 " + P.toFixed(0) + " · 半径 " + Math.round(R);
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.fillStyle = "#5f7597";
    ctx.fillText(stat, x + 14, y + 38);
    ctx.fillStyle = t.cd > 0 ? "#6d7f9f" : def.color;
    ctx.fillText(cdTxt, x + 14, y + 54);

    var upBtn = { x: x + 12, y: y + 64, w: 124, h: 30 };
    var sellBtn = { x: x + 144, y: y + 64, w: 64, h: 30 };
    var maxed = t.level >= 3;
    var cost = maxed ? 0 : def.up[t.level - 1];
    var canUp = !maxed && G.gold >= cost;

    rr(upBtn.x, upBtn.y, upBtn.w, upBtn.h, 8);
    ctx.fillStyle = maxed ? "rgba(40,54,80,0.6)" : (canUp ? hexA(def.color, 0.22) : "rgba(50,30,40,0.5)");
    ctx.fill();
    ctx.strokeStyle = maxed ? "rgba(90,130,200,0.2)" : (canUp ? hexA(def.color, 0.8) : "rgba(255,90,110,0.3)");
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.font = "700 12px system-ui, sans-serif";
    ctx.fillStyle = maxed ? "#5f7597" : (canUp ? "#e6f6ff" : "#a4747e");
    ctx.fillText(maxed ? "已满级" : ("升级 ◆" + cost), upBtn.x + upBtn.w / 2, upBtn.y + upBtn.h / 2);

    rr(sellBtn.x, sellBtn.y, sellBtn.w, sellBtn.h, 8);
    ctx.fillStyle = "rgba(40,54,80,0.55)";
    ctx.fill();
    ctx.strokeStyle = "rgba(90,130,200,0.22)";
    ctx.stroke();
    ctx.fillStyle = "#8fa6cc";
    ctx.fillText("出售 " + Math.floor(t.spent * 0.7), sellBtn.x + sellBtn.w / 2, sellBtn.y + sellBtn.h / 2);
    ctx.restore();

    G.panel = { up: upBtn, sell: sellBtn, tower: t, maxed: maxed };
  }

  var wrapCache = {};
  function wrapText(text, maxWidth, font) {
    var key = font + "|" + maxWidth + "|" + text;
    if (wrapCache[key]) return wrapCache[key];
    ctx.save();
    ctx.font = font;
    var lines = [];
    var line = "";
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      var test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    ctx.restore();
    wrapCache[key] = lines;
    return lines;
  }

  function drawCardOverlay() {
    if (G.state !== "cards") return;
    ctx.save();
    ctx.fillStyle = "rgba(3,7,14,0.82)";
    ctx.fillRect(0, 0, W, H);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 30px system-ui, sans-serif";
    ctx.fillStyle = "#e8f4ff";
    ctx.shadowColor = "rgba(80,200,255,0.8)";
    ctx.shadowBlur = 22;
    ctx.fillText("共鸣强化", W / 2, 130);
    ctx.shadowBlur = 0;
    ctx.font = "600 13px system-ui, sans-serif";
    ctx.fillStyle = "rgba(150,190,230,0.85)";
    ctx.fillText("三选一 · 规则型强化会改变整局思路", W / 2, 162);

    var CW = 240, CH = 196, gap = 28;
    var totalW = CW * 3 + gap * 2;
    var x0 = (W - totalW) / 2;
    var y0 = 196;
    UIBTN.cards = [];

    for (var i = 0; i < G.cardOffer.length; i++) {
      var c = G.cardOffer[i];
      var x = x0 + i * (CW + gap);
      var hover = G.hoverCard === i;
      var yy = y0 - (hover ? 5 : 0);

      ctx.save();
      ctx.shadowColor = hexA(c.color, hover ? 0.7 : 0.25);
      ctx.shadowBlur = hover ? 28 : 14;
      rr(x, yy, CW, CH, 14);
      var cg = ctx.createLinearGradient(x, yy, x, yy + CH);
      cg.addColorStop(0, hover ? "rgba(26,40,68,0.98)" : "rgba(18,28,48,0.98)");
      cg.addColorStop(1, "rgba(10,16,30,0.98)");
      ctx.fillStyle = cg;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = hexA(c.color, hover ? 0.95 : 0.45);
      ctx.lineWidth = hover ? 2 : 1.3;
      ctx.stroke();

      // 顶部色条
      ctx.fillStyle = hexA(c.color, hover ? 0.9 : 0.55);
      rr(x + 14, yy + 12, CW - 28, 3, 1.5);
      ctx.fill();

      // 标签
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.font = "600 10px system-ui, sans-serif";
      ctx.fillStyle = hexA(c.color, 0.95);
      ctx.fillText(c.tag, x + CW - 14, yy + 28);

      // 名称
      ctx.textAlign = "left";
      ctx.font = "700 19px system-ui, sans-serif";
      ctx.fillStyle = "#eef6ff";
      ctx.fillText(c.name, x + 16, yy + 50);

      // 描述
      var lines = wrapText(c.desc, CW - 32, "600 12.5px system-ui, sans-serif");
      ctx.font = "600 12.5px system-ui, sans-serif";
      ctx.fillStyle = "rgba(170,195,225,0.92)";
      for (var l = 0; l < lines.length; l++) {
        ctx.fillText(lines[l], x + 16, yy + 78 + l * 20);
      }

      // 图标（光域圆）
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      var ig = ctx.createRadialGradient(x + CW - 34, yy + CH - 34, 2, x + CW - 34, yy + CH - 34, 26);
      ig.addColorStop(0, hexA(c.color, 0.35));
      ig.addColorStop(1, hexA(c.color, 0));
      ctx.fillStyle = ig;
      ctx.beginPath();
      ctx.arc(x + CW - 34, yy + CH - 34, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = hexA(c.color, 0.75);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x + CW - 34, yy + CH - 34, 15, 0, Math.PI * 2);
      ctx.stroke();

      // 底部键位
      ctx.textAlign = "left";
      ctx.font = "700 11px system-ui, sans-serif";
      ctx.fillStyle = "rgba(140,170,205,0.8)";
      ctx.fillText("按 " + (i + 1) + " 选择", x + 16, yy + CH - 22);

      ctx.restore();
      UIBTN.cards.push({ x: x, y: yy, w: CW, h: CH, idx: i });
    }
    ctx.restore();
  }

  function drawBanner() {
    if (G.bannerT <= 0 || !G.banner) return;
    var a = Math.min(1, G.bannerT / 0.5);
    var slide = (1 - Math.min(1, (2.4 - G.bannerT) / 0.35)) * -20;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 38px system-ui, sans-serif";
    ctx.fillStyle = "#e8f4ff";
    ctx.shadowColor = "rgba(80,200,255,0.8)";
    ctx.shadowBlur = 22;
    ctx.fillText(G.banner.title, W / 2 + slide, 240);
    ctx.shadowBlur = 0;
    if (G.banner.sub) {
      ctx.font = "600 14px system-ui, sans-serif";
      ctx.fillStyle = "rgba(150,200,240,0.9)";
      ctx.fillText(G.banner.sub, W / 2 + slide, 276);
    }
    ctx.restore();
  }

  function overlayBtn(b, label, accent) {
    rr(b.x, b.y, b.w, b.h, 12);
    var g = ctx.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
    if (accent) {
      g.addColorStop(0, "rgba(80,230,255,0.30)");
      g.addColorStop(1, "rgba(20,120,190,0.25)");
    } else {
      g.addColorStop(0, "rgba(40,54,84,0.9)");
      g.addColorStop(1, "rgba(22,32,54,0.9)");
    }
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = accent ? "rgba(80,230,255,0.8)" : "rgba(120,160,220,0.4)";
    ctx.lineWidth = accent ? 2 : 1.4;
    ctx.stroke();
    ctx.font = "700 16px system-ui, sans-serif";
    ctx.fillStyle = accent ? "#d6fbff" : "#a9bcd8";
    ctx.fillText(label, b.x + b.w / 2, b.y + b.h / 2 + 1);
  }

  function drawOverlay() {
    if (G.state !== "over" && G.state !== "cleared") return;
    ctx.save();
    ctx.fillStyle = "rgba(3,7,14,0.82)";
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    var isClear = G.state === "cleared";
    ctx.font = "700 46px system-ui, sans-serif";
    ctx.fillStyle = isClear ? "#7dffc4" : "#ff5c7a";
    ctx.shadowColor = isClear ? "#7dffc4" : "#ff5c7a";
    ctx.shadowBlur = 28;
    ctx.fillText(isClear ? "光域守住" : "光域失守", W / 2, 196);
    ctx.shadowBlur = 0;

    ctx.font = "600 16px system-ui, sans-serif";
    ctx.fillStyle = "#93a6c4";
    var sub = isClear
      ? "10 波全部清除 · 可以继续挑战无尽"
      : (G.endless ? ("无尽模式 · 止步第 " + (G.waveIndex + 1) + " 波") : ("核心被攻破 · 第 " + (G.waveIndex + 1) + " 波"));
    ctx.fillText(sub, W / 2, 240);

    var stats = [
      ["得分", fmt(G.score), "#ffcf5c"],
      ["剩余生命", String(G.lives), "#ff8fa3"],
      ["清除波次", String(G.waveIndex), "#8fd3ff"]
    ];
    for (var i = 0; i < stats.length; i++) {
      var sx = W / 2 - 190 + i * 190;
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillStyle = "#6b7f9f";
      ctx.fillText(stats[i][0], sx, 292);
      ctx.font = "700 24px system-ui, sans-serif";
      ctx.fillStyle = stats[i][2];
      ctx.fillText(stats[i][1], sx, 320);
    }

    ctx.font = "600 12px system-ui, sans-serif";
    ctx.fillStyle = "#5f7597";
    ctx.fillText("最高分 " + fmt(BEST) + (BEST_WAVE > 0 ? " · 最远 " + BEST_WAVE + " 波" : ""), W / 2, 356);

    if (isClear) {
      var bc = { x: W / 2 - 178, y: 386, w: 172, h: 46 };
      var br = { x: W / 2 + 6, y: 386, w: 172, h: 46 };
      UIBTN.cont = bc;
      UIBTN.restart = br;
      overlayBtn(bc, "继续 · 无尽", true);
      overlayBtn(br, "再来一局", false);
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillStyle = "#5f7597";
      ctx.fillText("无尽波次不会结束，直到光域被攻破", W / 2, 452);
    } else {
      var b = { x: W / 2 - 84, y: 392, w: 168, h: 46 };
      UIBTN.restart = b;
      overlayBtn(b, "再来一局", true);
    }
    ctx.restore();
  }

  function drawOverlayFlash() {
    if (G.hurt > 0) {
      var g = ctx.createRadialGradient(W / 2, H / 2, 160, W / 2, H / 2, 560);
      g.addColorStop(0, "rgba(255,40,80,0)");
      g.addColorStop(1, "rgba(255,40,80," + (G.hurt * 0.42) + ")");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    if (G.superFlash > 0) {
      ctx.fillStyle = "rgba(180,255,235," + (G.superFlash * 0.18) + ")";
      ctx.fillRect(0, 0, W, H);
    }
    if (G.pulseFlash > 0) {
      ctx.fillStyle = "rgba(120,220,255," + (G.pulseFlash * 0.025) + ")";
      ctx.fillRect(0, 0, W, H);
    }
    if (G.flash > 0) {
      ctx.fillStyle = "rgba(160,255,235," + (G.flash * 0.28) + ")";
      ctx.fillRect(0, 0, W, H);
    }
  }

  function render() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var sh = G.shake;
    ctx.save();
    if (sh > 0.4) {
      ctx.translate((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh);
    }
    drawBg();
    drawPath();
    drawPortal();
    drawLattice();
    drawFields();
    drawBeams();
    drawPads();
    drawCore();
    drawTowers();
    drawEnemies();
    drawArcs();
    drawParticles();
    drawFloats();
    ctx.restore();

    drawTopBar();
    drawCombo();
    drawBuildCards();
    drawActionArea();
    drawTowerPanel();
    drawBanner();
    drawOverlayFlash();
    drawCardOverlay();
    drawOverlay();
  }

  // ============================================================
  // 12. 输入
  // ============================================================
  function toGame(ev) {
    var r = canvas.getBoundingClientRect();
    return {
      x: (ev.clientX - r.left) * (W / r.width),
      y: (ev.clientY - r.top) * (H / r.height)
    };
  }
  function inRect(p, b) { return p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h; }

  canvas.addEventListener("pointermove", function (ev) {
    var p = toGame(ev);
    G.hoverPad = -1;
    G.hoverCard = -1;
    G.hoverTower = -1;
    if (G.state === "cards" && UIBTN.cards) {
      for (var ci = 0; ci < UIBTN.cards.length; ci++) {
        if (inRect(p, UIBTN.cards[ci])) { G.hoverCard = ci; break; }
      }
    }
    if (p.y > 50 && p.y < 578 && G.state !== "cards") {
      for (var i = 0; i < PADS.length; i++) {
        if (!padFree(i)) continue;
        if (Math.hypot(p.x - PADS[i][0], p.y - PADS[i][1]) < 26) { G.hoverPad = i; break; }
      }
      for (var ti = 0; ti < G.towers.length; ti++) {
        if (Math.hypot(p.x - G.towers[ti].x, p.y - G.towers[ti].y) < 24) { G.hoverTower = ti; break; }
      }
    }
    canvas.style.cursor = (G.hoverPad >= 0 || G.hoverCard >= 0 || G.hoverTower >= 0) ? "pointer" : "default";
  }, { passive: true });

  // 鼠标离开画布时立即清掉悬停预览，避免指引圈残留
  canvas.addEventListener("pointerleave", function () {
    G.hoverPad = -1;
    G.hoverCard = -1;
    G.hoverTower = -1;
    canvas.style.cursor = "default";
  });

  canvas.addEventListener("pointerdown", function (ev) {
    ev.preventDefault();
    audioStart();
    var p = toGame(ev);

    // 结算
    if (G.state === "over" || G.state === "cleared") {
      if (G.state === "cleared" && UIBTN.cont && inRect(p, UIBTN.cont)) { continueEndless(); return; }
      if (UIBTN.restart && inRect(p, UIBTN.restart)) reset();
      return;
    }

    // 卡牌
    if (G.state === "cards") {
      if (UIBTN.cards) {
        for (var ci = 0; ci < UIBTN.cards.length; ci++) {
          if (inRect(p, UIBTN.cards[ci])) { pickCard(UIBTN.cards[ci].idx); return; }
        }
      }
      return;
    }

    // 底部按钮
    if (p.y >= 578) {
      for (var i = 0; i < TKEYS.length; i++) {
        var cb = UIBTN["card" + i];
        if (cb && inRect(p, cb)) {
          G.selBuild = (G.selBuild === cb.key) ? null : cb.key;
          G.selTower = null;
          return;
        }
      }
      if (UIBTN.start && inRect(p, UIBTN.start)) { startWave(true); return; }
      if (UIBTN.speed && inRect(p, UIBTN.speed)) {
        G.speed = G.speed === 1 ? 2 : 1;
        return;
      }
      if (UIBTN.super && Math.hypot(p.x - UIBTN.super.cx, p.y - UIBTN.super.cy) <= UIBTN.super.r + 6) {
        if (G.charge >= 100) fireSuper();
        else floatText(UIBTN.super.cx, UIBTN.super.cy - 34, "充能 " + Math.floor(G.charge) + "%", "#7da9d8");
        return;
      }
      return;
    }

    // 面板按钮
    if (G.panel) {
      if (inRect(p, G.panel.up)) { if (!G.panel.maxed) upgrade(G.panel.tower); return; }
      if (inRect(p, G.panel.sell)) { sell(G.panel.tower); return; }
    }

    // 已建塔：选中，并在战斗中发射脉冲
    for (var t = 0; t < G.towers.length; t++) {
      var tt = G.towers[t];
      if (Math.hypot(p.x - tt.x, p.y - tt.y) < 24) {
        G.selTower = tt;
        G.selBuild = null;
        if (G.state === "wave") {
          if (tt.cd > 0) floatText(tt.x, tt.y - 26, "冷却", "#6d7f9f");
          else towerPulse(tt, comboMult(), 0, {}, true, false);
        }
        return;
      }
    }

    // 建造位
    for (var q = 0; q < PADS.length; q++) {
      if (!padFree(q)) continue;
      if (Math.hypot(p.x - PADS[q][0], p.y - PADS[q][1]) < 27) {
        if (G.selBuild) {
          if (!build(q, G.selBuild)) floatText(p.x, p.y - 20, "金币不足", "#ff5c7a");
        }
        return;
      }
    }

    G.selTower = null;
    G.panel = null;
  }, { passive: false });

  window.addEventListener("keydown", function (ev) {
    audioStart();
    var k = ev.key;
    if (G.state === "cards") {
      if (k === "1" || k === "2" || k === "3") {
        pickCard(parseInt(k, 10) - 1);
      }
      return;
    }
    if (k === "1" || k === "2" || k === "3" || k === "4") {
      var key = TKEYS[parseInt(k, 10) - 1];
      G.selBuild = (G.selBuild === key) ? null : key;
      G.selTower = null;
    } else if (k === "Enter") {
      startWave(true);
    } else if (k === "f" || k === "F") {
      G.speed = G.speed === 1 ? 2 : 1;
    } else if (k === " ") {
      ev.preventDefault();
      fireSuper();
    } else if (k === "Escape") {
      G.selBuild = null;
      G.selTower = null;
      G.panel = null;
    }
  });

  // ============================================================
  // 13. 主循环
  // ============================================================
  reset();
  var lastT = performance.now();
  function frame(now) {
    var dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    try {
      update(dt);
      render();
    } catch (err) {
      console.error(err);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // 调试钩子（便于自动化验证）
  window.__RS = {
    get: function () {
      return {
        state: G.state, wave: G.waveIndex + 1, lives: G.lives, gold: Math.floor(G.gold),
        score: G.score, towers: G.towers.length, enemies: G.enemies.length,
        mods: JSON.parse(JSON.stringify(G.mods)),
        cards: G.cardOffer.map(function (c) { return c.name; }),
        combo: Math.round(G.combo), charge: Math.round(G.charge), speed: G.speed
      };
    },
    give: function (n) { G.gold += n; },
    build: function (i, type) { return build(i, type); },
    skip: function () { if (G.state === "build") G.countdown = 0; },
    autoCard: function () { if (G.state === "cards") pickCard(0); },
    pulse: function (i) {
      if (G.state === "wave" && G.towers[i]) towerPulse(G.towers[i], comboMult(), 0, {}, true, false);
    },
    supernova: function () { fireSuper(); },
    towers: function () {
      return G.towers.map(function (t) {
        return { type: t.type, lv: t.level, dps: towerDpsBase(t), pulse: pulseDamage(t), r: towerRadius(t) };
      });
    }
  };
})();
