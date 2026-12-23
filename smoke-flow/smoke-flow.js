/*
 * <smoke-flow> — two colours of smoke stirred by a slow current, drawn with WebGL.
 * No dependencies, no build step. The pointer drags and swirls the smoke, a click or tap
 * pushes it outward, and scrolling blows it along.
 *
 *   <script src="smoke-flow.js" defer></script>
 *   <smoke-flow></smoke-flow>
 *
 * The element fills whatever box you give it with CSS (it is display:block).
 *
 * Optional attributes:
 *   a="#3f80e4" b="#d95f3b"   the two smoke colours (left and right)
 *   speed="1"                 animation speed multiplier
 *   interactive="false"       turn off pointer / scroll reactions
 */
(() => {
  const TAG = 'smoke-flow';
  const COLORS = { a: '#3f80e4', b: '#d95f3b' };

  const VERT = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';

  // Simulation step: carry last frame's picture along the current, then bleed in a little fresh colour.
  const STEP = `
precision highp float;
uniform sampler2D uPrev;
uniform vec2 uSim, uMouse, uMouseV;   // uMouse: centred, in units of the element height
uniform float uTime, uDt, uMouseK, uAsp, uInit, uPush;
uniform vec3 uRipple, uA, uB;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p){
  float a = .5, s = 0.;
  for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.02 + 13.7; a *= .5; }
  return s / .9375;
}
float pot(vec2 p){
  float t = uTime;
  return fbm(p * 1.3 + vec2(t * .05, -t * .04)) + .35 * fbm(p * 3.1 - vec2(t * .07, t * .03));
}
void main(){
  vec2 uv = gl_FragCoord.xy / uSim;
  vec2 p = (uv - .5) * vec2(uAsp, 1.);

  // The current is the curl of a drifting noise field, so it swirls without piling up.
  float e = .01;
  vec2 v = vec2(pot(p + vec2(0., e)) - pot(p - vec2(0., e)),
                pot(p - vec2(e, 0.)) - pot(p + vec2(e, 0.))) / (2. * e) * .15;
  v.y += uPush;

  vec2 dm = p - uMouse;
  float g = exp(-dot(dm, dm) * 22.) * uMouseK;
  v += uMouseV * g * .9 + vec2(-dm.y, dm.x) * g * 2.5;              // drag and swirl at the pointer

  vec2 dr = p - uRipple.xy;
  float age = uRipple.z;
  float ring = exp(-pow((length(dr) - age * .5) * 8., 2.)) * max(0., 1. - age / 1.5);
  v += normalize(dr + 1e-4) * ring * .8;                            // outward push after a click

  vec3 prev = texture2D(uPrev, uv - v * uDt / vec2(uAsp, 1.)).rgb;

  float side = smoothstep(.3, .7, uv.x + (fbm(p * 1.1 + uTime * .03) - .5) * .9);
  float lum = .15 + 1.35 * smoothstep(.25, .75, fbm(p * 4.5 + vec2(uTime * .06, 4.)));
  vec3 src = mix(uA, uB, side) * lum;
  src = mix(src, vec3(1.), .5 * smoothstep(.6, .82, fbm(p * 8. - vec2(3., uTime * .05))));

  // A slow bleed-in means colour travels a long way before it is replaced, which draws the streaks.
  float k = mix(1. - exp(-uDt * .28), 1., uInit);
  vec3 col = mix(prev, src, k) + (hash(gl_FragCoord.xy + uTime) - .5) / 255.;   // dither keeps slow fades moving
  gl_FragColor = vec4(col, 1.);
}`;

  const SHOW = `
precision highp float;
uniform sampler2D uTex;
uniform vec2 uRes;
void main(){ gl_FragColor = vec4(texture2D(uTex, gl_FragCoord.xy / uRes).rgb, 1.); }`;

  const rgb = (css, fallback) => {
    const c = document.createElement('canvas').getContext('2d');
    c.fillStyle = fallback;
    c.fillStyle = css || fallback;
    c.fillRect(0, 0, 1, 1);
    const d = c.getImageData(0, 0, 1, 1).data;
    return [d[0] / 255, d[1] / 255, d[2] / 255];
  };

  class Fx extends HTMLElement {
    static get observedAttributes() { return [...Object.keys(COLORS), 'speed', 'interactive']; }

    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML =
        '<style>:host{display:block;position:relative;overflow:hidden}' +
        'canvas{display:block;width:100%;height:100%}</style><canvas aria-hidden="true"></canvas>';
      this.canvas = this.shadowRoot.querySelector('canvas');
      this.t = 0; this.last = 0; this.push = 0; this.visible = true; this.fresh = true;
      this.m = { x: 0, y: 0, tx: 0, ty: 0, k: 0, tk: 0, vx: 0, vy: 0 };
      this.rip = { x: 0, y: 0, age: 99 };
      for (const k of ['frame', 'onMove', 'onDown', 'onScroll']) this[k] = this[k].bind(this);
    }

    connectedCallback() {
      this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = null; });
      this.canvas.addEventListener('webglcontextrestored', () => { this.init(); this.resize(); this.start(); });
      if (!this.init()) return;
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(this);
      this.io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; if (this.visible) this.start(); });
      this.io.observe(this);
      // Listen on window so the effect still reacts when it sits behind other content.
      addEventListener('pointermove', this.onMove, { passive: true });
      addEventListener('pointerdown', this.onDown, { passive: true });
      addEventListener('scroll', this.onScroll, { passive: true });
      this.lastY = scrollY;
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

    attributeChangedCallback() {
      if (!this.gl) return;
      this.read();
      this.start();
    }

    get interactive() { return this.getAttribute('interactive') !== 'false' && !this.reduced; }

    read() {
      this.opt = { speed: parseFloat(this.getAttribute('speed')) || 1 };
      for (const k in COLORS) this.opt[k] = rgb(this.getAttribute(k), COLORS[k]);
    }

    init() {
      const gl = this.canvas.getContext('webgl', { alpha: false, antialias: false });
      if (!gl) return false;
      this.gl = gl;
      const program = (frag) => {
        const p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) {
          const s = gl.createShader(type);
          gl.shaderSource(s, src);
          gl.compileShader(s);
          if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
          gl.attachShader(p, s);
        }
        gl.bindAttribLocation(p, 0, 'p');
        gl.linkProgram(p);
        const u = {};
        for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
          const name = gl.getActiveUniform(p, i).name;
          u[name] = gl.getUniformLocation(p, name);
        }
        return { p, u };
      };
      this.stepProg = program(STEP);
      this.showProg = program(SHOW);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      // Two buffers that swap roles each step: read the last picture, write the next.
      this.bufs = [0, 1].map(() => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return { tex, fbo: gl.createFramebuffer() };
      });
      this.read();
      return true;
    }

    resize() {
      const gl = this.gl, w = this.clientWidth, h = this.clientHeight;
      if (!gl || !w || !h) return;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.asp = w / h;
      // The smoke is soft, so it is simulated at a modest size and stretched to fit.
      const s = Math.min(1, 900 / Math.max(w, h));
      this.simW = Math.max(2, Math.round(w * s));
      this.simH = Math.max(2, Math.round(h * s));
      for (const b of this.bufs) {
        gl.bindTexture(gl.TEXTURE_2D, b.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.simW, this.simH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, b.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, b.tex, 0);
      }
      this.fresh = true;
      this.warmUp();
      this.draw();
    }

    // Run the simulation ahead so the first thing on screen already looks like smoke.
    warmUp() {
      if (!this.fresh) return;
      for (let i = 0; i < 120; i++) this.step(1 / 30);
    }

    // Pointer position, centred on the element and measured in element heights (y up).
    locate(e) {
      const r = this.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      return { x: (x - r.width / 2) / r.height, y: (r.height / 2 - y) / r.height,
               inside: x >= 0 && y >= 0 && x <= r.width && y <= r.height };
    }

    onMove(e) {
      if (!this.interactive) return;
      const p = this.locate(e), m = this.m;
      m.tk = p.inside ? 1 : 0;
      if (p.inside) {
        m.tx = p.x; m.ty = p.y;
        if (m.k < 0.01) { m.x = p.x; m.y = p.y; }
      }
      if (e.pointerType === 'touch') { clearTimeout(this.touchOut); this.touchOut = setTimeout(() => (m.tk = 0), 900); }
      this.start();
    }

    onDown(e) {
      if (!this.interactive) return;
      const p = this.locate(e);
      if (!p.inside) return;
      this.rip = { x: p.x, y: p.y, age: 0 };
      this.onMove(e);
    }

    onScroll() {
      if (!this.interactive) return;
      this.push = Math.max(-0.6, Math.min(0.6, this.push + (scrollY - this.lastY) / 900));
      this.lastY = scrollY;
      this.start();
    }

    start() {
      if (!this.gl || this.raf || !this.visible || this.reduced) return;
      this.last = 0;
      this.raf = requestAnimationFrame(this.frame);
    }

    frame(now) {
      this.raf = 0;
      if (!this.gl || !this.visible) return;
      const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016;
      this.last = now;
      const m = this.m, ease = 1 - Math.exp(-dt * 9), px = m.x, py = m.y;
      m.x += (m.tx - m.x) * ease;
      m.y += (m.ty - m.y) * ease;
      m.k += (m.tk - m.k) * (1 - Math.exp(-dt * 4));
      const vx = (m.x - px) / dt, vy = (m.y - py) / dt, len = Math.hypot(vx, vy), cut = len > 4 ? 4 / len : 1;
      m.vx = vx * cut; m.vy = vy * cut;
      this.rip.age += dt;
      this.push *= Math.exp(-dt * 2.5);
      this.step(dt * this.opt.speed);
      this.draw();
      this.raf = requestAnimationFrame(this.frame);
    }

    step(dt) {
      const gl = this.gl;
      if (!gl || !this.simW) return;
      const { p, u } = this.stepProg, [src, dst] = this.bufs, m = this.m, o = this.opt;
      this.t += dt;
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.viewport(0, 0, this.simW, this.simH);
      gl.useProgram(p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform1i(u.uPrev, 0);
      gl.uniform2f(u.uSim, this.simW, this.simH);
      gl.uniform1f(u.uAsp, this.asp);
      gl.uniform1f(u.uTime, this.t + 20);
      gl.uniform1f(u.uDt, dt);
      gl.uniform1f(u.uInit, this.fresh ? 1 : 0);
      gl.uniform1f(u.uPush, this.push);
      gl.uniform2f(u.uMouse, m.x, m.y);
      gl.uniform2f(u.uMouseV, m.vx, m.vy);
      gl.uniform1f(u.uMouseK, m.k);
      gl.uniform3f(u.uRipple, this.rip.x, this.rip.y, this.rip.age);
      gl.uniform3fv(u.uA, o.a);
      gl.uniform3fv(u.uB, o.b);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.bufs.reverse();
      this.fresh = false;
    }

    draw() {
      const gl = this.gl;
      if (!gl || !this.simW) return;
      const { p, u } = this.showProg;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.useProgram(p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.bufs[0].tex);
      gl.uniform1i(u.uTex, 0);
      gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  if (!customElements.get(TAG)) customElements.define(TAG, Fx);
})();
