'use strict';
(function () {
/* ============================================================
   SUPER MARIO BROS — HTML5 Canvas, no dependencies
   ============================================================ */

// ---------- core constants ----------
const TILE = 32;
const COLS_VIEW = 25;
const ROWS = 15;
const VIEW_W = COLS_VIEW * TILE;   // 800
const VIEW_H = ROWS * TILE;        // 480
const GROUND_TOP = 13;             // top row of the 2-tile ground floor

// ---------- physics (units: px, px/s, px/s^2) ----------
const GRAVITY     = 2300;
const MAX_FALL    = 820;
const MOVE_ACCEL  = 1500;
const AIR_ACCEL   = 1100;
const FRICTION    = 1700;
const MAX_WALK    = 200;
const MAX_RUN     = 320;
const JUMP_VEL    = -825;
const JUMP_CUT    = 0.45;          // velocity kept when jump released early
const COYOTE      = 0.09;          // grace after leaving ground
const JUMP_BUFFER = 0.12;          // grace before landing
const STOMP_BOUNCE= -380;
const ENEMY_SPEED = 58;
const SHELL_SPEED = 320;

// ---------- tiles ----------
const SOLID = new Set(['#', 'X', 'B', '?', 'M', 'p', 'u', 'D']);
function isSolidChar(c) { return SOLID.has(c); }

// ---------- canvas ----------
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false;

// ============================================================
//  INPUT
// ============================================================
const Input = {
  left: false, right: false, down: false, run: false,
  jumpHeld: false, jumpBuffer: 0, anyPressed: false,
};
const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowDown: 'down', KeyS: 'down',
  ShiftLeft: 'run', ShiftRight: 'run',
};
const JUMP_KEYS = new Set(['Space', 'ArrowUp', 'KeyW', 'KeyZ', 'KeyK']);

window.addEventListener('keydown', (e) => {
  if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Space'].includes(e.code)) e.preventDefault();
  Input.anyPressed = true;
  if (e.code === 'KeyP') { Game.togglePause(); return; }
  if (e.code === 'KeyF') { toggleFullscreen(); return; }
  if (e.code === 'KeyM') { Sound.toggle(); return; }
  if (e.repeat) return;
  if (KEYMAP[e.code]) Input[KEYMAP[e.code]] = true;
  if (JUMP_KEYS.has(e.code)) { Input.jumpHeld = true; Input.jumpBuffer = JUMP_BUFFER; }
  if (e.code === 'Enter') Game.onStart();
});
window.addEventListener('keyup', (e) => {
  if (KEYMAP[e.code]) Input[KEYMAP[e.code]] = false;
  if (JUMP_KEYS.has(e.code)) Input.jumpHeld = false;
});
window.addEventListener('blur', () => {
  Input.left = Input.right = Input.down = Input.run = Input.jumpHeld = false;
});

// ============================================================
//  SOUND — tiny WebAudio synth, no assets
// ============================================================
const Sound = {
  ctx: null, enabled: true,
  init() { if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } },
  toggle() {
    this.enabled = !this.enabled;
    document.getElementById('sound-btn').classList.toggle('off', !this.enabled);
  },
  blip(freq, dur, type = 'square', vol = 0.12) {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.ctx.destination);
    o.start(t); o.stop(t + dur);
  },
  sweep(f0, f1, dur, type = 'square', vol = 0.12) {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.ctx.destination);
    o.start(t); o.stop(t + dur);
  },
  jump()   { this.sweep(360, 720, 0.18, 'square', 0.10); },
  coin()   { this.blip(988, 0.07, 'square', 0.10); setTimeout(() => this.blip(1319, 0.12, 'square', 0.10), 70); },
  stomp()  { this.sweep(420, 120, 0.12, 'square', 0.12); },
  bump()   { this.blip(160, 0.07, 'square', 0.10); },
  brick()  { this.sweep(300, 80, 0.10, 'sawtooth', 0.10); },
  power()  { this.blip(523, 0.08); setTimeout(() => this.blip(784, 0.08), 80); setTimeout(() => this.blip(1047, 0.14), 160); },
  die()    { this.sweep(440, 110, 0.6, 'square', 0.14); },
  oneup()  { [659, 784, 988, 1319].forEach((f, i) => setTimeout(() => this.blip(f, 0.1), i * 90)); },
  win()    { [523, 659, 784, 1047, 1319].forEach((f, i) => setTimeout(() => this.blip(f, 0.16), i * 150)); },
};

// ============================================================
//  LEVEL BUILDER
// ============================================================
function makeLevel(width, opts) {
  const g = [];
  for (let r = 0; r < ROWS; r++) g.push(new Array(width).fill(' '));
  return Object.assign({ w: width, g, flagCol: width - 6, bg: '#5c94fc', name: 'WORLD', time: 300 }, opts || {});
}
const B = {
  set(L, c, r, ch) { if (c >= 0 && c < L.w && r >= 0 && r < ROWS) L.g[r][c] = ch; },
  ground(L, c0 = 0, c1 = L.w - 1) { for (let c = c0; c <= c1; c++) { L.g[13][c] = '#'; L.g[14][c] = '#'; } },
  gap(L, c0, c1) { for (let c = c0; c <= c1; c++) { L.g[13][c] = ' '; L.g[14][c] = ' '; } },
  rect(L, c0, r0, c1, r1, ch) { for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) B.set(L, c, r, ch); },
  row(L, c0, c1, r, ch) { for (let c = c0; c <= c1; c++) B.set(L, c, r, ch); },
  pipe(L, col, h) { for (let r = 12 - (h - 1); r <= 12; r++) { B.set(L, col, r, 'p'); B.set(L, col + 1, r, 'p'); } },
  // staircase of solid blocks; dir +1 ascends right, -1 ascends left
  stairs(L, col, h, dir) {
    for (let i = 0; i < h; i++) {
      const cc = col + i * dir;
      for (let j = 0; j <= i; j++) B.set(L, cc, 12 - j, 'X');
    }
  },
  coins(L, c0, c1, r) { for (let c = c0; c <= c1; c++) B.set(L, c, r, 'o'); },
  // contiguous up-then-down staircase (climbable from both sides, no vertical wall)
  pyramid(L, col, h) {
    for (let i = 0; i < h; i++) for (let j = 0; j <= i; j++) B.set(L, col + i, 12 - j, 'X');
    for (let i = 1; i < h; i++) for (let j = 0; j <= h - 1 - i; j++) B.set(L, col + h - 1 + i, 12 - j, 'X');
  },
};

// ---- the four worlds ----
function buildLevels() {
  const levels = [];

  // ---------------- WORLD 1-1 : gentle intro ----------------
  (function () {
    const L = makeLevel(150, { name: '1-1', bg: '#5c94fc', time: 300 });
    B.ground(L);
    B.set(L, 16, 9, '?');
    B.row(L, 20, 24, 9, 'B'); B.set(L, 22, 9, '?'); B.set(L, 21, 9, 'M');
    B.pipe(L, 28, 2); B.pipe(L, 38, 3); B.pipe(L, 46, 4); B.pipe(L, 57, 4);
    L.g[12][24] = 'G'; L.g[12][40] = 'G'; L.g[12][41] = 'G'; L.g[12][52] = 'G';
    B.gap(L, 69, 71);
    B.coins(L, 73, 76, 8);
    B.row(L, 78, 81, 8, 'B'); B.set(L, 80, 8, '?');
    L.g[12][86] = 'G'; L.g[12][95] = 'K';
    B.gap(L, 90, 92);
    B.row(L, 100, 103, 9, 'B'); B.set(L, 101, 9, '?'); B.set(L, 102, 9, '?');
    L.g[12][108] = 'G'; L.g[12][110] = 'G';
    B.pyramid(L, 120, 4);
    L.flagCol = 140;
    B.set(L, 145, 12, 'D'); B.set(L, 145, 11, 'D'); // little castle base
    levels.push(L);
  })();

  // ---------------- WORLD 1-2 : gaps & platforms ----------------
  (function () {
    const L = makeLevel(165, { name: '1-2', bg: '#5c94fc', time: 300 });
    B.ground(L);
    L.g[12][14] = 'G';
    B.pipe(L, 18, 2);
    B.row(L, 24, 27, 9, 'B'); B.set(L, 25, 9, 'M'); B.set(L, 26, 9, '?');
    B.gap(L, 32, 34);
    B.row(L, 37, 40, 8, 'X'); B.coins(L, 37, 40, 7); // floating platform
    L.g[12][45] = 'K'; L.g[12][46] = 'G';
    B.gap(L, 50, 53);
    B.row(L, 56, 58, 9, 'B');
    B.row(L, 62, 65, 7, 'X'); B.coins(L, 62, 65, 6);
    B.gap(L, 68, 71);
    B.pipe(L, 75, 3); B.pipe(L, 84, 4);
    L.g[12][80] = 'G'; L.g[12][90] = 'G'; L.g[12][91] = 'G';
    B.row(L, 96, 99, 9, 'B'); B.set(L, 97, 9, '?'); B.set(L, 98, 9, '?');
    B.gap(L, 104, 107);
    B.row(L, 110, 113, 8, 'X'); B.coins(L, 110, 113, 7);
    L.g[12][118] = 'K'; L.g[12][122] = 'G';
    B.pyramid(L, 132, 4);
    L.flagCol = 155;
    B.set(L, 160, 12, 'D'); B.set(L, 160, 11, 'D');
    levels.push(L);
  })();

  // ---------------- WORLD 1-3 : the gauntlet ----------------
  (function () {
    const L = makeLevel(175, { name: '1-3', bg: '#3068c8', time: 320 });
    B.ground(L);
    L.g[12][12] = 'G'; L.g[12][13] = 'G';
    B.row(L, 16, 18, 8, 'X'); B.coins(L, 16, 18, 7);
    B.gap(L, 22, 25);
    B.row(L, 28, 30, 9, 'B'); B.set(L, 29, 9, 'M');
    B.row(L, 33, 35, 7, 'X');
    B.gap(L, 38, 41);
    B.row(L, 44, 47, 8, 'X'); B.coins(L, 44, 47, 7);
    L.g[12][50] = 'K'; L.g[12][52] = 'G'; L.g[12][54] = 'G';
    B.pipe(L, 58, 4);
    B.gap(L, 63, 66);
    B.row(L, 69, 71, 9, 'B'); B.set(L, 70, 9, '?');
    B.row(L, 74, 76, 7, 'X'); B.coins(L, 74, 76, 6);
    B.gap(L, 80, 83);
    B.row(L, 87, 90, 8, 'X');
    L.g[12][94] = 'G'; L.g[12][95] = 'G'; L.g[12][96] = 'K';
    B.pipe(L, 101, 3); B.pipe(L, 109, 4);
    B.gap(L, 114, 117);
    B.row(L, 120, 123, 9, 'B'); B.set(L, 121, 9, '?'); B.set(L, 122, 9, 'M');
    L.g[12][128] = 'G'; L.g[12][130] = 'G';
    B.pyramid(L, 140, 4);
    L.flagCol = 165;
    B.set(L, 170, 12, 'D'); B.set(L, 170, 11, 'D');
    levels.push(L);
  })();

  // ---------------- WORLD 1-4 : castle finale ----------------
  (function () {
    const L = makeLevel(185, { name: '1-4', bg: '#202030', time: 340 });
    B.ground(L);
    B.row(L, 0, L.w - 1, 14, 'D'); B.row(L, 0, L.w - 1, 13, 'D'); // dark castle floor
    L.g[12][12] = 'G'; L.g[12][14] = 'K';
    B.row(L, 18, 21, 9, 'B'); B.set(L, 19, 9, '?'); B.set(L, 20, 9, 'M');
    B.gap(L, 26, 28);
    B.row(L, 31, 34, 8, 'X'); B.coins(L, 31, 34, 7);
    B.row(L, 38, 42, 9, 'X'); B.coins(L, 38, 42, 8); // ledge
    L.g[12][48] = 'G'; L.g[12][50] = 'G'; L.g[12][52] = 'G';
    B.gap(L, 56, 59);
    B.row(L, 63, 66, 9, 'X');
    B.pipe(L, 70, 4); B.pipe(L, 78, 4);
    L.g[12][84] = 'K'; L.g[12][86] = 'G';
    B.gap(L, 90, 93);
    B.row(L, 97, 100, 8, 'X'); B.coins(L, 97, 100, 7);
    B.row(L, 104, 107, 9, 'B'); B.set(L, 105, 9, '?'); B.set(L, 106, 9, '?');
    L.g[12][112] = 'G'; L.g[12][113] = 'G'; L.g[12][114] = 'K';
    B.gap(L, 119, 122);
    B.row(L, 126, 129, 8, 'X');
    B.pipe(L, 133, 4);
    B.gap(L, 139, 142);
    B.pyramid(L, 150, 4);
    L.flagCol = 176;
    B.set(L, 181, 12, 'D'); B.set(L, 181, 11, 'D'); B.set(L, 181, 10, 'D');
    levels.push(L);
  })();

  return levels;
}

// ============================================================
//  WORLD (live state for one level)
// ============================================================
class World {
  constructor(def) {
    this.def = def;
    this.w = def.w;
    this.g = def.g.map((row) => row.slice()); // mutable copy
    this.time = def.time;
    this.entities = [];
    this.particles = [];
    this.bumps = {};       // "c,r" -> {t} bumping block anim
    this.flagX = def.flagCol * TILE;
    this.flagBase = (GROUND_TOP) * TILE;
    this.pixelW = this.w * TILE;
    this.player = new Player(2 * TILE, (GROUND_TOP - 2) * TILE);
    this._parseEntities();
  }
  _parseEntities() {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < this.w; c++) {
        const ch = this.g[r][c];
        if (ch === 'G') { this.entities.push(new Goomba(c * TILE, r * TILE)); this.g[r][c] = ' '; }
        else if (ch === 'K') { this.entities.push(new Koopa(c * TILE, r * TILE)); this.g[r][c] = ' '; }
        else if (ch === 'o') { this.entities.push(new Coin(c * TILE, r * TILE)); this.g[r][c] = ' '; }
      }
    }
  }
  tile(c, r) {
    if (c < 0 || c >= this.w || r < 0 || r >= ROWS) return c < 0 ? '#' : ' ';
    return this.g[r][c];
  }
  solidAt(c, r) { return isSolidChar(this.tile(c, r)); }
  setTile(c, r, ch) { if (c >= 0 && c < this.w && r >= 0 && r < ROWS) this.g[r][c] = ch; }
  bump(c, r) { this.bumps[c + ',' + r] = { t: 0.18 }; }
  addParticle(p) { this.particles.push(p); }
  addScorePop(x, y, text) { this.particles.push(new ScorePop(x, y, text)); }
}

// ============================================================
//  ENTITIES
// ============================================================
class Entity {
  constructor(x, y, w, h) {
    this.x = x; this.y = y; this.w = w; this.h = h;
    this.vx = 0; this.vy = 0;
    this.dead = false; this.remove = false;
    this.onGround = false; this.facing = 1;
    this.t = 0;
  }
  get cx() { return this.x + this.w / 2; }
  get bottom() { return this.y + this.h; }
  get right() { return this.x + this.w; }
  intersects(o) {
    return this.x < o.x + o.w && this.x + this.w > o.x &&
           this.y < o.y + o.h && this.y + this.h > o.y;
  }
}

// ---- tile collision shared by physics bodies ----
function collideX(world, e) {
  if (e.vx === 0) return;
  const top = Math.floor(e.y / TILE);
  const bottom = Math.floor((e.y + e.h - 1) / TILE);
  if (e.vx > 0) {
    const col = Math.floor((e.x + e.w) / TILE);
    for (let r = top; r <= bottom; r++) {
      if (world.solidAt(col, r)) { e.x = col * TILE - e.w; e.vx = 0; e.hitWall = 1; return; }
    }
  } else {
    const col = Math.floor(e.x / TILE);
    for (let r = top; r <= bottom; r++) {
      if (world.solidAt(col, r)) { e.x = (col + 1) * TILE; e.vx = 0; e.hitWall = -1; return; }
    }
  }
}
function collideY(world, e, onHeadBump) {
  const left = Math.floor(e.x / TILE);
  const right = Math.floor((e.x + e.w - 1) / TILE);
  if (e.vy > 0) {
    const row = Math.floor((e.y + e.h) / TILE);
    for (let c = left; c <= right; c++) {
      if (world.solidAt(c, row)) { e.y = row * TILE - e.h; e.vy = 0; e.onGround = true; return; }
    }
  } else if (e.vy < 0) {
    const row = Math.floor(e.y / TILE);
    for (let c = left; c <= right; c++) {
      if (world.solidAt(c, row)) {
        e.y = (row + 1) * TILE; e.vy = 0;
        if (onHeadBump) onHeadBump(c, row);
        return;
      }
    }
  }
}

// ---------------- PLAYER ----------------
class Player extends Entity {
  constructor(x, y) {
    super(x, y, 22, 28);
    this.big = false;
    this.invuln = 0;
    this.coyote = 0;
    this.spawnX = x; this.spawnY = y;
    this.ducking = false;
    this.winAnim = 0;
    this._prevBottom = y + this.h;
  }
  setBig(big) {
    const oldBottom = this.y + this.h;
    this.big = big;
    this.w = 24;
    this.h = big ? 52 : 28;
    this.y = oldBottom - this.h;
  }
  update(dt, world) {
    this.t += dt;
    if (this.invuln > 0) this.invuln -= dt;

    const accel = this.onGround ? MOVE_ACCEL : AIR_ACCEL;
    const maxSpeed = (Input.run ? MAX_RUN : MAX_WALK);
    this.ducking = this.big && this.onGround && Input.down;

    let dir = 0;
    if (!this.ducking) { if (Input.left) dir -= 1; if (Input.right) dir += 1; }

    if (dir !== 0) {
      this.vx += dir * accel * dt;
      this.facing = dir;
      this.vx = clamp(this.vx, -maxSpeed, maxSpeed);
    } else if (this.onGround) {
      const f = FRICTION * dt;
      if (Math.abs(this.vx) <= f) this.vx = 0; else this.vx -= Math.sign(this.vx) * f;
    }

    // jump (buffered + coyote)
    if (Input.jumpBuffer > 0) Input.jumpBuffer -= dt;
    if (this.onGround) this.coyote = COYOTE; else if (this.coyote > 0) this.coyote -= dt;
    if (Input.jumpBuffer > 0 && this.coyote > 0) {
      this.vy = JUMP_VEL; this.onGround = false; this.coyote = 0; Input.jumpBuffer = 0;
      this.jumping = true; Sound.jump();
    }
    if (this.jumping && !Input.jumpHeld && this.vy < 0) { this.vy *= JUMP_CUT; this.jumping = false; }
    if (this.vy >= 0) this.jumping = false;

    // gravity
    this.vy += GRAVITY * dt;
    if (this.vy > MAX_FALL) this.vy = MAX_FALL;

    // integrate + collide
    this.x += this.vx * dt;
    if (this.x < 0) { this.x = 0; this.vx = 0; }
    collideX(world, this);

    this.onGround = false;
    this.y += this.vy * dt;
    collideY(world, this, (c, r) => this._headBump(world, c, r));

    // fell in a pit
    if (this.y > VIEW_H + 80) this.die(world);
  }
  _headBump(world, c, r) {
    const ch = world.tile(c, r);
    if (ch === '?' || ch === 'M') {
      world.bump(c, r);
      if (ch === 'M') {
        world.setTile(c, r, 'u');
        world.entities.push(new Mushroom(c * TILE, (r - 1) * TILE));
        Sound.power();
      } else {
        world.setTile(c, r, 'u');
        world.entities.push(new PopCoin(c * TILE, r * TILE));
        Game.addCoin(); Sound.coin();
      }
    } else if (ch === 'B') {
      if (this.big) {
        world.setTile(c, r, ' ');
        for (let i = 0; i < 4; i++) world.addParticle(new Debris(c * TILE + 16, r * TILE + 16));
        Game.addScore(50); Sound.brick();
      } else { world.bump(c, r); Sound.bump(); }
    } else {
      Sound.bump();
    }
  }
  hurt(world) {
    if (this.invuln > 0 || this.dead) return;
    if (this.big) { this.setBig(false); this.invuln = 1.6; Sound.power(); }
    else this.die(world);
  }
  die(world) {
    if (this.dead) return;
    this.dead = true; this.vy = -560; this.vx = 0;
    Sound.die();
    Game.onPlayerDeath();
  }
  draw(g, camX) {
    const x = Math.round(this.x - camX), y = Math.round(this.y);
    if (this.invuln > 0 && Math.floor(this.t * 20) % 2 === 0) return; // blink
    drawMario(g, x, y, this.w, this.h, this.facing, this.onGround, this.vx, this.ducking, this.big);
  }
}

// ---------------- GOOMBA ----------------
class Goomba extends Entity {
  constructor(x, y) { super(x + 4, y + 8, 24, 24); this.speed = ENEMY_SPEED; this.vx = -ENEMY_SPEED; this.facing = -1; this.squashT = 0; }
  update(dt, world) {
    this.t += dt;
    if (this.squashT > 0) { this.squashT -= dt; if (this.squashT <= 0) this.remove = true; return; }
    this.vy += GRAVITY * dt; if (this.vy > MAX_FALL) this.vy = MAX_FALL;
    this.hitWall = 0;
    this.x += this.vx * dt; collideX(world, this);
    if (this.hitWall) { this.vx = this.speed * -this.hitWall; this.facing = -this.hitWall; }
    this.onGround = false; this.y += this.vy * dt; collideY(world, this);
    if (this.y > VIEW_H + 80) this.remove = true;
  }
  stomp(world) {
    this.squashT = 0.4; this.vx = 0; this.dead = true;
    Game.addScore(100); world.addScorePop(this.cx, this.y, '100'); Sound.stomp();
  }
  touch(player, world) {
    if (this.dead) return;
    if (isStomp(player, this)) { this.stomp(world); player.bounce(); }
    else player.hurt(world);
  }
  draw(g, camX) {
    const x = Math.round(this.x - camX), y = Math.round(this.y);
    if (this.squashT > 0) drawGoomba(g, x, y + 14, this.w, 10, this.t, true);
    else drawGoomba(g, x, y, this.w, this.h, this.t, false);
  }
}

// ---------------- KOOPA (turtle -> shell) ----------------
class Koopa extends Entity {
  constructor(x, y) { super(x + 4, y - 8, 24, 40); this.speed = ENEMY_SPEED; this.vx = -ENEMY_SPEED; this.facing = -1; this.state = 'walk'; this.shellIdle = 0; }
  update(dt, world) {
    this.t += dt;
    this.vy += GRAVITY * dt; if (this.vy > MAX_FALL) this.vy = MAX_FALL;
    this.hitWall = 0;
    this.x += this.vx * dt; collideX(world, this);
    if (this.hitWall) {
      if (this.state === 'slide') { this.vx = SHELL_SPEED * -this.hitWall; Sound.bump(); }
      else if (this.state === 'walk') { this.vx = this.speed * -this.hitWall; }
      this.facing = -this.hitWall;
    }
    this.onGround = false; this.y += this.vy * dt; collideY(world, this);

    if (this.state === 'shell') {
      this.shellIdle += dt;
      if (this.shellIdle > 6) { this.state = 'walk'; this.vx = -ENEMY_SPEED; this.h = 40; this.y -= 16; }
    }
    if (this.state === 'slide') {
      // kill other enemies
      for (const e of world.entities) {
        if (e === this || e.dead || e.remove) continue;
        if ((e instanceof Goomba || e instanceof Koopa) && this.intersects(e)) {
          if (e instanceof Goomba) e.stomp(world);
          else { e.remove = true; Game.addScore(200); }
          Game.addScore(100);
        }
      }
    }
    if (this.y > VIEW_H + 80) this.remove = true;
  }
  toShell() { if (this.state === 'walk') { this.state = 'shell'; this.vx = 0; this.h = 24; this.y += 16; this.shellIdle = 0; } }
  touch(player, world) {
    if (this.dead) return;
    if (this.state === 'walk') {
      if (isStomp(player, this)) { this.toShell(); player.bounce(); Game.addScore(100); world.addScorePop(this.cx, this.y, '100'); Sound.stomp(); }
      else player.hurt(world);
    } else if (this.state === 'shell') {
      if (isStomp(player, this)) { player.bounce(); this._kick(player); }
      else this._kick(player);
    } else { // sliding
      if (isStomp(player, this)) { this.state = 'shell'; this.vx = 0; this.shellIdle = 0; player.bounce(); }
      else player.hurt(world);
    }
  }
  _kick(player) {
    const dir = (player.cx < this.cx) ? 1 : -1;
    this.state = 'slide'; this.vx = SHELL_SPEED * dir; this.shellIdle = 0;
    Sound.stomp();
  }
  draw(g, camX) {
    const x = Math.round(this.x - camX), y = Math.round(this.y);
    drawKoopa(g, x, y, this.w, this.h, this.t, this.state, this.facing, this.vx);
  }
}

// ---------------- MUSHROOM powerup ----------------
class Mushroom extends Entity {
  constructor(x, y) { super(x + 3, y + 32, 26, 26); this.emerge = 28; this.speed = ENEMY_SPEED; this.vx = ENEMY_SPEED; }
  update(dt, world) {
    this.t += dt;
    if (this.emerge > 0) { const d = Math.min(40 * dt, this.emerge); this.y -= d; this.emerge -= d; return; }
    this.vy += GRAVITY * dt; if (this.vy > MAX_FALL) this.vy = MAX_FALL;
    this.hitWall = 0;
    this.x += this.vx * dt; collideX(world, this);
    if (this.hitWall) this.vx = this.speed * -this.hitWall;
    this.onGround = false; this.y += this.vy * dt; collideY(world, this);
    if (this.y > VIEW_H + 80) this.remove = true;
  }
  touch(player, world) {
    if (!player.big) player.setBig(true);
    this.remove = true; Game.addScore(1000); world.addScorePop(this.cx, this.y, '1000'); Sound.power();
  }
  draw(g, camX) { drawMushroom(g, Math.round(this.x - camX), Math.round(this.y), this.w, this.h); }
}

// ---------------- COINS ----------------
class Coin extends Entity {
  constructor(x, y) { super(x + 8, y + 4, 16, 24); }
  update(dt) { this.t += dt; }
  touch() { this.remove = true; Game.addCoin(); Game.addScore(200); Sound.coin(); }
  draw(g, camX) { drawCoin(g, Math.round(this.x - camX), Math.round(this.y), this.t); }
}
// coin that pops out of a ? block (visual only, score already given)
class PopCoin extends Entity {
  constructor(x, y) { super(x + 8, y, 16, 24); this.vy = -360; this.life = 0.55; }
  update(dt) { this.t += dt; this.vy += GRAVITY * dt; this.y += this.vy * dt; this.life -= dt; if (this.life <= 0) this.remove = true; }
  touch() {}
  draw(g, camX) { drawCoin(g, Math.round(this.x - camX), Math.round(this.y), this.t); }
}

// ---------------- particles ----------------
class Debris extends Entity {
  constructor(x, y) { super(x, y, 8, 8); this.vx = rand(-120, 120); this.vy = rand(-340, -200); this.life = 0.8; }
  update(dt) { this.vy += GRAVITY * dt; this.x += this.vx * dt; this.y += this.vy * dt; this.life -= dt; if (this.life <= 0) this.remove = true; }
  draw(g, camX) { g.fillStyle = '#c84c0c'; g.fillRect(Math.round(this.x - camX), Math.round(this.y), 8, 8); }
}
class ScorePop extends Entity {
  constructor(x, y, text) { super(x, y, 0, 0); this.text = text; this.life = 0.8; }
  update(dt) { this.y -= 36 * dt; this.life -= dt; if (this.life <= 0) this.remove = true; }
  draw(g, camX) {
    g.fillStyle = '#fff'; g.font = 'bold 12px monospace'; g.textAlign = 'center';
    g.fillText(this.text, Math.round(this.x - camX), Math.round(this.y));
    g.textAlign = 'left';
  }
}

// helpers used by entities
Player.prototype.bounce = function () { this.vy = STOMP_BOUNCE; this.jumping = Input.jumpHeld; };
// stomp = player descending AND was at/above the enemy's vertical midpoint last frame
function isStomp(player, e) {
  return player.vy > 0 && player._prevBottom <= e.y + e.h * 0.5;
}

// ============================================================
//  RENDERING — sprites drawn with primitives (no images)
// ============================================================
function px(g, x, y, w, h, color) { g.fillStyle = color; g.fillRect(x, y, w, h); }

function drawMario(g, x, y, w, h, facing, onGround, vx, ducking, big) {
  const flip = facing < 0;
  g.save();
  if (flip) { g.translate(x + w, 0); g.scale(-1, 1); x = 0; }
  const red = '#e52521', skin = '#fbb78b', blue = '#2038ec', brown = '#7c4a13', shoe = '#7c2d12';
  if (!big) {
    // small mario ~22x28
    px(g, x + 4, y + 0, 14, 6, red);            // cap
    px(g, x + 2, y + 6, 18, 6, skin);           // face
    px(g, x + 12, y + 7, 4, 4, '#000');         // eye
    px(g, x + 2, y + 8, 4, 4, brown);           // hair/side
    px(g, x + 4, y + 12, 14, 8, red);           // shirt
    px(g, x + 2, y + 14, 4, 6, skin);           // arm
    px(g, x + 16, y + 14, 4, 6, skin);          // arm
    px(g, x + 5, y + 19, 12, 6, blue);          // overalls
    const step = onGround && Math.abs(vx) > 10 ? Math.floor(performance.now() / 90) % 2 : 0;
    px(g, x + 5, y + 24, 5, 4, shoe);
    px(g, x + 12 + (step ? 1 : 0), y + 24, 5, 4, shoe);
  } else if (ducking) {
    px(g, x + 4, y + 8, 16, 6, red);
    px(g, x + 2, y + 14, 18, 8, skin);
    px(g, x + 13, y + 16, 4, 4, '#000');
    px(g, x + 3, y + 22, 18, 14, blue);
    px(g, x + 3, y + 36, 18, 8, red);
    px(g, x + 4, y + 44, 6, 6, shoe); px(g, x + 14, y + 44, 6, 6, shoe);
  } else {
    // big mario ~24x52
    px(g, x + 5, y + 0, 16, 7, red);            // cap
    px(g, x + 3, y + 7, 20, 9, skin);           // face
    px(g, x + 15, y + 9, 4, 4, '#000');         // eye
    px(g, x + 3, y + 9, 4, 6, brown);
    px(g, x + 4, y + 16, 18, 14, red);          // shirt
    px(g, x + 2, y + 18, 4, 10, skin);          // arms
    px(g, x + 20, y + 18, 4, 10, skin);
    px(g, x + 5, y + 28, 16, 16, blue);         // overalls
    px(g, x + 10, y + 30, 4, 4, '#ffd800');     // button
    const step = onGround && Math.abs(vx) > 10 ? Math.floor(performance.now() / 90) % 2 : 0;
    px(g, x + 4, y + 44, 7, 8, shoe);
    px(g, x + 13 + (step ? 1 : 0), y + 44, 7, 8, shoe);
  }
  g.restore();
}

function drawGoomba(g, x, y, w, h, t, squashed) {
  const wig = Math.floor(t * 6) % 2;
  px(g, x + 2, y + 2, w - 4, h - 8, '#9c4a00');   // head
  px(g, x, y + 4, 3, h - 12, '#9c4a00');
  px(g, x + w - 3, y + 4, 3, h - 12, '#9c4a00');
  px(g, x + 5, y + 6, 5, 6, '#fff'); px(g, x + w - 10, y + 6, 5, 6, '#fff'); // eyes
  px(g, x + 7, y + 8, 3, 4, '#000'); px(g, x + w - 9, y + 8, 3, 4, '#000');
  px(g, x + 5, y + 1, 4, 3, '#000'); px(g, x + w - 9, y + 1, 4, 3, '#000');  // brows
  if (!squashed) { // feet
    px(g, x + (wig ? 1 : 3), y + h - 6, 8, 6, '#3a1a00');
    px(g, x + w - (wig ? 9 : 11), y + h - 6, 8, 6, '#3a1a00');
  }
}

function drawKoopa(g, x, y, w, h, t, state, facing, vx) {
  if (state === 'walk') {
    const green = '#2ea043', shell = '#1a7a30', skin = '#f4d35e';
    px(g, x + 4, y + 0, 16, 14, skin);          // head
    px(g, x + (facing < 0 ? 4 : 14), y + 4, 4, 4, '#000'); // eye
    px(g, x + 2, y + 14, w, h - 22, green);      // shell top
    px(g, x + 4, y + 16, w - 8, h - 26, shell);
    const wig = Math.floor(t * 6) % 2;
    px(g, x + (wig ? 3 : 5), y + h - 8, 7, 8, skin); // feet
    px(g, x + w - (wig ? 10 : 12), y + h - 8, 7, 8, skin);
  } else {
    const moving = state === 'slide';
    const green = '#2ea043', shell = '#1a7a30';
    px(g, x + 1, y + 2, w - 2, h - 4, green);
    px(g, x + 4, y + 5, w - 8, h - 10, shell);
    // shell rim segments
    g.fillStyle = '#0d4d1c';
    for (let i = 0; i < 3; i++) px(g, x + 5 + i * 5, y + 8, 3, h - 16, '#0d5a22');
    if (moving && Math.floor(t * 20) % 2) { g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(x, y + h / 2 - 1, w, 2); }
  }
}

function drawMushroom(g, x, y, w, h) {
  px(g, x + 5, y + h - 12, w - 10, 12, '#f4d9b0'); // stem
  px(g, x + 2, y, w - 4, h - 10, '#e52521');       // cap
  px(g, x, y + 4, w, h - 14, '#e52521');
  px(g, x + 4, y + 3, 6, 6, '#fff'); px(g, x + w - 10, y + 3, 6, 6, '#fff'); // spots
  px(g, x + w / 2 - 3, y + h - 14, 6, 6, '#fff');
}

function drawCoin(g, x, y, t) {
  const phase = Math.abs(Math.sin(t * 6));
  const cw = Math.max(3, Math.round(16 * phase));
  const cx = x + 8 - cw / 2;
  px(g, cx, y, cw, 24, '#ffd000');
  if (cw > 6) { px(g, cx + Math.floor(cw / 2) - 1, y + 4, 2, 16, '#b58900'); }
}

function drawTile(g, ch, x, y, world, c, r) {
  switch (ch) {
    case '#': { // ground block
      px(g, x, y, TILE, TILE, '#c84c0c');
      px(g, x, y, TILE, 5, '#e0742a');
      g.fillStyle = '#8a3408';
      g.fillRect(x, y + TILE - 3, TILE, 3);
      g.fillRect(x + TILE - 3, y, 3, TILE);
      break;
    }
    case 'X': { // solid stone block
      px(g, x, y, TILE, TILE, '#b97a3c');
      px(g, x + 2, y + 2, TILE - 4, TILE - 4, '#caa06a');
      g.strokeStyle = '#7c4a13'; g.lineWidth = 2; g.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2);
      break;
    }
    case 'D': { // dark castle block
      px(g, x, y, TILE, TILE, '#3a3a4a');
      px(g, x + 2, y + 2, TILE - 4, TILE - 4, '#2a2a38');
      break;
    }
    case 'B': { // brick
      px(g, x, y, TILE, TILE, '#b5471c');
      g.strokeStyle = '#6e2a0e'; g.lineWidth = 2;
      g.strokeRect(x + 1, y + 1, TILE - 2, 14);
      g.strokeRect(x + 1, y + 16, TILE - 2, 14);
      g.beginPath(); g.moveTo(x + 16, y + 1); g.lineTo(x + 16, y + 15);
      g.moveTo(x + 8, y + 16); g.lineTo(x + 8, y + 30); g.moveTo(x + 24, y + 16); g.lineTo(x + 24, y + 30); g.stroke();
      break;
    }
    case '?': case 'M': { // question block (M looks identical)
      const blink = Math.floor(performance.now() / 350) % 3;
      const base = blink === 0 ? '#f8b800' : blink === 1 ? '#e8a800' : '#ffcc33';
      px(g, x, y, TILE, TILE, base);
      g.strokeStyle = '#7c4a13'; g.lineWidth = 2; g.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2);
      px(g, x + 4, y + 4, 3, 3, '#fff'); px(g, x + TILE - 7, y + 4, 3, 3, '#fff');
      px(g, x + 4, y + TILE - 7, 3, 3, '#fff'); px(g, x + TILE - 7, y + TILE - 7, 3, 3, '#fff');
      g.fillStyle = '#7c4a13'; g.font = 'bold 20px monospace'; g.textAlign = 'center';
      g.fillText('?', x + TILE / 2, y + TILE - 8); g.textAlign = 'left';
      break;
    }
    case 'u': { // used block
      px(g, x, y, TILE, TILE, '#9c6b2c');
      px(g, x + 2, y + 2, TILE - 4, TILE - 4, '#7c4a13');
      break;
    }
    case 'p': { // pipe
      const topRim = world.tile(c, r - 1) !== 'p';
      px(g, x, y, TILE, TILE, '#2ea043');
      px(g, x + 3, y, 5, TILE, '#7be08a');
      px(g, x + TILE - 8, y, 4, TILE, '#1a6e30');
      if (topRim) {
        px(g, x - 2, y, TILE + 2, 8, '#2ea043');
        px(g, x - 2, y, TILE + 2, 4, '#7be08a');
        g.strokeStyle = '#0d4d1c'; g.lineWidth = 2; g.strokeRect(x - 2, y, TILE + 2, 8);
      }
      break;
    }
  }
}

// background parallax decorations
function drawBackground(g, world, camX) {
  // sky gradient
  const grad = g.createLinearGradient(0, 0, 0, VIEW_H);
  if (world.def.bg === '#202030' || world.def.bg === '#3068c8') {
    grad.addColorStop(0, world.def.bg); grad.addColorStop(1, '#0a0a16');
  } else {
    grad.addColorStop(0, '#5c94fc'); grad.addColorStop(1, '#a0c8ff');
  }
  g.fillStyle = grad; g.fillRect(0, 0, VIEW_W, VIEW_H);

  // clouds (parallax 0.4)
  const cx = camX * 0.4;
  g.fillStyle = 'rgba(255,255,255,0.92)';
  for (let i = 0; i < 30; i++) {
    const wx = i * 360 + 120 - cx;
    if (wx < -120 || wx > VIEW_W + 120) continue;
    const wy = 50 + (i % 3) * 34;
    cloud(g, wx, wy);
  }
  // hills (parallax 0.6)
  const hx = camX * 0.6;
  g.fillStyle = world.def.bg === '#202030' ? '#1b3a1b' : '#2f9e44';
  for (let i = 0; i < 24; i++) {
    const wx = i * 420 + 80 - hx;
    if (wx < -180 || wx > VIEW_W + 180) continue;
    hill(g, wx, VIEW_H - 64, 90 + (i % 2) * 50);
  }
  // bushes near ground (parallax 0.85)
  const bx = camX * 0.85;
  g.fillStyle = world.def.bg === '#202030' ? '#16331b' : '#2b8a3e';
  for (let i = 0; i < 40; i++) {
    const wx = i * 240 + 40 - bx;
    if (wx < -120 || wx > VIEW_W + 120) continue;
    bush(g, wx, VIEW_H - 96);
  }
}
function cloud(g, x, y) {
  g.beginPath();
  g.arc(x, y, 16, 0, 7); g.arc(x + 18, y - 6, 20, 0, 7);
  g.arc(x + 40, y, 16, 0, 7); g.rect(x - 4, y, 48, 16); g.fill();
}
function hill(g, x, baseY, w) {
  g.beginPath(); g.moveTo(x - w, baseY); g.quadraticCurveTo(x, baseY - w * 0.9, x + w, baseY); g.fill();
}
function bush(g, x, y) {
  g.beginPath(); g.arc(x, y, 16, 0, 7); g.arc(x + 18, y - 4, 18, 0, 7); g.arc(x + 36, y, 16, 0, 7); g.rect(x - 6, y, 48, 18); g.fill();
}

function drawFlag(g, world, camX) {
  const x = Math.round(world.flagX - camX);
  const topY = 3 * TILE;
  const baseY = GROUND_TOP * TILE;
  // pole
  px(g, x + 14, topY, 4, baseY - topY, '#9aa0a6');
  // ball on top
  g.fillStyle = '#2f9e44'; g.beginPath(); g.arc(x + 16, topY - 2, 7, 0, 7); g.fill();
  // flag cloth (slides with progress in Game)
  const fy = topY + 6 + Game.flagSlide * (baseY - topY - 60);
  g.fillStyle = '#2f9e44';
  g.beginPath(); g.moveTo(x + 14, fy); g.lineTo(x - 18, fy + 12); g.lineTo(x + 14, fy + 24); g.fill();
}

// ============================================================
//  GAME — state machine, loop, HUD
// ============================================================
const Game = {
  state: 'TITLE',    // TITLE, PLAYING, DYING, LEVELCLEAR, GAMEOVER, WIN, PAUSED
  levels: [],
  levelIndex: 0,
  world: null,
  score: 0, coins: 0, lives: 3,
  stateTimer: 0,
  flagSlide: 0,
  timeAcc: 0,
  paused: false,

  init() {
    this.levels = buildLevels();
    this.loadLevel(0, true);
    this.state = 'TITLE';
    requestAnimationFrame(this.frame.bind(this));
  },
  loadLevel(i, keepStats) {
    this.levelIndex = i;
    this.world = new World(this.levels[i]);
    this.world.time = this.levels[i].time;
    this.timeAcc = 0; this.flagSlide = 0;
    if (!keepStats) {}
  },
  onStart() {
    Sound.init();
    if (this.state === 'TITLE' || this.state === 'GAMEOVER' || this.state === 'WIN') {
      this.score = 0; this.coins = 0; this.lives = 3;
      this.loadLevel(0, false);
      this.state = 'PLAYING';
    }
  },
  togglePause() {
    if (this.state === 'PLAYING') { this.state = 'PAUSED'; }
    else if (this.state === 'PAUSED') { this.state = 'PLAYING'; }
  },
  addScore(n) { this.score += n; },
  addCoin() {
    this.coins++; this.score += 200;
    if (this.coins >= 100) { this.coins -= 100; this.lives++; Sound.oneup(); }
  },
  onPlayerDeath() {
    this.state = 'DYING'; this.stateTimer = 2.2;
  },
  completeLevel() {
    this.state = 'LEVELCLEAR'; this.stateTimer = 3.2;
    this.score += Math.floor(this.world.time) * 10;
    Sound.win();
  },
  nextOrWin() {
    if (this.levelIndex + 1 < this.levels.length) {
      this.loadLevel(this.levelIndex + 1, true);
      this.state = 'PLAYING';
    } else {
      this.state = 'WIN';
    }
  },

  update(dt) {
    if (this.state === 'PLAYING') this.updatePlaying(dt);
    else if (this.state === 'DYING') {
      this.world.player.y += this.world.player.vy * dt;
      this.world.player.vy += GRAVITY * dt;
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.lives--;
        if (this.lives <= 0) { this.state = 'GAMEOVER'; this.stateTimer = 4; }
        else { this.loadLevel(this.levelIndex, true); this.state = 'PLAYING'; }
      }
    } else if (this.state === 'LEVELCLEAR') {
      this.flagSlide = Math.min(1, this.flagSlide + dt * 0.6);
      const p = this.world.player;
      if (this.flagSlide >= 1) { p.x += 60 * dt; p.facing = 1; }
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) this.nextOrWin();
    } else if (this.state === 'GAMEOVER' || this.state === 'WIN') {
      this.stateTimer -= dt;
    }
  },

  updatePlaying(dt) {
    const w = this.world, p = w.player;

    // countdown timer
    this.timeAcc += dt;
    if (this.timeAcc >= 0.4) { this.timeAcc -= 0.4; if (w.time > 0) w.time--; if (w.time <= 0) p.die(w); }

    p._prevBottom = p.y + p.h;   // captured before movement, used for stomp test
    p.update(dt, w);

    // entities
    for (const e of w.entities) e.update(dt, w);
    for (const e of w.particles) e.update(dt, w);

    // player vs entities
    if (!p.dead) {
      for (const e of w.entities) {
        if (e.remove || e.dead && !(e instanceof Goomba)) continue;
        if (e.touch && p.intersects(e)) e.touch(p, w);
      }
    }

    // tile bump timers
    for (const k in w.bumps) { w.bumps[k].t -= dt; if (w.bumps[k].t <= 0) delete w.bumps[k]; }

    // cull
    w.entities = w.entities.filter((e) => !e.remove);
    w.particles = w.particles.filter((e) => !e.remove);

    // reached flag?
    if (!p.dead && p.x + p.w / 2 >= w.flagX + 8) this.completeLevel();
  },

  // ---- camera ----
  camX() {
    const p = this.world.player;
    let cam = p.x + p.w / 2 - VIEW_W * 0.42;
    return clamp(cam, 0, this.world.pixelW - VIEW_W);
  },

  // ---- render ----
  render() {
    const w = this.world, camX = this.camX();
    drawBackground(ctx, w, camX);

    // tiles (only visible columns)
    const c0 = Math.max(0, Math.floor(camX / TILE));
    const c1 = Math.min(w.w - 1, Math.ceil((camX + VIEW_W) / TILE));
    for (let c = c0; c <= c1; c++) {
      for (let r = 0; r < ROWS; r++) {
        const ch = w.g[r][c];
        if (ch === ' ') continue;
        const b = w.bumps[c + ',' + r];
        const yoff = b ? -Math.sin((1 - b.t / 0.18) * Math.PI) * 8 : 0;
        drawTile(ctx, ch, c * TILE - Math.round(camX), r * TILE + Math.round(yoff), w, c, r);
      }
    }

    drawFlag(ctx, w, camX);

    for (const e of w.entities) e.draw(ctx, camX);
    for (const e of w.particles) e.draw(ctx, camX);
    if (!w.player.remove) w.player.draw(ctx, camX);

    this.drawHUD();

    if (this.state === 'TITLE') this.drawTitle();
    else if (this.state === 'PAUSED') this.overlay('PAUSED', 'Press P to resume');
    else if (this.state === 'GAMEOVER') this.overlay('GAME OVER', 'Press Enter to retry');
    else if (this.state === 'WIN') this.overlay('YOU WIN!', 'Press Enter to play again');
    else if (this.state === 'LEVELCLEAR') this.banner('LEVEL ' + w.def.name + ' CLEAR!');
  },

  drawHUD() {
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('MARIO', 24, 28);
    ctx.fillText(pad(this.score, 6), 24, 48);
    ctx.textAlign = 'center';
    drawCoin(ctx, VIEW_W / 2 - 40, 14, performance.now() / 1000);
    ctx.fillText('x' + pad(this.coins, 2), VIEW_W / 2 - 4, 32);
    ctx.fillText('WORLD', VIEW_W / 2 + 120, 28);
    ctx.fillText(this.world.def.name, VIEW_W / 2 + 120, 48);
    ctx.textAlign = 'right';
    ctx.fillText('TIME', VIEW_W - 24, 28);
    ctx.fillText(pad(Math.max(0, Math.floor(this.world.time)), 3), VIEW_W - 24, 48);
    ctx.fillText('LIVES x' + this.lives, VIEW_W - 24, VIEW_H - 14);
    ctx.textAlign = 'left';
  },

  drawTitle() {
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd000'; ctx.font = 'bold 52px monospace';
    ctx.fillText('SUPER MARIO', VIEW_W / 2, 170);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 40px monospace';
    ctx.fillText('BROS', VIEW_W / 2, 215);
    ctx.font = 'bold 18px monospace';
    ctx.fillText('Press ENTER to start', VIEW_W / 2, 300);
    ctx.font = '13px monospace'; ctx.fillStyle = '#cfd2e6';
    ctx.fillText('Arrows = move   Space/Up = jump   Shift = run', VIEW_W / 2, 350);
    ctx.fillText('Down = duck   P = pause   F = fullscreen   M = mute', VIEW_W / 2, 372);
    ctx.fillText(this.levels.length + ' levels  ·  stomp enemies  ·  grab the flag', VIEW_W / 2, 410);
    ctx.textAlign = 'left';
  },
  overlay(title, sub) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff'; ctx.font = 'bold 44px monospace';
    ctx.fillText(title, VIEW_W / 2, VIEW_H / 2 - 6);
    ctx.font = 'bold 16px monospace'; ctx.fillStyle = '#ffd000';
    ctx.fillText(sub, VIEW_W / 2, VIEW_H / 2 + 34);
    ctx.textAlign = 'left';
  },
  banner(text) {
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(0, VIEW_H / 2 - 34, VIEW_W, 60);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 28px monospace';
    ctx.fillText(text, VIEW_W / 2, VIEW_H / 2 + 8);
    ctx.textAlign = 'left';
  },

  // ---- main loop ----
  _last: 0, _acc: 0,
  frame(now) {
    if (!this._last) this._last = now;
    let dt = (now - this._last) / 1000;
    this._last = now;
    if (dt > 0.1) dt = 0.1; // clamp big stalls

    // fixed-step physics
    this._acc += dt;
    const STEP = 1 / 120;
    let steps = 0;
    while (this._acc >= STEP && steps < 8) { this.update(STEP); this._acc -= STEP; steps++; }

    this.render();
    requestAnimationFrame(this.frame.bind(this));
  },
};

// ============================================================
//  UTIL
// ============================================================
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function rand(a, b) { return a + Math.random() * (b - a); }
function pad(n, len) { return String(n).padStart(len, '0'); }

// ============================================================
//  FULLSCREEN + SCALING
// ============================================================
const container = document.getElementById('game-container');
function toggleFullscreen() {
  if (!document.fullscreenElement) {
    (container.requestFullscreen || container.webkitRequestFullscreen).call(container).catch(() => {});
  } else {
    (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  }
}
function resize() {
  const fs = !!document.fullscreenElement;
  const availW = fs ? window.innerWidth : Math.min(window.innerWidth - 24, 1100);
  const availH = fs ? window.innerHeight : Math.min(window.innerHeight - 120, 660);
  const scale = Math.max(0.1, Math.min(availW / VIEW_W, availH / VIEW_H));
  canvas.style.width = Math.floor(VIEW_W * scale) + 'px';
  canvas.style.height = Math.floor(VIEW_H * scale) + 'px';
}
window.addEventListener('resize', resize);
document.addEventListener('fullscreenchange', resize);
document.getElementById('fs-btn').addEventListener('click', toggleFullscreen);
document.getElementById('sound-btn').addEventListener('click', () => Sound.toggle());
canvas.addEventListener('mousedown', () => Sound.init());
window.addEventListener('keydown', () => Sound.init(), { once: true });

// ============================================================
//  BOOT
// ============================================================
resize();
Game.init();

})();
