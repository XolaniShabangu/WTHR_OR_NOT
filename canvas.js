/* ═══════════════════════════════════════════
   WTHR_OR_NOT — canvas.js

   Draws weather-specific background ambiance
   onto a full-screen <canvas> that sits behind
   all UI. Every shape is an axis-aligned
   rectangle (fillRect) to match the Silkscreen
   dot-matrix pixel aesthetic — no curves, no
   diagonal lines, just blocks.
   ═══════════════════════════════════════════ */

'use strict';

// ─────────────────────────────────────────────
// THEME COLOR MAP
// Each key matches a data-theme value set on
// <body> by app.js. The color here is the same
// accent used in the CSS theme, so canvas
// particles automatically inherit the palette
// without reading computed styles at runtime.
// ─────────────────────────────────────────────
const THEME_COLORS = {
  clear_day:     '#FF9A3C',
  clear_night:   '#818cf8',
  partly_cloudy: '#e8c96a',
  overcast:      '#a0aec0',
  rain:          '#60a5fa',
  snow:          '#a5d8ff',
  thunderstorm:  '#c084fc',
  fog:           '#9aaba0',
};

// ─────────────────────────────────────────────
// SUN FACE PIXEL GRID  (11 × 11)
// Each row is a list of 1s and 0s.
// 1 = draw a filled block, 0 = skip (transparent).
// Reading top-to-bottom: circular face outline,
// two eye gaps on row 3, smile arc on rows 6–8.
// Drawn at runtime by _drawSun() scaled to `px`
// pixels per cell, so the face stays crisp at
// any viewport size.
// ─────────────────────────────────────────────
const SUN_FACE = [
  [0,0,0,1,1,1,1,1,0,0,0],
  [0,0,1,1,1,1,1,1,1,0,0],
  [0,1,1,1,1,1,1,1,1,1,0],
  [1,1,1,0,1,1,1,0,1,1,1],  // eyes — 0s punch holes in the filled face
  [1,1,1,1,1,1,1,1,1,1,1],
  [1,1,1,1,1,1,1,1,1,1,1],
  [1,1,0,1,1,1,1,1,0,1,1],  // smile outer corners
  [1,1,1,0,1,1,1,0,1,1,1],  // smile inner curve
  [0,1,1,1,0,0,0,1,1,1,0],  // smile bottom — 0s form the mouth gap
  [0,0,1,1,1,1,1,1,1,0,0],
  [0,0,0,1,1,1,1,1,0,0,0],
];

// ─────────────────────────────────────────────
// RAY DIRECTIONS  (8 compass points)
// Pre-normalised unit vectors for the sun's rays.
// Diagonal vectors use 0.707 (≈ 1/√2) so each
// ray block is equidistant from the face centre
// regardless of direction.
// ─────────────────────────────────────────────
const RAY_DIRS = [
  [ 0,    -1    ],  // N
  [ 0.707,-0.707],  // NE
  [ 1,     0    ],  // E
  [ 0.707, 0.707],  // SE
  [ 0,     1    ],  // S
  [-0.707, 0.707],  // SW
  [-1,     0    ],  // W
  [-0.707,-0.707],  // NW
];

// ─────────────────────────────────────────────
// MOON FACE PIXEL GRID  (8 × 10)
// A crescent silhouette — the right column is
// all 0s so the shape reads as a waning crescent.
// Eye and smile gaps are punched in the same way
// as the sun face above.
// ─────────────────────────────────────────────
const MOON_FACE = [
  [0,0,0,1,1,1,0,0],
  [0,0,1,1,1,1,1,0],
  [0,1,1,1,1,1,1,0],
  [1,1,1,0,1,1,1,0],  // eye
  [1,1,1,1,1,1,1,0],
  [1,1,1,1,1,1,1,0],
  [1,1,0,1,1,1,1,0],  // smile outer
  [1,1,1,0,1,1,0,0],  // smile inner
  [0,1,1,1,1,1,0,0],
  [0,0,1,1,1,0,0,0],
];

// ─────────────────────────────────────────────
// WeatherCanvas CLASS
// Owns the <canvas> element and runs a single
// requestAnimationFrame loop. Only one animation
// type runs at a time. Calling start() tears down
// the previous animation before starting the new
// one so there's never more than one rAF loop.
// ─────────────────────────────────────────────
class WeatherCanvas {
  constructor() {
    this.canvas = document.getElementById('weatherCanvas');
    this.ctx    = this.canvas.getContext('2d');
    this.frame  = null;   // current rAF handle — null when stopped
    this.type   = null;   // active animation key (e.g. 'rain', 'snow')
    this.color  = '#ffffff';
    this.t      = 0;      // frame counter — used for timed events (lightning)
    this.p      = {};     // state bucket for the active animation type
                          // (particles, timers, bob angle, etc.)

    this._resize();

    // Re-match canvas resolution to the window whenever it changes.
    // Also re-initialises particles so they fill the new dimensions.
    window.addEventListener('resize', () => {
      this._resize();
      if (this.type) this._init();
    });
  }

  // Shorthand getters so methods don't have to reach into this.canvas
  get W() { return this.canvas.width; }
  get H() { return this.canvas.height; }

  // ── Public API ────────────────────────────
  // Called by app.js whenever a weather theme is applied.
  // Stops any running animation, then boots the new one.
  start(theme) {
    this.stop();
    this.type  = theme;
    this.color = THEME_COLORS[theme] || '#ffffff';
    this.t     = 0;
    this.p     = {};     // clear stale state from previous theme
    this._init();
    this._loop();
  }

  // Called when the user hits an error or the app returns to idle.
  // Cancels the rAF loop and wipes the canvas so nothing lingers.
  stop() {
    if (this.frame) { cancelAnimationFrame(this.frame); this.frame = null; }
    this.ctx.clearRect(0, 0, this.W, this.H);
    this.type = null;
  }

  // ── Internal helpers ──────────────────────

  // Sets canvas pixel dimensions to match the real viewport.
  // Must be called on construction and on every resize event because
  // a canvas ignores CSS size — its internal buffer is separate.
  _resize() {
    this.canvas.width  = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  // Routes to the correct particle-pool initialiser for the active type.
  // Thunderstorm reuses _initRain with heavier settings rather than
  // duplicating the particle structure.
  _init() {
    switch (this.type) {
      case 'rain':          this._initRain(38, 4.5);  break;
      case 'thunderstorm':  this._initRain(72, 7.5);  break; // same drops, more + faster
      case 'snow':          this._initSnow();          break;
      case 'clear_day':     /* sun is stateless */     break; // bob angle lives in this.p lazily
      case 'clear_night':   this._initStars();         break;
      case 'fog':           this._initFog();           break;
      case 'partly_cloudy': this._initClouds(3, 0.05); break; // fewer, fainter patches
      case 'overcast':      this._initClouds(5, 0.07); break; // more, slightly denser
      default: break;
    }
  }

  // The main animation loop. Clears the canvas each frame, increments
  // the frame counter, draws the current animation, then schedules itself
  // again. The loop only runs while this.frame is non-null.
  _loop() {
    this.ctx.clearRect(0, 0, this.W, this.H);
    this.t++;
    this._draw();
    this.frame = requestAnimationFrame(() => this._loop());
  }

  // Routes each frame's drawing call to the correct method.
  // Partly cloudy and overcast share the same cloud draw function —
  // the visual difference comes from how many patches _initClouds spawned.
  _draw() {
    switch (this.type) {
      case 'rain':          this._drawRain();   break;
      case 'thunderstorm':  this._drawStorm();  break;
      case 'snow':          this._drawSnow();   break;
      case 'clear_day':     this._drawSun();    break;
      case 'clear_night':   this._drawNight();  break;
      case 'fog':           this._drawFog();    break;
      case 'partly_cloudy':
      case 'overcast':      this._drawClouds(); break;
      default: break;
    }
  }

  // ════════════════════════════════════════
  // RAIN
  // Spawns n thin vertical rectangles (2 × h px)
  // that fall at a slight leftward diagonal to
  // suggest wind. Each drop has randomised speed,
  // height, and opacity so the curtain looks
  // natural rather than uniform.
  // ════════════════════════════════════════
  _initRain(n, spd) {
    this.p.drops = Array.from({ length: n }, () => ({
      x:   Math.random() * this.W,
      y:   Math.random() * this.H,  // start scattered so screen isn't bare on load
      spd: spd + Math.random() * 3.5,
      h:   5 + Math.random() * 9,   // taller drops look heavier
      a:   0.12 + Math.random() * 0.22,
    }));
  }

  _drawRain() {
    const rgb = this._rgb(this.color);
    this.p.drops.forEach(d => {
      this.ctx.fillStyle = `rgba(${rgb},${d.a})`;
      // 2px wide block — narrow enough to read as a streak, not a blob
      this.ctx.fillRect(Math.round(d.x), Math.round(d.y), 2, Math.round(d.h));

      d.x -= 0.65;   // leftward drift simulates wind angle
      d.y += d.spd;

      // Wrap: when a drop exits the bottom, respawn at the top at a random x.
      // When it drifts off the left edge, wrap to the right.
      if (d.y > this.H + d.h) { d.y = -d.h;    d.x = Math.random() * this.W; }
      if (d.x < -3)            { d.x = this.W;                                 }
    });
  }

  // ════════════════════════════════════════
  // THUNDERSTORM
  // Inherits heavy rain from _drawRain(), then
  // layers a full-canvas colour flash on top to
  // simulate lightning. The flash fires on a
  // random frame interval so it never feels
  // predictable. A second, dimmer flicker fires
  // ~130 ms later via setTimeout to mimic the
  // double-pulse of real lightning.
  // ════════════════════════════════════════
  _drawStorm() {
    this._drawRain();  // reuse the rain drawing unchanged

    // Lazily initialise lightning state on the first draw call
    if (this.p.lightA    === undefined) this.p.lightA    = 0;
    if (this.p.nextFlash === undefined) this.p.nextFlash = 100 + Math.random() * 140;

    // Trigger a new flash when the frame counter reaches the scheduled time
    if (this.t >= this.p.nextFlash) {
      this.p.lightA    = 0.20;   // initial brightness
      this.p.nextFlash = this.t + 90 + Math.floor(Math.random() * 150);  // schedule next

      // Second flicker: re-raises alpha after it has decayed partway
      setTimeout(() => { this.p.lightA = 0.12; }, 130);
    }

    // Fade the flash out over multiple frames so it doesn't cut off abruptly
    if (this.p.lightA > 0) {
      const rgb = this._rgb(this.color);
      this.ctx.fillStyle = `rgba(${rgb},${this.p.lightA})`;
      this.ctx.fillRect(0, 0, this.W, this.H);  // full-screen tint
      this.p.lightA = Math.max(0, this.p.lightA - 0.011);
    }
  }

  // ════════════════════════════════════════
  // SNOW
  // Square blocks (2–4 px) that fall slowly
  // with a sinusoidal horizontal drift, giving
  // the lazy, swaying motion of real snowfall.
  // Each flake has its own drift angle and speed
  // so they never move in sync.
  // ════════════════════════════════════════
  _initSnow() {
    this.p.flakes = Array.from({ length: 48 }, () => ({
      x:    Math.random() * this.W,
      y:    Math.random() * this.H,
      spd:  0.35 + Math.random() * 1.1,  // slow — snow falls gently
      sz:   2 + Math.floor(Math.random() * 3),  // 2, 3, or 4 px square
      ang:  Math.random() * Math.PI * 2,  // starting phase of the sine drift
      drft: 0.008 + Math.random() * 0.014, // how fast the drift angle advances
      a:    0.25 + Math.random() * 0.45,
    }));
  }

  _drawSnow() {
    const rgb = this._rgb(this.color);
    this.p.flakes.forEach(f => {
      this.ctx.fillStyle = `rgba(${rgb},${f.a})`;
      this.ctx.fillRect(Math.round(f.x), Math.round(f.y), f.sz, f.sz);

      f.ang += f.drft;              // advance sine phase each frame
      f.x   += Math.sin(f.ang) * 0.55;  // horizontal sway from sine wave
      f.y   += f.spd;

      // Respawn at top when the flake exits the bottom
      if (f.y > this.H + f.sz) { f.y = -f.sz; f.x = Math.random() * this.W; }
    });
  }

  // ════════════════════════════════════════
  // SUN  (pixel-art smiley face + rays)
  // Drawn as a ghost in the upper-right area,
  // well outside the main content column.
  // The face bobs on a sine wave to feel alive.
  // Block size (px) scales with viewport width
  // so the face looks proportional on all screens
  // without growing too large and distracting.
  // ════════════════════════════════════════
  _drawSun() {
    // Lazily initialise the bob angle — no separate _initSun needed
    if (this.p.bob === undefined) this.p.bob = 0;
    this.p.bob += 0.011;  // increment each frame for a slow, smooth bob

    // `px` is the edge length of one pixel-art block in real pixels.
    // Clamped 5–8 so the face is never too small on mobile or too large on 4K.
    const px = Math.min(8, Math.max(5, Math.floor(this.W / 190)));

    const cols  = SUN_FACE[0].length;  // 11
    const rows  = SUN_FACE.length;     // 11
    const faceW = cols * px;
    const faceH = rows * px;

    // Vertical bob offset — 13 px peak-to-peak travel
    const bob = Math.sin(this.p.bob) * 13;

    // Top-left origin of the face grid, anchored upper-right of viewport
    const ox  = this.W * 0.74 - faceW / 2;
    const oy  = this.H * 0.14 + bob - faceH / 2;

    // Centre point of the face — used to position rays relative to it
    const fcx = ox + faceW / 2;
    const fcy = oy + faceH / 2;

    const rgb = this._rgb(this.color);

    // Draw rays first so the face renders on top of them.
    // Each ray is 3 blocks long; the first block starts one px-gap
    // outside the face radius so there's breathing room.
    this.ctx.fillStyle = `rgba(${rgb},0.08)`;  // rays slightly dimmer than face
    const rayOff = faceW / 2 + px;
    RAY_DIRS.forEach(([dx, dy]) => {
      for (let i = 0; i < 3; i++) {
        const dist = rayOff + i * (px + 2);   // 2px gap between ray blocks
        const bx   = Math.round(fcx + dx * dist - px / 2);
        const by   = Math.round(fcy + dy * dist - px / 2);
        this.ctx.fillRect(bx, by, px, px);
      }
    });

    // Draw the face by iterating the SUN_FACE grid.
    // `px - 1` leaves a 1px gap between adjacent blocks, which creates
    // the classic dot-matrix look rather than a solid filled square.
    this.ctx.fillStyle = `rgba(${rgb},0.10)`;
    SUN_FACE.forEach((row, ry) => {
      row.forEach((cell, rx) => {
        if (cell) {
          this.ctx.fillRect(
            Math.round(ox + rx * px),
            Math.round(oy + ry * px),
            px - 1, px - 1
          );
        }
      });
    });
  }

  // ════════════════════════════════════════
  // CLEAR NIGHT  (twinkling stars + moon face)
  // Stars are small squares (2–3 px) scattered
  // across the upper 80% of the screen. Each one
  // fades in and out independently on its own
  // sine phase, so the sky shimmers rather than
  // pulsing in unison. The moon face uses the
  // same pixel-grid technique as the sun.
  // ════════════════════════════════════════
  _initStars() {
    this.p.stars = Array.from({ length: 60 }, () => ({
      x:     Math.floor(Math.random() * this.W),
      y:     Math.floor(Math.random() * this.H * 0.80), // keep stars in upper area
      sz:    Math.random() < 0.65 ? 2 : 3,  // most stars small, a few larger
      phase: Math.random() * Math.PI * 2,    // staggered start so they don't pulse together
      spd:   0.014 + Math.random() * 0.024,  // each star twinkles at its own rate
      base:  0.12 + Math.random() * 0.30,    // baseline brightness before sine modulation
    }));
    this.p.moonBob = 0;
  }

  _drawNight() {
    const rgb = this._rgb(this.color);

    // Advance each star's sine phase and compute its current alpha.
    // The formula keeps alpha in range [base*0.35 … base*1.0] — never fully
    // invisible, never fully at maximum — for a gentle shimmer.
    this.p.stars.forEach(s => {
      s.phase += s.spd;
      const a = s.base * (0.35 + 0.65 * Math.sin(s.phase));
      this.ctx.fillStyle = `rgba(${rgb},${a})`;
      this.ctx.fillRect(s.x, s.y, s.sz, s.sz);
    });

    // Moon face — same pixel-grid approach as the sun, but using MOON_FACE.
    // Slightly slower bob (0.008 vs 0.011) to feel heavier and more distant.
    this.p.moonBob += 0.008;
    const px   = Math.min(7, Math.max(4, Math.floor(this.W / 220)));
    const cols  = MOON_FACE[0].length;
    const rows  = MOON_FACE.length;
    const bob   = Math.sin(this.p.moonBob) * 10;

    const ox = this.W * 0.78 - (cols * px) / 2;
    const oy = this.H * 0.13 + bob - (rows * px) / 2;

    this.ctx.fillStyle = `rgba(${rgb},0.10)`;
    MOON_FACE.forEach((row, ry) => {
      row.forEach((cell, rx) => {
        if (cell) {
          this.ctx.fillRect(
            Math.round(ox + rx * px),
            Math.round(oy + ry * px),
            px - 1, px - 1
          );
        }
      });
    });
  }

  // ════════════════════════════════════════
  // FOG  (slow drifting horizontal bars)
  // 8 wide, semi-transparent rectangles drift
  // left or right at different speeds. Positions
  // and sizes are stored as viewport-relative
  // fractions (0–1) so the bars always span the
  // correct portion of the screen regardless of
  // window size. Each band wraps around when it
  // fully exits one side.
  // ════════════════════════════════════════
  _initFog() {
    this.p.bands = Array.from({ length: 8 }, () => ({
      xRel: Math.random(),                      // starting x as fraction of W
      yRel: 0.04 + Math.random() * 0.88,        // spread across full height
      wRel: 0.35 + Math.random() * 0.55,        // wide enough to always cover the view
      hRel: 0.025 + Math.random() * 0.05,       // thin horizontal slice
      spd:  (Math.random() > 0.5 ? 1 : -1)      // direction: left or right
            * (0.00012 + Math.random() * 0.00018),
      a:    0.035 + Math.random() * 0.05,        // very faint — fog is subtle
    }));
  }

  _drawFog() {
    const rgb = this._rgb(this.color);
    this.p.bands.forEach(b => {
      b.xRel += b.spd;  // advance position each frame

      // Wrap: band that drifts off the right re-enters from the left, and vice versa
      if (b.xRel >  1.4)            b.xRel = -b.wRel;
      if (b.xRel < -b.wRel - 0.4)  b.xRel =  1.4;

      this.ctx.fillStyle = `rgba(${rgb},${b.a})`;
      this.ctx.fillRect(
        Math.round(b.xRel * this.W),
        Math.round(b.yRel * this.H),
        Math.round(b.wRel * this.W),
        Math.round(b.hRel * this.H)
      );
    });
  }

  // ════════════════════════════════════════
  // CLOUDS  (partly cloudy / overcast)
  // Fewer, smaller patches than fog — they sit
  // in the upper half of the screen to avoid
  // obscuring the weather card. Partly cloudy
  // gets 3 faint patches; overcast gets 5 at
  // slightly higher opacity. Both drift right
  // only (no left-movers) for a consistent feel.
  // ════════════════════════════════════════
  _initClouds(n, maxAlpha) {
    this.p.clouds = Array.from({ length: n }, () => ({
      xRel: Math.random(),
      yRel: 0.02 + Math.random() * 0.45,   // upper half only
      wRel: 0.18 + Math.random() * 0.22,
      hRel: 0.03  + Math.random() * 0.045,
      spd:  0.00008 + Math.random() * 0.00012,  // slower than fog
      // Alpha randomised between 40% and 100% of maxAlpha so patches vary
      a:    (maxAlpha * 0.4) + Math.random() * maxAlpha * 0.6,
    }));
  }

  _drawClouds() {
    const rgb = this._rgb(this.color);
    this.p.clouds.forEach(c => {
      c.xRel += c.spd;
      // Wrap to the left edge when a patch fully exits the right
      if (c.xRel > 1.3) c.xRel = -c.wRel;
      this.ctx.fillStyle = `rgba(${rgb},${c.a})`;
      this.ctx.fillRect(
        Math.round(c.xRel * this.W),
        Math.round(c.yRel * this.H),
        Math.round(c.wRel * this.W),
        Math.round(c.hRel * this.H)
      );
    });
  }

  // ════════════════════════════════════════
  // UTIL
  // Converts a 6-digit hex colour string to a
  // comma-separated "r,g,b" string suitable for
  // use inside rgba(). Done manually to avoid
  // creating a temporary DOM element or relying
  // on canvas getImageData just for a colour parse.
  // ════════════════════════════════════════
  _rgb(hex) {
    const h = hex.replace('#', '');
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ].join(',');
  }
}

// ─────────────────────────────────────────────
// SINGLETON
// A single instance is exported as a global so
// app.js can call weatherCanvas.start(theme) and
// weatherCanvas.stop() without needing imports.
// ─────────────────────────────────────────────
const weatherCanvas = new WeatherCanvas();
