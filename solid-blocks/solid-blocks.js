/*
 * <solid-blocks> — a field of stepped blocks rising and falling in waves, drawn with WebGL.
 * No dependencies, no build step. Reacts to pointer, clicks/taps, scroll and resize.
 *
 *   <script src="solid-blocks.js" defer></script>
 *   <solid-blocks></solid-blocks>
 *
 * The element fills whatever box you give it with CSS (it is display:block).
 *
 * Optional attributes:
 *   low="#04104a" mid="#2452ea" high="#eef1f8"   colours of the lowest, middle and tallest blocks
 *   density="12"          how many blocks fit across the height (bigger = smaller blocks)
 *   height="3"            how tall the tallest blocks are
 *   speed="1"             animation speed multiplier
 *   interactive="false"   turn off pointer / scroll reactions
 */
(() => {
  const TAG = 'solid-blocks';
  const COLORS = { low: '#04104a', mid: '#2452ea', high: '#eef1f8' };
  const NUMS = { speed: 1, density: 12, height: 3 };

  const VERT = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';

  // Each pixel casts a ray through a grid of square columns and shades the first face it hits.
  const FRAG = `
precision highp float;
uniform vec2 uRes, uMouse;         // uMouse: centred, in units of the element height
uniform float uTime, uScroll, uMouseK, uDensity, uHeight;
uniform vec3 uRipple;              // xy like uMouse, z = age in seconds
uniform vec3 uLow, uMid, uHigh;
const float STEPS = 14.;
vec3 D, R, U;                      // view direction, screen right, screen up
vec2 mw, rw;                       // pointer and ripple positions on the ground

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
vec3 origin(vec2 uv){ return (R * uv.x + U * uv.y) * uDensity - D * 50.; }
vec2 ground(vec2 uv){ vec3 o = origin(uv); return (o + D * ((uHeight * .5 - o.y) / D.y)).xz; }

float field(vec2 c){
  vec2 p = (c + vec2(uScroll, -uScroll) * 9.) * .09;
  float t = uTime;
  float f = .5 + .5 * sin(p.x * 2.3 + t * .6 + 1.4 * sin(p.y * 1.6 - t * .35))
                    * cos(p.y * 2. - t * .45 + .8 * sin(p.x * 1.1 + t * .2));
  f = mix(f, noise(p * 1.4 + t * .12), .3);
  f = smoothstep(.14, .86, f);                                     // deeper valleys, brighter peaks
  vec2 dm = c - mw;
  f += exp(-dot(dm, dm) * .035) * .4 * uMouseK;                    // blocks rise under the pointer
  float age = uRipple.z;
  f += exp(-pow((length(c - rw) - age * 12.) * .45, 2.)) * .45 * max(0., 1. - age / 1.8);
  return clamp(f, 0., 1.);
}
float blockHeight(vec2 cell){ return floor(field(cell + .5) * STEPS) / STEPS * uHeight; }

void main(){
  D = normalize(vec3(-.55, -.62, -.56));
  R = normalize(cross(D, vec3(0., 1., 0.)));
  U = cross(R, D);
  mw = ground(uMouse);
  rw = ground(uRipple.xy);

  vec2 uv = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  vec3 o = origin(uv);
  vec3 p = o + D * ((uHeight - o.y) / D.y);          // where the ray enters the layer of blocks
  vec2 cell = floor(p.xz);
  vec2 stp = sign(D.xz);
  vec2 inv = 1. / abs(D.xz);
  vec2 side = ((cell + .5 + .5 * stp) - p.xz) / D.xz; // distance to the next cell wall on each axis
  vec3 n = vec3(0., 1., 0.);
  float tc = 0., h = 0.;
  for (int i = 0; i < 40; i++) {
    h = blockHeight(cell);
    if (p.y + D.y * tc <= h) break;                   // entered through a wall: side face
    float tOut = min(side.x, side.y);
    if (p.y + D.y * tOut <= h) { tc = (h - p.y) / D.y; n = vec3(0., 1., 0.); break; }  // top face
    if (side.x < side.y) { tc = side.x; side.x += inv.x; cell.x += stp.x; n = vec3(-stp.x, 0., 0.); }
    else                 { tc = side.y; side.y += inv.y; cell.y += stp.y; n = vec3(0., 0., -stp.y); }
  }
  vec3 q = p + D * tc;

  float f = h / uHeight;
  vec3 col = mix(uLow, uMid, smoothstep(0., .5, f));
  col = mix(col, uHigh, smoothstep(.5, 1., f));
  if (n.y > .5) {
    vec2 e = abs(fract(q.xz) - .5);
    col *= mix(.6, 1., smoothstep(.5, .46, max(e.x, e.y)));  // darker seam around each block top
  } else {
    col *= abs(n.x) > .5 ? .62 : .4;                         // the two visible side faces
  }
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
    }

    init() {
      const gl = this.canvas.getContext('webgl', { alpha: false, antialias: false });
      if (!gl) return false;
      this.gl = gl;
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
