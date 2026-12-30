// Draws the map on the graphics card. Every page is one rectangle in a single
// draw call and moves without any work from React, so thousands stay smooth.
// Nothing is drawn while nothing is moving.

export const DEPTH = 2600;
/** Where the camera is: a screen point, the world point under it, zoom and angle. */
export type Cam = { ox: number; oy: number; cx: number; cy: number; lz: number; tilt: number; spin: number };
const KEYS = ["ox", "oy", "cx", "cy", "lz", "tilt", "spin"] as const;
export const calmly = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const rad = Math.PI / 180, ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 4);

/** One spring moves everything, so a new destination bends the path instead of restarting it. */
export class Camera {
  now: Cam = { ox: 0, oy: 0, cx: 0, cy: 0, lz: Math.log(0.3), tilt: 0, spin: 0 };
  to: Cam = { ...this.now };
  private v: Cam = { ox: 0, oy: 0, cx: 0, cy: 0, lz: 0, tilt: 0, spin: 0 };
  private k = 70;
  drift: ((t: number) => void) | null = null;
  constructor(private wake: () => void) {}
  go(c: Partial<Cam>, speed = 70) { this.k = speed; if (calmly()) return this.jump(c); Object.assign(this.to, c); this.wake(); }
  jump(c: Partial<Cam>) { Object.assign(this.to, c); Object.assign(this.now, c); for (const q of Object.keys(c) as (keyof Cam)[]) this.v[q] = 0; this.wake(); }
  /** Returns whether it's still moving. */
  step(dt: number, t: number) {
    this.drift?.(t);
    const { now: n, to: g, v, k } = this, d = 2 * Math.sqrt(k), h = dt / 2;
    for (let i = 0; i < 2; i++) for (const q of KEYS) { v[q] += (k * (g[q] - n[q]) - d * v[q]) * h; n[q] += v[q] * h; }
    const z = Math.exp(n.lz);
    for (const q of KEYS) { const s = q === "cx" || q === "cy" ? z : q === "lz" ? 400 : q === "tilt" || q === "spin" ? 6 : 1; if (Math.abs(g[q] - n[q]) * s > 0.1 || Math.abs(v[q]) * s > 0.5) return true; }
    Object.assign(n, g); for (const q of KEYS) v[q] = 0;
    return !!this.drift;
  }
  /** World to screen. */
  at(x: number, y: number, h = 0): [number, number, number] {
    const c = this.now, z = Math.exp(c.lz), s = c.spin * rad, t = c.tilt * rad, a = x - c.cx, b = y - c.cy;
    const x1 = a * Math.cos(s) - b * Math.sin(s), y1 = a * Math.sin(s) + b * Math.cos(s), w = 1 - (z * (y1 * Math.sin(t) + h * Math.cos(t))) / DEPTH;
    return [c.ox + (z * x1) / w, c.oy + (z * (y1 * Math.cos(t) - h * Math.sin(t))) / w, w];
  }
  /** Screen to world, on the sheet at height h. */
  under(sx: number, sy: number, h = 0): [number, number] {
    const c = this.now, z = Math.exp(c.lz), s = c.spin * rad, t = c.tilt * rad, X = sx - c.ox, Y = sy - c.oy;
    const y1 = (Y - (Y * z * h * Math.cos(t)) / DEPTH + z * h * Math.sin(t)) / (z * (Math.cos(t) + (Y * Math.sin(t)) / DEPTH));
    const w = 1 - (z * (y1 * Math.sin(t) + h * Math.cos(t))) / DEPTH, x1 = (X * w) / z;
    return [c.cx + x1 * Math.cos(s) + y1 * Math.sin(s), c.cy - x1 * Math.sin(s) + y1 * Math.cos(s)];
  }
}

export type Rgb = [number, number, number];
export interface Tile { u: string; x: number; y: number; z: number; gone: boolean }
export interface Look { dim: number; glow: Rgb | null; tint: Rgb | null; sel: boolean }
export interface Sheet { x: number; y: number; w: number; h: number; z: number }
export interface Line { a: [number, number, number]; b: [number, number, number]; wait: number; for: number; width: number; glow: number; alpha: number }
export interface Skin { sheet: Rgb; ink: [number, number, number, number]; line: [number, number, number, number]; pick: Rgb; bad: Rgb; plane: [number, number, number, number]; edge: [number, number, number, number] }

const CAM = `uniform vec2 uView; uniform vec4 uCam; uniform vec4 uRot; uniform float uZoom; uniform float uNow;
const float D=${DEPTH}.;
vec3 seen(vec3 p){ vec2 q=p.xy-uCam.zw; float x=q.x*uRot.x-q.y*uRot.y, y=q.x*uRot.y+q.y*uRot.x; return vec3(x, y*uRot.z-p.z*uRot.w, y*uRot.w+p.z*uRot.z)*uZoom; }
vec4 place(vec3 p){ vec3 v=seen(p); float w=max(.02,1.-v.z/D); vec2 s=uCam.xy*w+v.xy; return vec4(s.x/uView.x*2.-w, w-s.y/uView.y*2., 0., w); }
float ease(float x){ return 1.-pow(1.-clamp(x,0.,1.),4.); }`;

const TILE_V = `#version 300 es
precision highp float; ${CAM}
layout(location=0) in vec2 aQ; layout(location=1) in vec4 aFrom; layout(location=2) in vec4 aTo; layout(location=3) in vec4 aPic; layout(location=4) in vec4 aDim; layout(location=5) in vec4 aGlow; layout(location=6) in vec4 aMore;
uniform vec2 uSize; uniform float uLift; uniform float uCalm;
out vec2 q; flat out vec4 pic; flat out vec4 glow; flat out vec4 more; out float dim; out float flash; flat out float gone;
void main(){
  vec3 at=mix(aFrom.xyz,aTo.xyz,ease((uNow-aFrom.w)/max(.001,aTo.w)));
  float in_=uCalm>.5?1.:ease((uNow-aPic.y)/.95), away=1.-in_;
  float m=min(uSize.x*.34, 46./uZoom)*step(.01,aGlow.a+aMore.x+uLift+step(uNow-aPic.z,1.1)) + 2.5/uZoom;
  q=aQ*(uSize+2.*m)-m;
  vec2 c=(q-uSize*.5)*(1.+.07*uLift+.03*max(aMore.x,step(.01,aGlow.a)));
  float r=-.66*away; vec3 p=vec3(c.x, c.y*cos(r), c.y*sin(r));
  p+=at+vec3(uSize*.5,0.)+vec3(0.,-60.,900.)*away; p.z+=(26.*step(.01,aGlow.a)+30.*uLift)*step(.02,abs(uRot.w));
  gl_Position=place(p);
  pic=aPic; more=aMore; gone=aDim.w; glow=vec4(aGlow.rgb,aGlow.a*ease((uNow-aDim.z)/.35));
  dim=mix(aDim.x,aDim.y,ease((uNow-aDim.z)/.4))*min(1.,in_*1.6);
  flash=aPic.z<0.?0.:max(0.,1.-(uNow-aPic.z)/1.1);
}`;
const TILE_F = `#version 300 es
precision highp float; precision highp sampler2DArray;
in vec2 q; flat in vec4 pic; flat in vec4 glow; flat in vec4 more; in float dim; in float flash; flat in float gone;
uniform vec2 uSize; uniform vec4 uCell; uniform sampler2DArray uAtlas; uniform sampler2DArray uClose; uniform vec2 uCloseSize; uniform float uZoom; uniform float uNow; uniform float uTint; uniform float uLift;
uniform vec3 uSheet; uniform vec4 uInk; uniform vec4 uLine; uniform vec3 uPick; uniform vec3 uBad;
out vec4 o;
float box(vec2 p, vec2 a, vec2 b){ vec2 s=step(a,p)*step(p,b); return s.x*s.y; }
void main(){
  float r=8.; vec2 h=uSize*.5, e=abs(q-h)-h+r; float d=length(max(e,0.))+min(max(e.x,e.y),0.)-r, px=max(length(fwidth(q))*.72,1e-4), in_=clamp(.5-d/px,0.,1.);
  vec2 t=clamp(q/uSize,0.,1.); vec3 c=gone>.5?mix(uSheet,uBad,.16):uSheet;
  float bars=box(t,vec2(.14,.12),vec2(.3,.16))+box(t,vec2(.14,.3),vec2(.7,.385))+box(t,vec2(.14,.44),vec2(.53,.525))+box(t,vec2(.14,.63),vec2(.8,.66))+box(t,vec2(.14,.71),vec2(.77,.74))+box(t,vec2(.14,.79),vec2(.57,.82));
  c=mix(c,uInk.rgb,uInk.a*bars*(1.-gone));
  if(pic.x>=0.){
    float per=uCell.z*uCell.w, i=mod(pic.x,per); vec2 cell=vec2(mod(i,uCell.z),floor(i/uCell.z)), hp=.5*exp2(clamp(log2(uCell.x*fwidth(q.x)/uSize.x),0.,3.))/uCell.xy;
    vec2 uv=(cell+clamp(t,hp,1.-hp))*uCell.xy/2048.; vec3 s=textureGrad(uAtlas,vec3(uv,floor(pic.x/per)),dFdx(t)*uCell.xy/2048.,dFdy(t)*uCell.xy/2048.).rgb;
    if(pic.w>=0.) s=mix(s,texture(uClose,vec3(clamp(t,.5/uCloseSize,1.-.5/uCloseSize),pic.w)).rgb,clamp((uNow-more.y)/.25,0.,1.));
    c=mix(c,s,pic.z<0.?1.:clamp((uNow-pic.z)/.3,0.,1.));
    c*=1.+.35*flash*flash;
  }
  c=mix(c,glow.rgb,more.z*uTint*.8);
  float edge=clamp(1.-abs(d+px*.5)/px,0.,1.); c=mix(c,uLine.rgb,uLine.a*edge);
  vec4 k=vec4(c,1.)*in_; float out_=max(d,0.)/px;
  float reach=min(uSize.x*.34,46./uZoom)/px, end=1.-smoothstep(.35,1.,out_/max(1.,reach));
  float ring=clamp(1.75*1.4+.5-out_,0.,1.)*(1.-in_)*glow.a, halo=exp(-out_/17.)*.42*glow.a*(1.-in_)*end;
  k+=vec4(glow.rgb,1.)*max(ring,halo);
  float fl=flash*flash*(1.-in_)*step(0.,pic.z); k+=vec4(1.)*max(clamp(2.-out_,0.,1.),exp(-out_/15.)*.6*end)*fl*step(0.,pic.x);
  float pk=clamp(4.4-out_,0.,1.)*(1.-in_)*more.x; k=mix(k,vec4(uPick,1.),pk);
  k+=vec4(0.,0.,0.,exp(-out_/20.)*.5*uLift*end)*(1.-in_)*(1.-k.a);
  o=k*dim;
}`;
const BOX_V = `#version 300 es
precision highp float; ${CAM}
layout(location=0) in vec2 aQ; uniform vec3 uAt; uniform vec2 uSize; out vec2 q; void main(){ float m=2./uZoom; q=aQ*(uSize+2.*m)-m; gl_Position=place(uAt+vec3(q,0.)); }`;
const BOX_F = `#version 300 es
precision highp float; in vec2 q; uniform vec2 uSize; uniform vec4 uFill; uniform vec4 uEdge; uniform float uFade; out vec4 o;
void main(){ vec2 h=uSize*.5, e=abs(q-h)-h+34.; float d=length(max(e,0.))+min(max(e.x,e.y),0.)-34., px=max(length(fwidth(q))*.72,1e-4), in_=clamp(.5-d/px,0.,1.), edge=clamp(1.4-abs(d+px*.6)/px,0.,1.); vec2 t=q/uSize;
  float sheen=.6+.8*(1.-t.y)*(.5+.5*t.x); vec4 c=vec4(uFill.rgb,1.)*uFill.a*sheen; c=mix(c,vec4(uEdge.rgb,1.)*uEdge.a*sheen,edge*uEdge.a); o=c*in_*uFade; }`;
const LINE_V = `#version 300 es
precision highp float; ${CAM}
layout(location=0) in vec2 aQ; layout(location=1) in vec4 aA; layout(location=2) in vec4 aB; layout(location=3) in vec4 aL; out vec2 k; flat out vec3 l; out float on;
void main(){ float g=clamp((uNow-aA.w)/max(.001,aB.w),0.,1.); on=step(.0001,g); vec4 a=place(aA.xyz), b=place(mix(aA.xyz,aB.xyz,g)); vec2 pa=a.xy/a.w*uView*.5, pb=b.xy/b.w*uView*.5, d=pb-pa; float n=length(d); d=n<.001?vec2(1.,0.):d/n;
  float w=aL.x*.5+aL.y*3.; vec4 p=mix(a,b,aQ.x); vec2 off=(vec2(-d.y,d.x)*(aQ.y*2.-1.)+d*(aQ.x*2.-1.)*step(.01,aL.y))*w; k=vec2((aQ.y*2.-1.)*w,0.); l=aL.xyz; gl_Position=vec4(p.xy+off/(uView*.5)*p.w,0.,p.w); }`;
const LINE_F = `#version 300 es
precision highp float; in vec2 k; flat in vec3 l; in float on; uniform vec3 uInk3; out vec4 o; void main(){ float d=abs(k.x)-l.x*.5, a=clamp(.5-d,0.,1.); if(l.y>0.) a=max(a,exp(-max(d,0.)/l.y)*.5); o=vec4(uInk3,1.)*a*l.z*on; }`;

const N = 24;

export class Stage {
  cam: Camera;
  /** Called before every frame, so labels can follow. */
  frame: (() => void) | null = null;
  /** Called when everything has come to rest. */
  rest: (() => void) | null = null;
  frames = 0;
  private gl: WebGL2RenderingContext;
  private progs: Record<string, { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }> = {};
  private vao: Record<string, WebGLVertexArrayObject> = {};
  private quad: WebGLBuffer; private inst: WebGLBuffer; private lineBuf: WebGLBuffer;
  private data = new Float32Array(N * 256); private n = 0; private dirty = true;
  private index = new Map<string, number>(); private ids: string[] = [];
  private raf = 0; private inside = false; private last = 0; private t0 = performance.now(); private busy = 0; private held = false; private dead = false;
  private W = 0; private H = 0; private dpr = 1;
  private tw = 200; private th = 150;
  private sheets: Sheet[] = []; private ranges: [number, number, number][] = []; private sheetAt = 0;
  private lines = 0;
  private skin!: Skin;
  private hover = -1; private lift = 0;
  private tint = 0;
  // Pictures: a sheet of small ones, and a few close-ups for what's on screen.
  private atlas: WebGLTexture | null = null; private cw = 256; private ch = 192; private cap = 0; private tier = 0; private free: number[] = []; private cells = new Map<string, number>(); private next = 0;
  private close: WebGLTexture | null = null; private slots: (string | null)[] = []; private used: number[] = []; private closeW = 640; private closeH = 480;
  private jobs: { u: string; url: string; fresh: boolean; big: boolean }[] = []; private ready: { u: string; img: HTMLImageElement | ImageBitmap; fresh: boolean; big: boolean }[] = []; private loading = 0;
  private want = new Set<string>();
  private scratch = document.createElement("canvas"); private pen = this.scratch.getContext("2d", { willReadFrequently: true })!;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true, depth: false, stencil: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("no webgl2");
    this.gl = gl;
    this.cam = new Camera(() => this.wake());
    for (const [k, v, f] of [["tile", TILE_V, TILE_F], ["box", BOX_V, BOX_F], ["line", LINE_V, LINE_F]] as const) this.progs[k] = this.make(v, f);
    this.quad = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, this.quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.inst = gl.createBuffer()!; this.lineBuf = gl.createBuffer()!;
    for (const k of ["tile", "box", "line"]) { const v = (this.vao[k] = gl.createVertexArray()!); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, this.quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); }
    gl.bindVertexArray(this.vao.line); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i + 1); gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, 48, i * 16); gl.vertexAttribDivisor(i + 1, 1); }
    gl.bindVertexArray(null);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private make(v: string, f: string) {
    const gl = this.gl, p = gl.createProgram()!;
    for (const [type, text] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? "shader"); gl.attachShader(p, s); }
    gl.linkProgram(p);
    const u: Record<string, WebGLUniformLocation | null> = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number; i < n; i++) { const name = gl.getActiveUniform(p, i)!.name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }

  time() { return (performance.now() - this.t0) / 1000; }
  /** Keep drawing for at least this many seconds. */
  wake(secs = 0) { this.busy = Math.max(this.busy, this.time() + secs); if (!this.raf && !this.inside && !this.held && !this.dead) { this.last = performance.now(); this.raf = requestAnimationFrame(this.tick); } }
  /** Stop drawing while something covers the map. */
  hold(on: boolean) { this.held = on; if (on) { cancelAnimationFrame(this.raf); this.raf = 0; } else this.wake(0.1); }

  size(w: number, h: number) {
    const d = Math.min(2, devicePixelRatio || 1);
    if (w === this.W && h === this.H && d === this.dpr) return;
    this.W = w; this.H = h; this.dpr = d; this.canvas.width = Math.round(w * d); this.canvas.height = Math.round(h * d);
    // Resizing clears the canvas, so draw again before the screen updates.
    if (this.skin && !this.held) { this.draw(this.time()); this.frame?.(); }
    this.wake();
  }
  wear(s: Skin) { this.skin = s; this.wake(); }

  // ----- Pages -----

  private grow(n: number) { if (n * N <= this.data.length) return; const d = new Float32Array(Math.max(n * N, this.data.length * 2)); d.set(this.data); this.data = d; }
  private pos(i: number, t: number): [number, number, number] { const d = this.data, o = i * N, e = ease((t - d[o + 3]) / Math.max(0.001, d[o + 7])); return [d[o] + (d[o + 4] - d[o]) * e, d[o + 1] + (d[o + 5] - d[o + 1]) * e, d[o + 2] + (d[o + 6] - d[o + 2]) * e]; }

  /** Put every page in its place. Ones already here travel; new ones arrive. */
  tiles(list: Tile[], tw: number, th: number, sheets: Sheet[], wait: (i: number) => number) {
    const t = this.time(), calm = calmly(), old = this.data, was = this.index, from = new Map<string, [number, number, number]>();
    const same = this.n === list.length && list.every((q, i) => this.ids[i] === q.u);
    for (const q of list) { const i = was.get(q.u); if (i !== undefined) from.set(q.u, this.pos(i, t)); }
    this.tw = tw; this.th = th; this.grow(list.length);
    const next = same ? this.data : new Float32Array(this.data.length), ids: string[] = [], index = new Map<string, number>();
    let far = 0;
    list.forEach((q, i) => {
      const o = i * N, k = was.get(q.u), f = from.get(q.u);
      if (k !== undefined) { if (!same) next.set(old.subarray(k * N, k * N + N), o); } else { next.fill(0, o, o + N); next[o + 8] = this.cells.get(q.u) ?? -1; next[o + 9] = calm ? -9 : t; next[o + 10] = -1; next[o + 11] = -1; next[o + 12] = next[o + 13] = 1; far = Math.max(far, 1); }
      const p = f ?? [q.x, q.y, q.z], moves = p[0] !== q.x || p[1] !== q.y || p[2] !== q.z, w = moves && !calm ? wait(i) : 0;
      if (k === undefined || moves) { next[o] = p[0]; next[o + 1] = p[1]; next[o + 2] = p[2]; next[o + 3] = t + w; next[o + 4] = q.x; next[o + 5] = q.y; next[o + 6] = q.z; next[o + 7] = calm || !moves ? 0 : 0.95; if (moves) far = Math.max(far, w + 0.95); }
      next[o + 15] = q.gone ? 1 : 0;
      ids.push(q.u); index.set(q.u, i);
    });
    this.data = next; this.n = list.length; this.ids = ids; this.index = index; this.hover = -1;
    // Drawn from the bottom sheet up.
    this.ranges = [];
    if (sheets.length) { const by = new Map(sheets.map((s, i) => [s.z, i])); let a = 0; for (let i = 1; i <= list.length; i++) if (i === list.length || list[i].z !== list[a].z) { this.ranges.push([a, i - a, by.get(list[a].z - 14) ?? -1]); a = i; } this.ranges.reverse(); } else this.ranges.push([0, list.length, -1]);
    if (sheets.length && !this.sheets.length) this.sheetAt = t;
    this.sheets = sheets;
    this.dirty = true; this.wake(far + 0.05);
  }

  look(of: (u: string) => Look) {
    const t = this.time(), d = this.data;
    let any = false;
    for (let i = 0; i < this.n; i++) {
      const o = i * N, l = of(this.ids[i]), c = l.glow ?? l.tint, now = d[o + 12] + (d[o + 13] - d[o + 12]) * ease((t - d[o + 14]) / 0.4), g = l.glow ? 1 : 0;
      if (d[o + 13] !== l.dim || d[o + 19] !== g) { d[o + 12] = now; d[o + 13] = l.dim; d[o + 14] = t; any = true; }
      if (c) { d[o + 16] = c[0]; d[o + 17] = c[1]; d[o + 18] = c[2]; }
      d[o + 19] = g; d[o + 20] = l.sel ? 1 : 0; d[o + 22] = l.tint ? 1 : 0;
    }
    this.dirty = true; this.wake(any ? 0.45 : 0);
  }
  over(u: string | null) { const i = u ? this.index.get(u) ?? -1 : -1; if (i === this.hover) return; if (i >= 0) this.lift = this.hover >= 0 ? this.lift * 0.4 : 0; this.hover = i; this.wake(0.05); }
  /** Which page is under this point. */
  pick(x: number, y: number): string | null {
    const d = this.data, seen = this.ranges;
    for (let r = seen.length - 1; r >= 0; r--) {
      const [a, n] = seen[r];
      if (!n) continue;
      const [px, py] = this.cam.under(x, y, d[a * N + 6]);
      for (let i = a + n - 1; i >= a; i--) { const o = i * N; if (px >= d[o + 4] && px <= d[o + 4] + this.tw && py >= d[o + 5] && py <= d[o + 5] + this.th) return this.ids[i]; }
      const s = this.sheets[seen[r][2]];
      if (s && px > s.x && px < s.x + s.w && py > s.y && py < s.y + s.h) return null;
    }
    return null;
  }

  // ----- Lines -----

  draws(list: Line[]) {
    const gl = this.gl, t = this.time(), a = new Float32Array(list.length * 12), calm = calmly();
    let far = 0;
    list.forEach((l, i) => { const w = calm ? 0 : l.wait, f = calm ? 0 : l.for; a.set([...l.a, t + w - (calm ? 1 : 0), ...l.b, f, l.width, l.glow, l.alpha, 0], i * 12); far = Math.max(far, w + f); });
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf); gl.bufferData(gl.ARRAY_BUFFER, a, gl.DYNAMIC_DRAW);
    this.lines = list.length; this.wake(far + 0.05);
  }

  // ----- Pictures -----

  /** Room for this many pictures. Bigger sites get smaller ones, so memory stays level. */
  room(n: number, phone: boolean) {
    const base = phone ? [128, 272] : [256, 192], fit = (t: number) => { const w = base[0] >> t, h = base[1] >> t; return Math.floor(2048 / w) * Math.floor(2048 / h); };
    let tier = 0;
    while (tier < 3 && n > fit(tier) * 4) tier++;
    const cap = fit(tier) * Math.max(1, Math.ceil(n / fit(tier)));
    if (this.atlas && this.closeW === (phone ? 320 : 640) && tier === this.tier && cap <= this.cap) return;
    const gl = this.gl, swap = this.closeW !== (phone ? 320 : 640), prev = this.atlas, up = tier - this.tier, tex = gl.createTexture()!, [pw, ph] = [this.cw, this.ch];
    const cw = base[0] >> tier, ch = base[1] >> tier, cols = Math.floor(2048 / cw), rows = Math.floor(2048 / ch);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 4, gl.RGBA8, 2048, 2048, cap / (cols * rows));
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
    if (swap) { if (this.close) gl.deleteTexture(this.close); this.close = null; this.slots = []; this.closeW = phone ? 320 : 640; this.closeH = phone ? 692 : 480; }
    if (prev && !swap) {
      // Move the pictures we have onto the new sheet, without reading them again.
      const a = gl.createFramebuffer(), b = gl.createFramebuffer(), pc = Math.floor(2048 / pw), pr = Math.floor(2048 / ph);
      for (const i of this.cells.values()) for (let l = 0; l < 4; l++) {
        const s = Math.min(3, l + up), sw = pw >> s, sh = ph >> s, dw = cw >> l, dh = ch >> l, k = i % (pc * pr), j = i % (cols * rows);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, a); gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, prev, s, Math.floor(i / (pc * pr)));
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, b); gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, l, Math.floor(i / (cols * rows)));
        const x = (k % pc) * sw, y = Math.floor(k / pc) * sh, X = (j % cols) * dw, Y = Math.floor(j / cols) * dh;
        gl.blitFramebuffer(x, y, x + sw, y + sh, X, Y, X + dw, Y + dh, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(a); gl.deleteFramebuffer(b);
    } else if (swap) this.forget();
    if (prev) gl.deleteTexture(prev);
    this.atlas = tex; this.cw = cw; this.ch = ch; this.cap = cap; this.tier = tier; this.dirty = true;
  }
  /** Drop every picture, for another screen size. */
  forget() { this.cells.clear(); this.free = []; this.next = 0; this.jobs = []; this.ready = []; this.want.clear(); this.slots = this.slots.map(() => null); for (let i = 0; i < this.n; i++) { this.data[i * N + 8] = -1; this.data[i * N + 11] = -1; } this.dirty = true; this.wake(); }
  has(u: string) { return this.cells.has(u); }
  picture(u: string, url: string, fresh: boolean) { if (fresh) this.jobs = this.jobs.filter((j) => j.u !== u || j.big); this.jobs.push({ u, url, fresh, big: false }); this.pump(); }
  /** Sharper pictures for these pages, the most important first. */
  sharp(list: { u: string; url: string }[]) {
    if (!list.length) return;
    const gl = this.gl;
    if (!this.close) {
      this.close = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.close); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, this.closeW, this.closeH, 32);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
      this.slots = Array(32).fill(null); this.used = Array(32).fill(0);
    }
    const top = list.slice(0, 32); this.want = new Set(top.map((x) => x.u));
    this.jobs = this.jobs.filter((j) => !j.big || this.want.has(j.u));
    for (const x of top) { const s = this.slots.indexOf(x.u); if (s >= 0) this.used[s] = this.time(); else if (!this.jobs.some((j) => j.big && j.u === x.u)) this.jobs.push({ ...x, fresh: false, big: true }); }
    this.pump();
  }
  private pump() {
    while (this.loading < 12 && this.jobs.length && this.ready.length < 60 && !this.dead) {
      const j = this.jobs.shift()!;
      this.loading++;
      this.fetch(j.url, j.big).then((img) => { if (this.dead) return; this.ready.push({ ...j, img }); this.wake(); }, () => {}).finally(() => { this.loading--; this.pump(); });
    }
  }
  /** Small ones are shrunk to size as they're unpacked, which is far quicker than drawing them smaller later. */
  private async fetch(url: string, big: boolean): Promise<HTMLImageElement | ImageBitmap> {
    if (!big && this.cw) try { return await createImageBitmap(await (await fetch(url)).blob(), { resizeWidth: this.cw, resizeQuality: "high" }); } catch { /* the slower way below always works */ }
    const img = new Image();
    img.crossOrigin = "anonymous"; img.decoding = "async"; img.src = url;
    await img.decode();
    return img;
  }
  /** Hand over a few pictures each frame, so a rush of them never causes a stutter. */
  private still = false;
  private upload() {
    const gl = this.gl, end = performance.now() + (this.still ? 9 : 4);
    let did = false;
    while (this.ready.length && (!did || performance.now() < end)) {
      const { u, img, fresh, big } = this.ready.shift()!;
      did = true;
      const put = (w: number, h: number, level: number, x: number, y: number, layer: number) => {
        const bit = img instanceof ImageBitmap, sw = bit ? img.width : img.naturalWidth, sh = Math.min(bit ? img.height : img.naturalHeight, (sw * h) / w);
        if (this.scratch.width < w || this.scratch.height < h) { this.scratch.width = Math.max(w, this.scratch.width); this.scratch.height = Math.max(h, this.scratch.height); }
        this.pen.imageSmoothingQuality = "high"; this.pen.fillStyle = "#fff"; this.pen.fillRect(0, 0, w, h); this.pen.drawImage(img, 0, 0, sw, sh, 0, 0, w, (sh / sw) * w);
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, x, y, layer, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pen.getImageData(0, 0, w, h));
      };
      const i = this.index.get(u);
      if (big) {
        if (!this.close || !this.want.has(u) || i === undefined) continue;
        let s = this.slots.indexOf(null);
        if (s < 0) { let old = Infinity; this.slots.forEach((k, n) => { if (!this.want.has(k!) && this.used[n] < old) { old = this.used[n]; s = n; } }); }
        if (s < 0) continue;
        const gone = this.slots[s], g = gone ? this.index.get(gone) : undefined;
        if (g !== undefined) this.data[g * N + 11] = -1;
        this.slots[s] = u; this.used[s] = this.time();
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.close); put(this.closeW, this.closeH, 0, 0, 0, s);
        this.data[i * N + 11] = s; this.data[i * N + 21] = this.time();
      } else {
        if (!this.atlas) continue;
        const cell = this.cells.get(u) ?? this.free.pop() ?? this.next++, cols = Math.floor(2048 / this.cw), rows = Math.floor(2048 / this.ch), k = cell % (cols * rows);
        if (cell >= this.cap) { this.next--; continue; }
        this.cells.set(u, cell);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlas);
        for (let l = 0; l < 4; l++) put(this.cw >> l, this.ch >> l, l, (k % cols) * (this.cw >> l), Math.floor(k / cols) * (this.ch >> l), Math.floor(cell / (cols * rows)));
        if (i !== undefined) { this.data[i * N + 8] = cell; this.data[i * N + 10] = fresh && !calmly() ? this.time() : -1; if (fresh) { const s = this.slots.indexOf(u); if (s >= 0) { this.slots[s] = null; this.data[i * N + 11] = -1; } } }
      }
      if (img instanceof ImageBitmap) img.close();
      this.dirty = true; this.wake(fresh ? 1.15 : 0.3);
    }
    if (did) this.pump();
  }

  // ----- Drawing -----

  private tick = (now: number) => {
    this.raf = 0;
    if (this.dead || this.held) return;
    this.inside = true;
    const dt = Math.min(0.034, (now - this.last) / 1000 || 0.016), t = this.time();
    this.last = now;
    this.upload();
    const moving = this.cam.step(dt, now), aim = this.hover >= 0 ? 1 : 0, lifting = Math.abs(aim - this.lift) > 0.01;
    this.still = !moving && !lifting;
    this.lift = lifting ? this.lift + (aim - this.lift) * Math.min(1, dt * 16) : aim;
    this.draw(t); this.frame?.(); this.frames++;
    this.inside = false;
    if (moving || lifting || this.ready.length || t < this.busy) this.raf = requestAnimationFrame(this.tick);
    else this.rest?.();
  };

  private view(k: string, t: number) {
    const gl = this.gl, { p, u } = this.progs[k], c = this.cam.now, s = c.spin * rad, a = c.tilt * rad;
    gl.useProgram(p); gl.bindVertexArray(this.vao[k]);
    gl.uniform2f(u.uView, this.W, this.H); gl.uniform4f(u.uCam, c.ox, c.oy, c.cx, c.cy); gl.uniform4f(u.uRot, Math.cos(s), Math.sin(s), Math.cos(a), Math.sin(a)); gl.uniform1f(u.uZoom, Math.exp(c.lz)); if (u.uNow) gl.uniform1f(u.uNow, t);
    return u;
  }
  private attrs(first: number) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.inst); for (let i = 0; i < 6; i++) { gl.enableVertexAttribArray(i + 1); gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, N * 4, first * N * 4 + i * 16); gl.vertexAttribDivisor(i + 1, 1); } }

  private draw(t: number) {
    const gl = this.gl, k = this.skin;
    if (!k || !this.W || gl.isContextLost()) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.dirty) { gl.bindBuffer(gl.ARRAY_BUFFER, this.inst); gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, this.n * N), gl.DYNAMIC_DRAW); this.dirty = false; }
    const tiles = () => {
      const u = this.view("tile", t), wide = this.tw * Math.exp(this.cam.now.lz);
      gl.uniform2f(u.uSize, this.tw, this.th); gl.uniform4f(u.uCell, this.cw, this.ch, Math.floor(2048 / this.cw), Math.floor(2048 / this.ch)); gl.uniform2f(u.uCloseSize, this.closeW, this.closeH);
      gl.uniform1f(u.uLift, 0); gl.uniform1f(u.uCalm, calmly() ? 1 : 0); this.tint = Math.min(1, Math.max(0, (62 - wide) / 18)); gl.uniform1f(u.uTint, this.tint);
      gl.uniform3fv(u.uSheet, k.sheet); gl.uniform4fv(u.uInk, k.ink); gl.uniform4fv(u.uLine, k.line); gl.uniform3fv(u.uPick, k.pick); gl.uniform3fv(u.uBad, k.bad);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlas); gl.uniform1i(u.uAtlas, 0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.close ?? this.atlas); gl.uniform1i(u.uClose, 1); gl.activeTexture(gl.TEXTURE0);
      return u;
    };
    const lone = (r: [number, number, number]) => { if (this.hover >= r[0] && this.hover < r[0] + r[1] && this.lift > 0) { const u = tiles(); this.attrs(this.hover); gl.uniform1f(u.uLift, this.lift); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1); } };
    for (const r of this.ranges) {
      const s = this.sheets[r[2]];
      if (s) { const u = this.view("box", t); gl.uniform3f(u.uAt, s.x, s.y, s.z); gl.uniform2f(u.uSize, s.w, s.h); gl.uniform4fv(u.uFill, k.plane); gl.uniform4fv(u.uEdge, k.edge); gl.uniform1f(u.uFade, calmly() ? 1 : ease((t - this.sheetAt - 0.2) / 0.9)); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); if (t - this.sheetAt < 1.2) this.wake(1.2); }
      if (r[1]) { tiles(); this.attrs(r[0]); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, r[1]); lone(r); }
    }
    if (this.lines) { const u = this.view("line", t); gl.uniform3fv(u.uInk3, k.pick); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.lines); }
    gl.bindVertexArray(null);
  }

  end() { this.dead = true; cancelAnimationFrame(this.raf); this.jobs = []; this.ready = []; this.gl.getExtension("WEBGL_lose_context")?.loseContext(); }
}
