import { VERTEX, NOISE, CLOUDS, REVEAL, COMPOSITE } from './shaders.js';
import { FOG_EDGE } from './timeline.js';

const NOISE_SIZE = 64;
const GLYPHS = [' ', '·', ':', '-', '=', '+', '/', '{', '}', 'λ', '#'];
const CELL = 13; // css px
const REVEAL_RADIUS = 12; // cells
const MAX_DPR = 2;
const NIGHT_PITCH = 0.2;
const TITLE_LIFT = 0.672; // places the cloud horizon at mid-height of the title
const INTRO_SECONDS = 2.4;
const SETTLE_FRAMES = 40; // frames rendered after a change while motion is paused
const QUALITY = [
  { pixels: 210000, steps: 64 },
  { pixels: 120000, steps: 52 },
  { pixels: 64000, steps: 42 },
  { pixels: 34000, steps: 34 },
];

/** Compiles a full-screen program and exposes its uniforms as setters. */
class Pass {
  constructor(gl, fragment) {
    this.gl = gl;
    this.program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(this.program, shader);
    }
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
      const logs = gl.getAttachedShaders(this.program).map((s) => gl.getShaderInfoLog(s)).join('\n');
      throw new Error(`Sky shader failed: ${gl.getProgramInfoLog(this.program)}\n${logs}`);
    }
    this.locations = new Map();
  }

  location(name) {
    if (!this.locations.has(name)) {
      this.locations.set(name, this.gl.getUniformLocation(this.program, name));
    }
    return this.locations.get(name);
  }

  /** @param {Record<string, number | number[]>} values @param {Record<string, [number, WebGLTexture]>} textures */
  draw(framebuffer, width, height, values, textures) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    Object.entries(textures).forEach(([name, [target, texture]], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(target, texture);
      gl.uniform1i(this.location(name), unit);
    });
    for (const [name, value] of Object.entries(values)) {
      if (typeof value === 'number') gl.uniform1f(this.location(name), value);
      else gl[`uniform${value.length}fv`](this.location(name), value);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

/** Two sets of render targets that swap roles every frame. */
class PingPong {
  constructor(gl, width, height, count, format) {
    this.gl = gl;
    this.width = width;
    this.height = height;
    this.targets = [0, 1].map(() => {
      const textures = Array.from({ length: count }, () => createTexture(gl, width, height, format));
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      textures.forEach((texture, i) => {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0);
      });
      gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { textures, framebuffer };
    });
  }

  get read() { return this.targets[0]; }
  get write() { return this.targets[1]; }
  swap() { this.targets.reverse(); }

  fill(value) {
    const { gl } = this;
    for (const { framebuffer } of this.targets) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.clearColor(value, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  }

  dispose() {
    for (const { textures, framebuffer } of this.targets) {
      textures.forEach((texture) => this.gl.deleteTexture(texture));
      this.gl.deleteFramebuffer(framebuffer);
    }
  }
}

function createTexture(gl, width, height, { internal, type }) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, gl.RGBA, type, null);
  setFilter(gl, gl.TEXTURE_2D, gl.CLAMP_TO_EDGE);
  return texture;
}

function setFilter(gl, target, wrap) {
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, wrap);
  if (target === gl.TEXTURE_3D) gl.texParameteri(target, gl.TEXTURE_WRAP_R, wrap);
}

function bakeNoise(gl) {
  const pass = new Pass(gl, NOISE);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, texture);
  gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGBA8, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  setFilter(gl, gl.TEXTURE_3D, gl.REPEAT);
  const framebuffer = gl.createFramebuffer();
  for (let slice = 0; slice < NOISE_SIZE; slice++) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, 0, slice);
    pass.draw(framebuffer, NOISE_SIZE, NOISE_SIZE, { uSlice: slice, uSize: NOISE_SIZE }, {});
  }
  gl.deleteFramebuffer(framebuffer);
  return texture;
}

function uploadCanvas(gl, texture, canvas) {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  setFilter(gl, gl.TEXTURE_2D, gl.CLAMP_TO_EDGE);
}

function createGlyphAtlas(gl) {
  const size = 40;
  const canvas = document.createElement('canvas');
  canvas.width = size * GLYPHS.length;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, size);
  ctx.fillStyle = '#fff';
  ctx.font = `600 ${size * 0.92}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  GLYPHS.forEach((glyph, i) => ctx.fillText(glyph, (i + 0.5) * size, size * 0.54));
  const texture = gl.createTexture();
  uploadCanvas(gl, texture, canvas);
  return texture;
}

/** Paints the live DOM title into a canvas, glyph by glyph, at exactly the positions the browser chose. */
function paintTitle(element, dpr) {
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const pad = parseFloat(style.fontSize) * 0.2;
  const rect = {
    x: box.left + window.scrollX - pad,
    y: box.top + window.scrollY - pad,
    width: box.width + pad * 2,
    height: box.height + pad * 2,
  };
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(rect.width * dpr);
  canvas.height = Math.ceil(rect.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#fff';
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const ascent = ctx.measureText('O').fontBoundingBoxAscent;

  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    const { data } = walker.currentNode;
    for (let i = 0; i < data.length; i++) {
      if (!data[i].trim()) continue;
      range.setStart(walker.currentNode, i);
      range.setEnd(walker.currentNode, i + 1);
      const glyph = range.getBoundingClientRect();
      ctx.fillText(
        data[i],
        glyph.left + window.scrollX - rect.x,
        glyph.top + window.scrollY - rect.y + ascent,
      );
    }
  }
  return { canvas, rect };
}

/**
 * Real-time sky behind the page.
 * Throws when WebGL2 is unavailable; the CSS fallback stays in place in that case.
 */
export class Sky {
  /**
   * @param {object} options
   * @param {HTMLCanvasElement} options.canvas
   * @param {HTMLElement} options.title element whose text is placed inside the clouds
   * @param {HTMLElement} options.codeArea section in which the pointer exposes the code layer
   * @param {() => object} options.getScene returns the parameters computed by timeline.js
   * @param {boolean} options.paused start without motion
   */
  constructor({ canvas, title, codeArea, getScene, paused }) {
    const gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is not available');
    Object.assign(this, { canvas, gl, title, codeArea, getScene, paused });

    const canRenderFloat = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
    this.colorFormat = canRenderFloat
      ? { internal: gl.RGBA16F, type: gl.HALF_FLOAT }
      : { internal: gl.RGBA8, type: gl.UNSIGNED_BYTE };

    gl.bindVertexArray(gl.createVertexArray());
    this.noise = bakeNoise(gl);
    this.glyphs = createGlyphAtlas(gl);
    this.titleTexture = gl.createTexture();
    this.cloudPass = new Pass(gl, CLOUDS);
    this.revealPass = new Pass(gl, REVEAL);
    this.compositePass = new Pass(gl, COMPOSITE);

    this.quality = matchMedia('(pointer: coarse)').matches ? 2 : 1;
    this.frame = 0;
    this.time = 40;
    this.travel = 0;
    this.look = [0, 0];
    this.lookTarget = [0, 0];
    this.pointer = null;
    this.lastPointer = null;
    this.slowFrames = 0;
    this.settle = SETTLE_FRAMES;
    this.running = true;
    this.tick = this.tick.bind(this);

    this.resize();
    this.reveal.fill(paused ? 0 : 1);
    requestAnimationFrame(this.tick);
  }

  resize() {
    const { gl, canvas } = this;
    this.width = canvas.clientWidth;
    this.height = canvas.clientHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    canvas.width = Math.round(this.width * this.dpr);
    canvas.height = Math.round(this.height * this.dpr);

    this.reveal?.dispose();
    this.reveal = new PingPong(
      gl, Math.ceil(this.width / CELL) + 1, Math.ceil(this.height / CELL) + 1, 1, this.colorFormat,
    );
    this.allocateClouds();
    this.refreshTitle();
  }

  allocateClouds() {
    const { pixels } = QUALITY[this.quality];
    const scale = Math.min(1, Math.sqrt(pixels / (this.width * this.height)));
    this.clouds?.dispose();
    this.clouds = new PingPong(
      this.gl,
      Math.max(2, Math.round(this.width * scale)),
      Math.max(2, Math.round(this.height * scale)),
      2,
      this.colorFormat,
    );
    this.freshHistory = true;
    this.invalidate();
  }

  refreshTitle() {
    const { canvas, rect } = paintTitle(this.title, this.dpr);
    uploadCanvas(this.gl, this.titleTexture, canvas);
    this.titleRect = rect;
    const titleBottom = (this.title.getBoundingClientRect().bottom + window.scrollY) / this.height;
    this.dayPitch = titleBottom - TITLE_LIFT;
    this.codeEnd = this.codeArea.getBoundingClientRect().bottom + window.scrollY;
    this.invalidate();
  }

  /** Keeps rendering for a few frames even while motion is paused. */
  invalidate() {
    this.settle = SETTLE_FRAMES;
  }

  setPaused(paused) {
    this.paused = paused;
    this.invalidate();
  }

  point(x, y) {
    if (this.paused) return;
    this.pointer = [x / CELL, y / CELL];
    this.lookTarget = [(x / this.width - 0.5) * 0.07, (0.5 - y / this.height) * 0.04];
  }

  releasePointer() {
    this.pointer = null;
    this.lastPointer = null;
  }

  stop() {
    this.running = false;
  }

  tick(now) {
    if (!this.running) return;
    requestAnimationFrame(this.tick);
    const elapsed = this.previous ? (now - this.previous) / 1000 : 1 / 60;
    this.previous = now;
    if (this.paused && this.settle <= 0) return;
    this.settle--;
    this.adaptQuality(elapsed);
    this.render(Math.min(elapsed, 0.05));
  }

  /** Steps the cloud resolution down when the device cannot keep up. */
  adaptQuality(elapsed) {
    if (this.frame < 45 || elapsed > 0.25) return;
    this.slowFrames = elapsed > 0.021 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 0.5);
    if (this.slowFrames > 30 && this.quality < QUALITY.length - 1) {
      this.quality++;
      this.slowFrames = 0;
      this.allocateClouds();
    }
  }

  render(dt) {
    const { gl } = this;
    const scene = this.getScene();
    const ease = 1 - Math.exp(-dt * 7);
    this.frame++;
    if (!this.paused) this.time += dt;

    const jump = this.night !== undefined && Math.abs(scene.night - this.night) > 0.3;
    this.night = scene.night;
    const deckBefore = this.deck ?? scene.deck;
    this.deck = scene.night > 0.02 && scene.night < 0.98 ? scene.deck : deckBefore + (scene.deck - deckBefore) * ease;
    this.travel += this.paused ? 0 : dt * 0.16;
    const travel = this.travel + window.scrollY / this.height * 0.9;
    const moved = Math.abs(this.deck - deckBefore) * 30 + Math.abs(travel - (this.lastTravel ?? travel)) * 12;
    this.lastTravel = travel;
    this.look = this.look.map((v, i) => v + (this.lookTarget[i] - v) * (1 - Math.exp(-dt * 2.5)));

    if (scene.covered) {
      this.freshHistory = true;
    } else {
      const blend = this.freshHistory || jump ? 1 : Math.min(0.5, 0.09 + moved * 0.5);
      this.freshHistory = false;
      const { read, write, width, height } = this.clouds;
      this.cloudPass.draw(write.framebuffer, width, height, {
        uRes: [width, height],
        uLook: this.look,
        uTime: this.time,
        uFrame: this.frame % 1024,
        uDeck: this.deck,
        uPitch: scene.night > 0.5 ? NIGHT_PITCH : this.dayPitch,
        uTravel: travel,
        uNight: scene.night,
        uAurora: scene.aurora,
        uBlend: blend,
        uSteps: QUALITY[this.quality].steps,
      }, {
        uNoise: [gl.TEXTURE_3D, this.noise],
        uPrevFront: [gl.TEXTURE_2D, read.textures[0]],
        uPrevBack: [gl.TEXTURE_2D, read.textures[1]],
      });
      this.clouds.swap();
    }

    this.renderReveal(dt);

    this.compositePass.draw(null, this.canvas.width, this.canvas.height, {
      uSize: [this.width, this.height],
      uTitleRect: [
        this.titleRect.x, this.titleRect.y - window.scrollY, this.titleRect.width, this.titleRect.height,
      ],
      uDpr: this.dpr,
      uTime: this.time,
      uCell: CELL,
      uGlyphCount: GLYPHS.length,
      uCodeEnd: this.codeEnd - window.scrollY,
      uFogIn: scene.fogIn,
      uFogOut: scene.fogOut,
      uNightLine: scene.nightLine,
      uFogEdge: FOG_EDGE,
    }, {
      uNoise: [gl.TEXTURE_3D, this.noise],
      uFront: [gl.TEXTURE_2D, this.clouds.read.textures[0]],
      uBack: [gl.TEXTURE_2D, this.clouds.read.textures[1]],
      uTitle: [gl.TEXTURE_2D, this.titleTexture],
      uGlyphs: [gl.TEXTURE_2D, this.glyphs],
      uReveal: [gl.TEXTURE_2D, this.reveal.read.textures[0]],
    });
  }

  renderReveal(dt) {
    const { gl, reveal } = this;
    const to = this.pointer ?? [-999, -999];
    const from = this.lastPointer ?? to;
    this.lastPointer = this.pointer;
    this.revealPass.draw(reveal.write.framebuffer, reveal.width, reveal.height, {
      uFrom: from,
      uTo: to,
      uRadius: REVEAL_RADIUS,
      uStrength: this.pointer ? 1 : 0,
      uDecay: dt / INTRO_SECONDS,
    }, { uPrev: [gl.TEXTURE_2D, reveal.read.textures[0]] });
    reveal.swap();
  }
}
