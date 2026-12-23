/*
 * <glyph-field> — a flowing field of ASCII glyphs, drawn with WebGL.
 * No dependencies, no build step. Reacts to pointer, clicks/taps, scroll and resize.
 *
 *   <script src="glyph-field.js" defer></script>
 *   <glyph-field></glyph-field>
 *
 * The element fills whatever box you give it with CSS (it is display:block).
 *
 * Optional attributes:
 *   color="#2fd36b"        main glyph colour
 *   glow="#e9fff0"         colour of the brightest glyphs
 *   background="#000"      background colour
 *   glyphs=" -=+o*#%@"     characters from darkest to brightest (first is usually a space)
 *   cell="auto"            glyph cell size in CSS px ("auto" scales with element width)
 *   speed="1"              animation speed multiplier
 *   scale="1"              size of the flowing shapes (bigger = larger blobs)
 *   interactive="false"    turn off pointer / scroll reactions
 */
(() => {
  const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;

  // Pass 1: one pixel per glyph cell. Writes the field brightness (0..1) into the red channel.
  const FIELD = `
precision highp float;
uniform vec2 uRes;      // canvas size, device px
uniform float uCell;    // cell size, device px
uniform float uTime, uScale, uScroll, uMouseK;
uniform vec2 uMouse;    // device px, origin bottom-left
uniform vec3 uRipple;   // xy = origin (device px), z = age in seconds

float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise(vec3 x){
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3. - 2. * f);
  return mix(
    mix(mix(hash(i),               hash(i + vec3(1,0,0)), f.x),
        mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
        mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){
  float a = .5, s = 0.;
  for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= .5; }
  return s / .9375;
}
void main(){
  vec2 px = gl_FragCoord.xy * uCell;
  vec2 p = px / uRes.y * 2.4 / uScale;
  p.y += uScroll;

  vec2 dm = (px - uMouse) / uRes.y;
  float glow = exp(-dot(dm, dm) * 16.) * uMouseK;
  p += dm / (length(dm) + .02) * glow * .12;          // the flow bends around the pointer

  float t = uTime;
  vec2 q = vec2(fbm(vec3(p, t * .11)), fbm(vec3(p + 5.2, t * .11 + 1.7)));
  float n = fbm(vec3(p + 1.7 * q, t * .07));
  float v = smoothstep(.3, .72, n);

  v += glow * .5;

  vec2 dr = (px - uRipple.xy) / uRes.y;
  float age = uRipple.z;
  float ring = exp(-pow((length(dr) - age * .7) * 12., 2.)) * max(0., 1. - age / 1.6);
  v += ring * .6;

  // Brightness variation, independent of which glyph is chosen:
  // g = broad slow-drifting light and dim regions, b = per-glyph flicker.
  float shade = smoothstep(.25, .75, fbm(vec3(p * .6 + 11.3, t * .05)));
  float ft = t * 1.5;
  vec2 id = floor(gl_FragCoord.xy);
  float tw = mix(hash(vec3(id, floor(ft))), hash(vec3(id, floor(ft) + 1.)), smoothstep(0., 1., fract(ft)));

  gl_FragColor = vec4(clamp(v, 0., 1.), shade, tw, 1.);
}`;

  // Pass 2: full resolution. Picks a glyph per cell from the atlas and colours it.
  const GLYPH = `
precision highp float;
uniform sampler2D uField, uAtlas;
uniform vec2 uGrid;     // columns, rows
uniform float uCell, uCount;
uniform vec3 uColor, uGlow, uBg;
void main(){
  vec2 cell = floor(gl_FragCoord.xy / uCell);
  vec2 uv = fract(gl_FragCoord.xy / uCell);
  vec3 f = texture2D(uField, (cell + .5) / uGrid).rgb;
  float v = f.r;
  float lv = min(floor(v * uCount), uCount - 1.);
  float a = texture2D(uAtlas, vec2((lv + uv.x) / uCount, uv.y)).a;
  float b = mix(.16, 1.1, pow(v, 1.1));          // smooth ramp, so one glyph level spans several shades
  b *= mix(.45, 1.6, f.g) * mix(.7, 1.25, f.b);  // regional light/dim, then per-glyph flicker
  vec3 c = mix(uColor * b, uGlow * min(b, 1.15), smoothstep(.74, .96, v));
  gl_FragColor = vec4(mix(uBg, c, a), 1.);
}`;

  const parseColor = (css, fallback) => {
    const c = document.createElement('canvas').getContext('2d');
    c.fillStyle = fallback;
    c.fillStyle = css || fallback;
    c.fillRect(0, 0, 1, 1);
    const d = c.getImageData(0, 0, 1, 1).data;
    return [d[0] / 255, d[1] / 255, d[2] / 255];
  };

  class GlyphField extends HTMLElement {
    static get observedAttributes() {
      return ['color', 'glow', 'background', 'glyphs', 'cell', 'speed', 'scale', 'interactive'];
    }

    constructor() {
      super();
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML =
        '<style>:host{display:block;position:relative;overflow:hidden;background:#000}' +
        'canvas{display:block;width:100%;height:100%}</style><canvas aria-hidden="true"></canvas>';
      this.canvas = root.querySelector('canvas');
      this.t = 0;
      this.last = 0;
      this.mouse = { x: 0, y: 0, tx: 0, ty: 0, k: 0, tk: 0 };
      this.ripple = { x: 0, y: 0, age: 99 };
      this.scroll = 0;
      this.boost = 0;
      this.visible = true;
      this.frame = this.frame.bind(this);
      this.onMove = this.onMove.bind(this);
      this.onDown = this.onDown.bind(this);
      this.onScroll = this.onScroll.bind(this);
    }

    connectedCallback() {
      this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = null; });
      this.canvas.addEventListener('webglcontextrestored', () => { this.init(); this.resize(); });
      if (!this.init()) return;

      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(this);
      this.io = new IntersectionObserver(([e]) => {
        this.visible = e.isIntersecting;
        if (this.visible) this.start();
      });
      this.io.observe(this);

      // Listen on window so the field still reacts when it sits behind other content.
      addEventListener('pointermove', this.onMove, { passive: true });
      addEventListener('pointerdown', this.onDown, { passive: true });
      addEventListener('scroll', this.onScroll, { passive: true });
      this.lastScrollY = scrollY;
      this.resize();
      this.start();
    }

    disconnectedCallback() {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.ro && this.ro.disconnect();
      this.io && this.io.disconnect();
      removeEventListener('pointermove', this.onMove);
      removeEventListener('pointerdown', this.onDown);
      removeEventListener('scroll', this.onScroll);
    }

    attributeChangedCallback(name) {
      if (!this.gl) return;
      if (name === 'glyphs') this.buildAtlas();
      if (name === 'cell') this.resize();
      this.readOptions();
      this.start();
    }

    get interactive() { return this.getAttribute('interactive') !== 'false' && !this.reduced; }

    readOptions() {
      this.color = parseColor(this.getAttribute('color'), '#2fd36b');
      this.glow = parseColor(this.getAttribute('glow'), '#e9fff0');
      this.bg = parseColor(this.getAttribute('background'), '#000');
      this.speed = parseFloat(this.getAttribute('speed')) || 1;
      this.scale = parseFloat(this.getAttribute('scale')) || 1;
    }

    init() {
      const gl = this.canvas.getContext('webgl', { alpha: false, antialias: false });
      if (!gl) return false;
      this.gl = gl;
      const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const program = (frag) => {
        const p = gl.createProgram();
        gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
        gl.attachShader(p, compile(gl.FRAGMENT_SHADER, frag));
        gl.bindAttribLocation(p, 0, 'p');
        gl.linkProgram(p);
        const u = {};
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) {
          const name = gl.getActiveUniform(p, i).name;
          u[name] = gl.getUniformLocation(p, name);
        }
        return { p, u };
      };
      this.fieldProg = program(FIELD);
      this.glyphProg = program(GLYPH);

      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const tex = (filter) => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
      };
      this.fieldTex = tex(gl.NEAREST);
      this.atlasTex = tex(gl.LINEAR);
      this.fbo = gl.createFramebuffer();
      this.readOptions();
      this.buildAtlas();
      return true;
    }

    buildAtlas() {
      const gl = this.gl;
      const chars = Array.from(this.getAttribute('glyphs') || ' -=+o*#%@');
      const S = 64;
      const c = document.createElement('canvas');
      c.width = S * chars.length;
      c.height = S;
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.font = `700 ${S * 0.8}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      chars.forEach((ch, i) => g.fillText(ch, S * (i + 0.5), S * 0.54));
      this.count = chars.length;
      gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    }

    resize() {
      const gl = this.gl;
      if (!gl) return;
      const w = this.clientWidth, h = this.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const attr = parseFloat(this.getAttribute('cell'));
      const cssCell = attr > 0 ? attr : Math.max(9, Math.min(16, w / 100));
      this.dpr = dpr;
      this.cell = Math.max(4, Math.round(cssCell * dpr));
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.cols = Math.ceil(this.canvas.width / this.cell);
      this.rows = Math.ceil(this.canvas.height / this.cell);
      gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.cols, this.rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fieldTex, 0);
      if (this.reduced || !this.raf) this.draw();
    }

    onMove(e) {
      if (!this.interactive) return;
      const r = this.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const inside = x >= 0 && y >= 0 && x <= r.width && y <= r.height;
      this.mouse.tk = inside ? 1 : 0;
      if (inside) {
        this.mouse.tx = x * this.dpr;
        this.mouse.ty = (r.height - y) * this.dpr;
        if (this.mouse.k < 0.01) { this.mouse.x = this.mouse.tx; this.mouse.y = this.mouse.ty; }
      }
      if (e.pointerType === 'touch') { clearTimeout(this.touchOut); this.touchOut = setTimeout(() => (this.mouse.tk = 0), 900); }
      this.start();
    }

    onDown(e) {
      if (!this.interactive) return;
      const r = this.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (x < 0 || y < 0 || x > r.width || y > r.height) return;
      this.ripple = { x: x * this.dpr, y: (r.height - y) * this.dpr, age: 0 };
      this.onMove(e);
    }

    onScroll() {
      if (!this.interactive) return;
      this.boost = Math.min(3, this.boost + Math.abs(scrollY - this.lastScrollY) / 250);
      this.lastScrollY = scrollY;
      this.start();
    }

    start() {
      if (!this.gl || this.raf || !this.visible) return;
      if (this.reduced) { this.draw(); return; }
      this.last = 0;
      this.raf = requestAnimationFrame(this.frame);
    }

    frame(now) {
      this.raf = 0;
      if (!this.gl || !this.visible) return;
      const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016;
      this.last = now;
      const m = this.mouse;
      const ease = 1 - Math.exp(-dt * 9);
      m.x += (m.tx - m.x) * ease;
      m.y += (m.ty - m.y) * ease;
      m.k += (m.tk - m.k) * (1 - Math.exp(-dt * 4));
      this.ripple.age += dt;
      this.boost *= Math.exp(-dt * 3);
      const target = this.interactive ? (scrollY / Math.max(1, innerHeight)) * 0.45 : 0;
      this.scroll += (target - this.scroll) * (1 - Math.exp(-dt * 6));
      this.t += dt * this.speed * (1 + this.boost);
      this.draw();
      this.raf = requestAnimationFrame(this.frame);
    }

    draw() {
      const gl = this.gl;
      if (!gl || !this.cols) return;
      const f = this.fieldProg, g = this.glyphProg;
      const W = this.canvas.width, H = this.canvas.height;

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.viewport(0, 0, this.cols, this.rows);
      gl.useProgram(f.p);
      gl.uniform2f(f.u.uRes, W, H);
      gl.uniform1f(f.u.uCell, this.cell);
      gl.uniform1f(f.u.uTime, this.t + 40);
      gl.uniform1f(f.u.uScale, this.scale);
      gl.uniform1f(f.u.uScroll, this.scroll);
      gl.uniform1f(f.u.uMouseK, this.mouse.k);
      gl.uniform2f(f.u.uMouse, this.mouse.x, this.mouse.y);
      gl.uniform3f(f.u.uRipple, this.ripple.x, this.ripple.y, this.ripple.age);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.useProgram(g.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
      gl.uniform1i(g.u.uField, 0);
      gl.uniform1i(g.u.uAtlas, 1);
      gl.uniform2f(g.u.uGrid, this.cols, this.rows);
      gl.uniform1f(g.u.uCell, this.cell);
      gl.uniform1f(g.u.uCount, this.count);
      gl.uniform3fv(g.u.uColor, this.color);
      gl.uniform3fv(g.u.uGlow, this.glow);
      gl.uniform3fv(g.u.uBg, this.bg);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  if (!customElements.get('glyph-field')) customElements.define('glyph-field', GlyphField);
})();
