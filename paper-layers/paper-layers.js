/*
 * <paper-layers> — slowly shifting stacked paper cut-outs with soft shadows, drawn with WebGL.
 * No dependencies, no build step. Reacts to pointer, clicks/taps, scroll and resize.
 *
 *   <script src="paper-layers.js" defer></script>
 *   <paper-layers></paper-layers>
 *
 * The element fills whatever box you give it with CSS (it is display:block).
 *
 * Optional attributes:
 *   light="#f4e4c4" mid="#d8603a" dark="#1c0911"   colours of the top, middle and bottom sheets
 *   layers="9"            number of paper sheets
 *   scale="1"             size of the shapes (bigger = larger shapes)
 *   speed="1"             animation speed multiplier
 *   interactive="false"   turn off pointer / scroll reactions
 */
(() => {
  const TAG = 'paper-layers';
  const COLORS = { light: '#f4e4c4', mid: '#d8603a', dark: '#1c0911' };
  const NUMS = { speed: 1, layers: 9, scale: 1 };

  const VERT = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';

  // A smooth height field is cut into flat bands; each band is a sheet that shades the one below.
  const FRAG = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
uniform vec2 uRes, uMouse;         // uMouse: centred, in units of the element height
uniform float uTime, uScroll, uMouseK, uLayers, uScale;
uniform vec3 uRipple;              // xy like uMouse, z = age in seconds
uniform vec3 uLight, uMid, uDark;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Height in sheets, 0 .. uLayers.
float field(vec2 p){
  float t = uTime * .06;
  vec2 q = p * 1.5 / uScale + vec2(3., uScroll * .8);
  vec2 w = vec2(noise(q * .9 + vec2(t, 3.1)), noise(q * .9 + vec2(7.3, -t)));
  float f = noise(q * .75 + 1.6 * w + vec2(-t * .6, t * .4)) * .78 + noise(q * 1.9 + w + t) * .22;
  f = (f - .2) / .6;
  vec2 dm = p - uMouse;
  f += exp(-dot(dm, dm) * 14.) * .17 * uMouseK;                    // sheets lift under the pointer
  float age = uRipple.z;
  f += exp(-pow((length(p - uRipple.xy) - age * .6) * 9., 2.)) * .13 * max(0., 1. - age / 1.8);
  return clamp(f, 0., .999) * uLayers;
}
vec3 sheet(float b){
  float x = clamp(b / (uLayers - 1.), 0., 1.);
  vec3 c = mix(uDark, uMid, smoothstep(0., .55, x));
  return mix(c, uLight, smoothstep(.5, 1., x));
}
void main(){
  vec2 p = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  float x = field(p);
  float b = floor(x);
#ifdef GL_OES_standard_derivatives
  float w = fwidth(x) * 1.5;
#else
  float w = .03;
#endif
  vec3 col = mix(sheet(b - 1.), sheet(b), smoothstep(0., w, fract(x)));   // smooth cut edge

  // Shadow: look towards the light; any taller sheet there shades this one.
  vec2 L = normalize(vec2(.45, .9));
  float sh = .5 * smoothstep(0., .25, field(p + L * .012) - (b + 1.))
           + .3 * smoothstep(0., .25, field(p + L * .03)  - (b + 1.))
           + .2 * smoothstep(0., .25, field(p + L * .06)  - (b + 1.));
  col *= 1. - .6 * sh;
  col += .05 * smoothstep(0., .3, b - field(p - L * .004));               // lit rim on the cut edge

  // Paper grain.
  col += (hash(gl_FragCoord.xy) - .5) * .035 + (noise(gl_FragCoord.xy * .35) - .5) * .03;
  gl_FragColor = vec4(col, 1.);
}`;

  const cap = (s) => 'u' + s[0].toUpperCase() + s.slice(1);
  const rgb = (css, fallback) => {
    const c = document.createElement('canvas').getContext('2d');
    c.fillStyle = fallback;
    c.fillStyle = css || fallback;
    c.fillRect(0, 0, 1, 1);
    const d = c.getImageData(0, 0, 1, 1).data;
    return [d[0] / 255, d[1] / 255, d[2] / 255];
  };

  class Fx extends HTMLElement {
    static get observedAttributes() { return [...Object.keys(COLORS), ...Object.keys(NUMS), 'interactive']; }

    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML =
        '<style>:host{display:block;position:relative;overflow:hidden}' +
        'canvas{display:block;width:100%;height:100%}</style><canvas aria-hidden="true"></canvas>';
      this.canvas = this.shadowRoot.querySelector('canvas');
      this.t = 0; this.last = 0; this.boost = 0; this.scroll = 0; this.visible = true;
      this.m = { x: 0, y: 0, tx: 0, ty: 0, k: 0, tk: 0 };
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
      if (this.reduced) this.draw(); else this.start();
    }

    get interactive() { return this.getAttribute('interactive') !== 'false' && !this.reduced; }

    read() {
      this.opt = {};
      for (const k in COLORS) this.opt[k] = rgb(this.getAttribute(k), COLORS[k]);
      for (const k in NUMS) this.opt[k] = parseFloat(this.getAttribute(k)) || NUMS[k];
      this.opt.layers = Math.max(2, Math.round(this.opt.layers));
    }

    init() {
      const gl = this.canvas.getContext('webgl', { alpha: false, antialias: false });
      if (!gl) return false;
      this.gl = gl;
      gl.getExtension('OES_standard_derivatives');
      const prog = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(prog, s);
      }
      gl.bindAttribLocation(prog, 0, 'p');
      gl.linkProgram(prog);
      gl.useProgram(prog);
      this.u = {};
      for (let i = 0; i < gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS); i++) {
        const name = gl.getActiveUniform(prog, i).name;
        this.u[name] = gl.getUniformLocation(prog, name);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      this.read();
      return true;
    }

    resize() {
      const w = this.clientWidth, h = this.clientHeight;
      if (!this.gl || !w || !h) return;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      if (this.reduced || !this.raf) this.draw();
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
      this.boost = Math.min(3, this.boost + Math.abs(scrollY - this.lastY) / 250);
      this.lastY = scrollY;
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
      const m = this.m, ease = 1 - Math.exp(-dt * 9);
      m.x += (m.tx - m.x) * ease;
      m.y += (m.ty - m.y) * ease;
      m.k += (m.tk - m.k) * (1 - Math.exp(-dt * 4));
      this.rip.age += dt;
      this.boost *= Math.exp(-dt * 3);
      const target = this.interactive ? scrollY / Math.max(1, innerHeight) : 0;
      this.scroll += (target - this.scroll) * (1 - Math.exp(-dt * 6));
      this.t += dt * this.opt.speed * (1 + this.boost);
      this.draw();
      this.raf = requestAnimationFrame(this.frame);
    }

    draw() {
      const gl = this.gl, u = this.u, o = this.opt, m = this.m;
      if (!gl || !this.canvas.width) return;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
      gl.uniform1f(u.uTime, this.t + 20);
      gl.uniform1f(u.uScroll, this.scroll);
      gl.uniform2f(u.uMouse, m.x, m.y);
      gl.uniform1f(u.uMouseK, m.k);
      gl.uniform3f(u.uRipple, this.rip.x, this.rip.y, this.rip.age);
      for (const k in COLORS) gl.uniform3fv(u[cap(k)] || null, o[k]);
      for (const k in NUMS) gl.uniform1f(u[cap(k)] || null, o[k]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  if (!customElements.get(TAG)) customElements.define(TAG, Fx);
})();
