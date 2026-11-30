// The renderer: a small hand-written WebGL voxel engine (no library). Blocks are meshed per 16³
// chunk with back-face culling, per-vertex ambient occlusion and a little per-block tint; a single
// shader adds sun direction, depth darkening, animated caustics, a headlamp fed by the glow meter,
// and distance fog that thickens with the murk. On top of that: a rippling water plane, additive
// beacon beams, soft bubbles and drifting marine snow, and the outline of the block being aimed at.
import { BLOCKS, CHUNK, PALETTE, WORLD } from './config.js';

const SEA = WORLD.water; // y of the water plane, in blocks

// ---------------------------------------------------------------------------------------------
// Tiny column-major matrix helpers.

function perspective(out, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

function lookAt(out, eye, center, up) {
  let zx = eye[0] - center[0];
  let zy = eye[1] - center[1];
  let zz = eye[2] - center[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len;
  zy /= len;
  zz /= len;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len;
  xy /= len;
  xz /= len;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;
  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;
  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

function multiply(out, a, b) {
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Geometry tables. Every face lists its four corners counter-clockwise seen from outside.

const FACES = [
  { n: [1, 0, 0], axis: 0, corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], tint: 0.84 },
  { n: [-1, 0, 0], axis: 0, corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], tint: 0.78 },
  { n: [0, 1, 0], axis: 1, corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], tint: 1.0 },
  { n: [0, -1, 0], axis: 1, corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], tint: 0.58 },
  { n: [0, 0, 1], axis: 2, corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], tint: 0.9 },
  { n: [0, 0, -1], axis: 2, corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], tint: 0.72 },
];
const FACE_UV = [[0, 0], [1, 0], [1, 1], [0, 1]];

const hashTint = (x, y, z) => {
  const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return 0.9 + (h - Math.floor(h)) * 0.16;
};

/** The playful ease-out-back: 0 -> 1 with a small overshoot, for pops that settle. */
function easeOutBack(x) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

// ---------------------------------------------------------------------------------------------
// Shaders.

const BLOCK_VS = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec3 aColor;
attribute float aAO;
attribute vec2 aUV;
attribute float aGlow;
uniform mat4 uProj;
uniform mat4 uView;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vColor;
varying float vAO;
varying vec2 vUV;
varying float vGlow;
void main() {
  vWorld = aPos;
  vNormal = aNormal;
  vColor = aColor;
  vAO = aAO;
  vUV = aUV;
  vGlow = aGlow;
  gl_Position = uProj * uView * vec4(aPos, 1.0);
}`;

const BLOCK_FS = `
precision highp float;
uniform vec3 uCam;
uniform float uTime;
uniform float uLamp;
uniform float uMurk;
uniform float uSea;
uniform float uMurkColor;
uniform float uTrench;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vColor;
varying float vAO;
varying vec2 vUV;
varying float vGlow;

float hash(vec3 p) {
  return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
}

void main() {
  vec3 n = normalize(vNormal);
  // Grain and block seams: every face keeps a hand-cut, granular rock edge.
  float grain = hash(floor(vWorld * 6.0));
  vec3 base = vColor * (0.93 + grain * 0.14);
  vec2 edge = min(vUV, 1.0 - vUV);
  float seam = smoothstep(0.0, 0.055, min(edge.x, edge.y));
  base *= 0.82 + 0.18 * seam;

  float sun = 0.55 + 0.45 * max(dot(n, normalize(vec3(0.35, 0.85, 0.25))), 0.0);
  float depth = clamp(vWorld.y / uSea, 0.0, 1.0);
  float light = (0.30 + 0.7 * depth) * sun * vAO;

  vec3 toCam = uCam - vWorld;
  float dist = length(toCam);
  float lamp = uLamp * 3.4 / (1.0 + dist * dist * 0.12);
  lamp *= 0.35 + 0.65 * max(dot(n, normalize(toCam)), 0.0);

  // Caustics dapple the upward faces near the light.
  float caustic = 0.0;
  if (n.y > 0.4) {
    caustic = max(0.0, sin(vWorld.x * 0.85 + uTime * 0.9) * sin(vWorld.z * 0.72 - uTime * 0.7));
    caustic *= 0.10 * smoothstep(0.15, 0.9, depth);
  }

  vec3 col = base * light + base * lamp + base * caustic;
  col += base * vGlow * (1.35 + 0.18 * sin(uTime * 2.1 + vWorld.x + vWorld.z));
  col *= vec3(0.86, 1.0, 1.02);

  vec3 fogDeep = vec3(0.012, 0.075, 0.094);
  vec3 fogHigh = vec3(0.05, 0.30, 0.32);
  vec3 fogCol = mix(fogDeep, fogHigh, smoothstep(0.0, uSea, vWorld.y));
  fogCol *= 1.0 - 0.62 * uMurkColor - 0.45 * uTrench;
  // v4: the trench thickens the fog and darkens its colour, so the bowl reads as a different place.
  float fog = 1.0 - exp(-dist * (0.030 + 0.105 * uMurk + 0.17 * uTrench));
  col = mix(col, fogCol, clamp(fog, 0.0, 0.97));

  gl_FragColor = vec4(col, 1.0);
}`;

const LINE_VS = `
attribute vec3 aPos;
uniform mat4 uProj;
uniform mat4 uView;
void main() { gl_Position = uProj * uView * vec4(aPos, 1.0); }`;

const LINE_FS = `
precision mediump float;
uniform vec4 uColor;
void main() { gl_FragColor = uColor; }`;

const WATER_VS = `
attribute vec3 aPos;
uniform mat4 uProj;
uniform mat4 uView;
varying vec3 vWorld;
void main() { vWorld = aPos; gl_Position = uProj * uView * vec4(aPos, 1.0); }`;

const WATER_FS = `
precision highp float;
uniform float uTime;
uniform vec3 uCam;
uniform float uMurk;
uniform float uTrench;
varying vec3 vWorld;
void main() {
  float w1 = sin(vWorld.x * 0.65 + uTime * 0.9) * sin(vWorld.z * 0.55 - uTime * 0.75);
  float w2 = sin(vWorld.x * 1.7 - uTime * 1.5) * sin(vWorld.z * 1.9 + uTime * 1.1);
  vec3 n = normalize(vec3(w1 * 0.12 + w2 * 0.04, 1.0, w2 * 0.12 - w1 * 0.03));
  vec3 view = normalize(uCam - vWorld);
  float fres = pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 2.5);
  vec3 shallow = vec3(0.30, 0.78, 0.72);
  vec3 deep = vec3(0.03, 0.28, 0.32);
  vec3 col = mix(deep, shallow, fres * 0.9 + 0.12) * (1.0 - 0.55 * uMurk);
  col += vec3(0.5, 1.0, 0.9) * w1 * 0.05;
  float dist = length(uCam - vWorld);
  float fog = 1.0 - exp(-dist * (0.028 + 0.09 * uMurk + 0.14 * uTrench));
  col = mix(col, vec3(0.03, 0.20, 0.22) * (1.0 - 0.6 * uMurk - 0.35 * uTrench), fog);
  float alpha = 0.55 + fres * 0.30;
  gl_FragColor = vec4(col, alpha);
}`;

const PARTICLE_VS = `
attribute vec3 aPos;
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
uniform mat4 uProj;
uniform mat4 uView;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 eye = uView * vec4(aPos, 1.0);
  float d = max(-eye.z, 0.1);
  vAlpha = aAlpha * clamp(14.0 / d, 0.0, 1.0);
  vColor = aColor;
  gl_Position = uProj * eye;
  gl_PointSize = aSize * 260.0 / d;
}`;

const PARTICLE_FS = `
precision mediump float;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0) discard;
  float a = (1.0 - d) * vAlpha;
  gl_FragColor = vec4(vColor, a);
}`;

const GLOW_VS = `
attribute vec2 aCorner;
uniform mat4 uProj;
uniform mat4 uView;
uniform vec3 uCenter;
uniform vec3 uRight;
uniform vec3 uUp;
uniform float uSize;
varying vec2 vUV;
void main() {
  vUV = aCorner;
  vec3 p = uCenter + (uRight * aCorner.x + uUp * aCorner.y) * uSize;
  gl_Position = uProj * uView * vec4(p, 1.0);
}`;

const GLOW_FS = `
precision mediump float;
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vUV;
void main() {
  float d = length(vUV);
  if (d > 1.0) discard;
  float core = pow(max(0.0, 1.0 - d), 2.2);
  gl_FragColor = vec4(uColor * core * 1.8 * uAlpha, core * uAlpha);
}`;

const BEAM_VS = `
attribute vec2 aCorner;
uniform mat4 uProj;
uniform mat4 uView;
uniform vec3 uBase;
uniform vec3 uRight;
uniform float uHeight;
uniform float uWidth;
varying float vY;
varying float vX;
void main() {
  vY = aCorner.y * 0.5 + 0.5;
  vX = aCorner.x;
  vec3 p = uBase + uRight * aCorner.x * uWidth + vec3(0.0, (aCorner.y * 0.5 + 0.5) * uHeight, 0.0);
  gl_Position = uProj * uView * vec4(p, 1.0);
}`;

const BEAM_FS = `
precision mediump float;
uniform vec3 uColor;
uniform float uAlpha;
varying float vY;
varying float vX;
void main() {
  float edge = 1.0 - abs(vX);
  float a = edge * edge * (1.0 - vY) * uAlpha;
  gl_FragColor = vec4(uColor * a, a);
}`;

// God rays: soft additive shafts that hang from the surface down into the water.
const RAY_VS = `
attribute vec2 aCorner;
uniform mat4 uProj;
uniform mat4 uView;
uniform vec3 uBase;
uniform vec3 uRight;
uniform float uHeight;
uniform float uWidth;
varying float vY;
varying float vX;
void main() {
  vY = aCorner.y * 0.5 + 0.5;
  vX = aCorner.x;
  vec3 p = uBase + uRight * aCorner.x * uWidth + vec3(0.0, vY * uHeight, 0.0);
  gl_Position = uProj * uView * vec4(p, 1.0);
}`;

const RAY_FS = `
precision mediump float;
uniform vec3 uColor;
uniform float uAlpha;
uniform float uTime;
varying float vY;
varying float vX;
void main() {
  float edge = 1.0 - abs(vX);
  float shimmer = 0.72 + 0.28 * sin(uTime * 0.7 + vX * 5.0 + vY * 2.5);
  float a = edge * edge * pow(vY, 1.7) * uAlpha * shimmer;
  gl_FragColor = vec4(uColor * a, a);
}`;

// ---------------------------------------------------------------------------------------------

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(`shader: ${gl.getShaderInfoLog(shader)}`);
  }
  return shader;
}

function program(gl, vs, fs, attribs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`link: ${gl.getProgramInfoLog(p)}`);
  const out = { program: p, attrib: {}, uniform: {} };
  for (const name of attribs) out.attrib[name] = gl.getAttribLocation(p, name);
  const uniforms = source => source.match(/uniform\s+\w+\s+(\w+)/g) ?? [];
  for (const u of [...uniforms(vs), ...uniforms(fs)]) out.uniform[u.split(/\s+/).pop()] = gl.getUniformLocation(p, u.split(/\s+/).pop());
  return out;
}

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL is not available in this browser');

  const blockProg = program(gl, BLOCK_VS, BLOCK_FS, ['aPos', 'aNormal', 'aColor', 'aAO', 'aUV', 'aGlow']);
  const lineProg = program(gl, LINE_VS, LINE_FS, ['aPos']);
  const waterProg = program(gl, WATER_VS, WATER_FS, ['aPos']);
  const particleProg = program(gl, PARTICLE_VS, PARTICLE_FS, ['aPos', 'aSize', 'aAlpha', 'aColor']);
  const glowProg = program(gl, GLOW_VS, GLOW_FS, ['aCorner']);
  const beamProg = program(gl, BEAM_VS, BEAM_FS, ['aCorner']);
  const rayProg = program(gl, RAY_VS, RAY_FS, ['aCorner']);

  const proj = new Float32Array(16);
  const view = new Float32Array(16);
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  const chunks = new Map();
  const dirty = new Set();
  let world = null;
  let built = false;
  let size = { w: 1, h: 1 };
  const particles = [];
  const snow = [];
  let particleBuffer = gl.createBuffer();
  let snowBuffer = gl.createBuffer();
  const driftBuffer = gl.createBuffer();
  const driftData = [];
  // v4: the leviathan is one dynamic cube pass of its own, in the drifting-cube style.
  const leviathanBuffer = gl.createBuffer();
  const leviathanData = [];

  // Shafts of light, in camera-relative offsets, softened by depth and murk.
  const RAYS = [
    { dx: -11, dz: -7, w: 3.4, a: 0.17 },
    { dx: 5, dz: -13, w: 2.2, a: 0.13 },
    { dx: 13, dz: -2, w: 3.0, a: 0.12 },
    { dx: -4, dz: 9, w: 2.4, a: 0.10 },
    { dx: -15, dz: 4, w: 3.6, a: 0.08 },
    { dx: 10, dz: 11, w: 2.8, a: 0.08 },
  ];

  // Static unit geometry reused by the highlight, water, sprites and beams.
  const lineVerts = (() => {
    const v = [];
    const e = 0.004;
    for (const [a, b] of [
      [[0, 0, 0], [1, 0, 0]], [[0, 0, 1], [1, 0, 1]], [[0, 1, 0], [1, 1, 0]], [[0, 1, 1], [1, 1, 1]],
      [[0, 0, 0], [0, 0, 1]], [[1, 0, 0], [1, 0, 1]], [[0, 1, 0], [0, 1, 1]], [[1, 1, 0], [1, 1, 1]],
      [[0, 0, 0], [0, 1, 0]], [[1, 0, 0], [1, 1, 0]], [[0, 0, 1], [0, 1, 1]], [[1, 0, 1], [1, 1, 1]],
    ]) {
      for (const p of [a, b]) v.push(p[0], p[1], p[2]);
    }
    return new Float32Array(v.map((n, i) => (i % 3 === 2 ? n + e : n)));
  })();
  const lineBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, lineVerts, gl.STATIC_DRAW);

  const waterBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, waterBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, SEA, 0, 96, SEA, 0, 96, SEA, 96, 0, SEA, 0, 96, SEA, 96, 0, SEA, 96]), gl.STATIC_DRAW);

  const quadBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.6);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (w !== size.w || h !== size.h) {
      canvas.width = w;
      canvas.height = h;
      size = { w, h };
    }
    gl.viewport(0, 0, size.w, size.h);
  }

  // -------------------------------------------------------------------------------------------
  // Chunk meshing.

  function ensureChunks(w) {
    if (world === w && built) return;
    world = w;
    for (const chunk of chunks.values()) gl.deleteBuffer(chunk.buffer);
    chunks.clear();
    dirty.clear();
    const nx = Math.ceil(w.dims.w / CHUNK);
    const ny = Math.ceil(w.dims.h / CHUNK);
    const nz = Math.ceil(w.dims.d / CHUNK);
    for (let cy = 0; cy < ny; cy += 1) {
      for (let cz = 0; cz < nz; cz += 1) {
        for (let cx = 0; cx < nx; cx += 1) {
          const key = `${cx},${cy},${cz}`;
          chunks.set(key, { cx, cy, cz, count: 0, buffer: gl.createBuffer(), ready: false, center: [(cx + 0.5) * CHUNK, (cy + 0.5) * CHUNK, (cz + 0.5) * CHUNK] });
        }
      }
    }
    w.onChange((x, y, z) => markDirty(x, y, z));
    for (const chunk of chunks.values()) buildChunk(chunk);
    built = true;
  }

  function markDirty(x, y, z) {
    const cx = Math.floor(x / CHUNK);
    const cy = Math.floor(y / CHUNK);
    const cz = Math.floor(z / CHUNK);
    const lx = ((x % CHUNK) + CHUNK) % CHUNK;
    const ly = ((y % CHUNK) + CHUNK) % CHUNK;
    const lz = ((z % CHUNK) + CHUNK) % CHUNK;
    const keys = [[cx, cy, cz]];
    if (lx === 0) keys.push([cx - 1, cy, cz]);
    if (lx === CHUNK - 1) keys.push([cx + 1, cy, cz]);
    if (ly === 0) keys.push([cx, cy - 1, cz]);
    if (ly === CHUNK - 1) keys.push([cx, cy + 1, cz]);
    if (lz === 0) keys.push([cx, cy, cz - 1]);
    if (lz === CHUNK - 1) keys.push([cx, cy, cz + 1]);
    for (const [a, b, c] of keys) {
      const chunk = chunks.get(`${a},${b},${c}`);
      if (chunk) dirty.add(chunk);
    }
  }

  function buildChunk(chunk) {
    const data = [];
    const wx = world;
    const x0 = chunk.cx * CHUNK;
    const y0 = chunk.cy * CHUNK;
    const z0 = chunk.cz * CHUNK;
    const x1 = Math.min(x0 + CHUNK, wx.dims.w);
    const y1 = Math.min(y0 + CHUNK, wx.dims.h);
    const z1 = Math.min(z0 + CHUNK, wx.dims.d);
    for (let y = y0; y < y1; y += 1) {
      for (let z = z0; z < z1; z += 1) {
        for (let x = x0; x < x1; x += 1) {
          const id = wx.get(x, y, z);
          const def = BLOCKS[id];
          if (!def.solid) continue;
          // A block mid-drift is drawn as its own eased cube below, not in the static mesh.
          if (wx.driftOffsetAt(x, y, z) < 0) continue;
          const tint = hashTint(x, y, z);
          for (const face of FACES) {
            if (wx.solid(x + face.n[0], y + face.n[1], z + face.n[2])) continue;
            const [ca, cb, cc] = face.corners;
            emitFace(data, wx, x, y, z, id, def, face, ca, cb, cc, tint);
          }
        }
      }
    }
    const buffer = chunk.buffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    chunk.count = data.length / 13;
    chunk.ready = true;
  }

  function emitFace(data, wx, x, y, z, id, def, face, ca, cb, cc, tint) {
    // Ambient occlusion, per corner, from the three neighbours around it on the face's plane.
    const [nx, ny, nz] = face.n;
    const tangents = [0, 1, 2].filter((a) => a !== face.axis);
    const cornerAO = [];
    for (const corner of [ca, cb, cc, [ca[0] + cc[0] - cb[0], ca[1] + cc[1] - cb[1], ca[2] + cc[2] - cb[2]]]) {
      const s1 = [0, 0, 0];
      const s2 = [0, 0, 0];
      s1[tangents[0]] = corner[tangents[0]] * 2 - 1;
      s2[tangents[1]] = corner[tangents[1]] * 2 - 1;
      const a = wx.solid(x + nx + s1[0], y + ny + s1[1], z + nz + s1[2]) ? 1 : 0;
      const b = wx.solid(x + nx + s2[0], y + ny + s2[1], z + nz + s2[2]) ? 1 : 0;
      const c = wx.solid(x + nx + s1[0] + s2[0], y + ny + s1[1] + s2[1], z + nz + s1[2] + s2[2]) ? 1 : 0;
      const value = a && b ? 0 : 3 - (a + b + c);
      cornerAO.push(0.46 + (value / 3) * 0.54);
    }
    const order = [0, 1, 2, 0, 2, 3];
    const corners = [ca, cb, cc, [ca[0] + cc[0] - cb[0], ca[1] + cc[1] - cb[1], ca[2] + cc[2] - cb[2]]];
    for (const k of order) {
      const corner = corners[k];
      const uv = FACE_UV[k];
      data.push(
        x + corner[0], y + corner[1], z + corner[2],
        face.n[0], face.n[1], face.n[2],
        def.color[0] * face.tint * tint, def.color[1] * face.tint * tint, def.color[2] * face.tint * tint,
        cornerAO[k],
        uv[0], uv[1],
        def.emissive,
      );
    }
  }

  // -------------------------------------------------------------------------------------------
  // Particles: vent bubbles, the swimmer's breath, mining debris, and marine snow.

  function addBubble(x, y, z, size = 5, color = [0.55, 0.95, 0.9], alpha = 0.55) {
    if (particles.length > 420) particles.shift();
    particles.push({ x, y, z, vx: (Math.random() - 0.5) * 0.35, vy: 0.7 + Math.random() * 1.2, vz: (Math.random() - 0.5) * 0.35, life: 0, max: 2.2 + Math.random() * 2.4, size, color, alpha });
  }

  function burst(x, y, z, color = [0.4, 0.95, 0.85], n = 10, speed = 2.2) {
    for (let i = 0; i < n; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const b = (Math.random() - 0.5) * 2;
      addBubble(x + (Math.random() - 0.5) * 0.8, y + (Math.random() - 0.5) * 0.8, z + (Math.random() - 0.5) * 0.8, 3 + Math.random() * 5, color, 0.7);
      const p = particles[particles.length - 1];
      p.vx = Math.cos(a) * speed * (0.4 + Math.random());
      p.vz = Math.sin(a) * speed * (0.4 + Math.random());
      p.vy = b * speed * 0.7 + 0.8;
      p.max = 0.8 + Math.random() * 1.4;
    }
  }

  function updateParticles(dt) {
    const camX = cameraEye[0];
    const camY = cameraEye[1];
    const camZ = cameraEye[2];
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 0.985;
      p.vz *= 0.985;
      p.vy += 0.25 * dt;
      if (p.life > p.max || p.y > SEA) particles.splice(i, 1);
    }
    if (!snow.length) {
      for (let i = 0; i < 280; i += 1) {
        snow.push({
          x: camX + (Math.random() - 0.5) * 46,
          y: 2 + Math.random() * (SEA - 2),
          z: camZ + (Math.random() - 0.5) * 46,
          drift: Math.random() * Math.PI * 2,
          size: 1 + Math.random() * 2.4,
        });
      }
    }
    for (const s of snow) {
      s.drift += dt * 0.2;
      s.x += Math.cos(s.drift) * 0.08 * dt;
      s.z += Math.sin(s.drift * 0.8) * 0.1 * dt;
      s.y -= 0.05 * dt;
      // Wrap the snow around the swimmer so the water always has depth in every direction.
      if (Math.abs(s.x - camX) > 24) s.x = camX + ((s.x - camX) > 0 ? -23 : 23);
      if (Math.abs(s.z - camZ) > 24) s.z = camZ + ((s.z - camZ) > 0 ? -23 : 23);
      if (s.y < 2) s.y = SEA - 2;
      if (Math.abs(s.y - camY) > 25) s.y = Math.max(2, Math.min(SEA - 1, camY + (s.y > camY ? -20 : 20)));
    }
  }

  // -------------------------------------------------------------------------------------------

  const cameraEye = [0, 0, 0];
  let cameraRight = [1, 0, 0];
  let cameraUp = [0, 1, 0];
  let clock = 0;

  function draw(game, dt) {
    ensureChunks(game.world);
    if (dirty.size > 0) {
      for (const chunk of dirty) buildChunk(chunk);
      dirty.clear();
    }
    resize();
    clock += dt;

    const cam = game.camera;
    cameraEye[0] = cam.x;
    cameraEye[1] = cam.y;
    cameraEye[2] = cam.z;
    const cp = Math.cos(cam.pitch);
    const forward = [-Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), -Math.cos(cam.yaw) * cp];
    const right = [Math.cos(cam.yaw), 0, -Math.sin(cam.yaw)];
    const up = [
      right[1] * forward[2] - right[2] * forward[1],
      right[2] * forward[0] - right[0] * forward[2],
      right[0] * forward[1] - right[1] * forward[0],
    ];
    cameraRight = right;
    cameraUp = up;
    const aspect = size.w / size.h;
    perspective(proj, (72 * Math.PI) / 180, aspect, 0.06, 170);
    lookAt(view, cameraEye, [cam.x + forward[0], cam.y + forward[1], cam.z + forward[2]], [0, 1, 0]);

    // v4: inside the trench the water itself is darker, clear colour included.
    const trench = game.inTrench ? 1 : 0;
    gl.clearColor(0.012 * (1 - 0.6 * trench), 0.075 * (1 - 0.68 * trench), 0.09 * (1 - 0.62 * trench), 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.disable(gl.BLEND);

    // Opaque blocks.
    gl.useProgram(blockProg.program);
    gl.uniformMatrix4fv(blockProg.uniform.uProj, false, proj);
    gl.uniformMatrix4fv(blockProg.uniform.uView, false, view);
    gl.uniform3fv(blockProg.uniform.uCam, cameraEye);
    gl.uniform1f(blockProg.uniform.uTime, clock);
    gl.uniform1f(blockProg.uniform.uSea, SEA);
    gl.uniform1f(blockProg.uniform.uMurk, game.murk / 100);
    gl.uniform1f(blockProg.uniform.uMurkColor, game.murk / 100);
    gl.uniform1f(blockProg.uniform.uTrench, trench);
    gl.uniform1f(blockProg.uniform.uLamp, 0.10 + 0.90 * Math.max(0, Math.min(1, game.glow / 100)));

    for (const chunk of chunks.values()) {
      if (!chunk.count) continue;
      const dx = chunk.center[0] - cam.x;
      const dy = chunk.center[1] - cam.y;
      const dz = chunk.center[2] - cam.z;
      if (dx * dx + dy * dy + dz * dz > 120 * 120) continue;
      const r = 15.5;
      // Cheap frustum test against the camera's forward plane.
      if (dx * forward[0] + dy * forward[1] + dz * forward[2] < -r) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, chunk.buffer);
      const stride = 13 * 4;
      gl.enableVertexAttribArray(blockProg.attrib.aPos);
      gl.vertexAttribPointer(blockProg.attrib.aPos, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(blockProg.attrib.aNormal);
      gl.vertexAttribPointer(blockProg.attrib.aNormal, 3, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(blockProg.attrib.aColor);
      gl.vertexAttribPointer(blockProg.attrib.aColor, 3, gl.FLOAT, false, stride, 24);
      gl.enableVertexAttribArray(blockProg.attrib.aAO);
      gl.vertexAttribPointer(blockProg.attrib.aAO, 1, gl.FLOAT, false, stride, 36);
      gl.enableVertexAttribArray(blockProg.attrib.aUV);
      gl.vertexAttribPointer(blockProg.attrib.aUV, 2, gl.FLOAT, false, stride, 40);
      gl.enableVertexAttribArray(blockProg.attrib.aGlow);
      gl.vertexAttribPointer(blockProg.attrib.aGlow, 1, gl.FLOAT, false, stride, 48);
      gl.drawArrays(gl.TRIANGLES, 0, chunk.count);
    }
    // v4: the leviathan, mid-sweep, as its own dark cube pass with a pale belly.
    drawLeviathan(game);
    // Blocks sliding up through their buoyancy step: one eased cube each, with a wobble.
    drawDrifting(game.drift);
    gl.disableVertexAttribArray(blockProg.attrib.aNormal);
    gl.disableVertexAttribArray(blockProg.attrib.aColor);
    gl.disableVertexAttribArray(blockProg.attrib.aAO);
    gl.disableVertexAttribArray(blockProg.attrib.aUV);
    gl.disableVertexAttribArray(blockProg.attrib.aGlow);

    // The water plane, from below or above.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(waterProg.program);
    gl.uniformMatrix4fv(waterProg.uniform.uProj, false, proj);
    gl.uniformMatrix4fv(waterProg.uniform.uView, false, view);
    gl.uniform1f(waterProg.uniform.uTime, clock);
    gl.uniform3fv(waterProg.uniform.uCam, cameraEye);
    gl.uniform1f(waterProg.uniform.uMurk, game.murk / 100);
    gl.uniform1f(waterProg.uniform.uTrench, trench);
    gl.bindBuffer(gl.ARRAY_BUFFER, waterBuffer);
    gl.enableVertexAttribArray(waterProg.attrib.aPos);
    gl.vertexAttribPointer(waterProg.attrib.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.disableVertexAttribArray(waterProg.attrib.aPos);

    // Beacons: a soft halo, a light shaft from the dais, and a little ring at the surface when raised.
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.useProgram(glowProg.program);
    gl.uniformMatrix4fv(glowProg.uniform.uProj, false, proj);
    gl.uniformMatrix4fv(glowProg.uniform.uView, false, view);
    gl.uniform3fv(glowProg.uniform.uRight, right);
    gl.uniform3fv(glowProg.uniform.uUp, up);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.enableVertexAttribArray(glowProg.attrib.aCorner);
    gl.vertexAttribPointer(glowProg.attrib.aCorner, 2, gl.FLOAT, false, 0, 0);
    for (const b of game.beacons) {
      const warm = b.state === 'raised';
      const guide = !warm && game.guide?.beacon === b;
      // v5: the instant a beacon lights, its halo pops with an ease-out-back overshoot and settles.
      if (warm && b.__litAt === undefined) b.__litAt = clock;
      const settle = warm && b.__litAt !== undefined ? Math.min(1, (clock - b.__litAt) / 0.55) : 1;
      const pop = warm ? easeOutBack(settle) : 1;
      const warmSize = 1.5 * (0.4 + 0.6 * pop) + 0.2 * Math.sin(clock * 2 + b.spin);
      gl.uniform3f(glowProg.uniform.uCenter, b.x, b.y, b.z);
      gl.uniform1f(glowProg.uniform.uSize, warm
        ? warmSize
        : (guide ? 1.75 + 0.3 * Math.sin(clock * 3.1 + b.spin) : 1.15 + 0.18 * Math.sin(clock * 2.4 + b.spin)));
      gl.uniform3f(glowProg.uniform.uColor, warm ? 0.55 : (guide ? 0.72 : 0.35), warm ? 1.0 : (guide ? 1.0 : 0.95), warm ? 0.72 : (guide ? 0.9 : 0.82));
      gl.uniform1f(glowProg.uniform.uAlpha, warm ? 0.5 + 0.35 * Math.min(1, pop) : (guide ? 1.0 : 0.65));
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    // Pearls: a tiny warm core and a soft halo, bobbing in the current. Golden pearls burn amber,
    // with a slow second halo so they read as a different, richer find from across the murk.
    if (game.pearls) {
      for (const p of game.pearls) {
        if (p.taken) continue;
        const gold = Boolean(p.gold);
        const bob = Math.sin(clock * 1.4 + p.phase) * 0.12;
        gl.uniform3f(glowProg.uniform.uCenter, p.x, p.y + bob, p.z);
        gl.uniform3f(glowProg.uniform.uColor, 1.0, gold ? 0.76 : 0.94, gold ? 0.26 : 0.78);
        gl.uniform1f(glowProg.uniform.uSize, (gold ? 1.45 : 0.88) + 0.14 * Math.sin(clock * 2 + p.phase));
        gl.uniform1f(glowProg.uniform.uAlpha, gold ? 0.42 : 0.28);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.uniform1f(glowProg.uniform.uSize, gold ? 0.62 : 0.42);
        gl.uniform1f(glowProg.uniform.uAlpha, 1.0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        if (gold) {
          const ring = 0.9 + 0.22 * Math.sin(clock * 1.3 + p.phase);
          gl.uniform1f(glowProg.uniform.uSize, ring);
          gl.uniform1f(glowProg.uniform.uAlpha, 0.16);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        }
      }
    }

    // v4 MEGA pearls: the richest light in the game — an amber core inside two slow halos.
    if (game.megas) {
      for (const p of game.megas) {
        if (p.taken) continue;
        const bob = Math.sin(clock * 1.1 + p.phase) * 0.18;
        gl.uniform3f(glowProg.uniform.uCenter, p.x, p.y + bob, p.z);
        gl.uniform3f(glowProg.uniform.uColor, 1.0, 0.70, 0.20);
        gl.uniform1f(glowProg.uniform.uSize, 2.9 + 0.35 * Math.sin(clock * 1.2 + p.phase));
        gl.uniform1f(glowProg.uniform.uAlpha, 0.30);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.uniform1f(glowProg.uniform.uSize, 1.6 + 0.2 * Math.sin(clock * 1.7 + p.phase));
        gl.uniform1f(glowProg.uniform.uAlpha, 0.22);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.uniform1f(glowProg.uniform.uSize, 1.0);
        gl.uniform1f(glowProg.uniform.uAlpha, 1.0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.uniform1f(glowProg.uniform.uSize, 1.9 + 0.3 * Math.sin(clock * 0.9 + p.phase));
        gl.uniform1f(glowProg.uniform.uAlpha, 0.12);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }

    // Unlooted crates glint amber: a quiet invitation to bump into one while it drifts.
    if (game.crates) {
      for (const c of game.crates) {
        if (c.looted) continue;
        gl.uniform3f(glowProg.uniform.uCenter, c.x, c.y + 0.3, c.z);
        gl.uniform3f(glowProg.uniform.uColor, 1.0, 0.82, 0.42);
        gl.uniform1f(glowProg.uniform.uSize, 1.25 + 0.18 * Math.sin(clock * 2.6 + c.x + c.z));
        gl.uniform1f(glowProg.uniform.uAlpha, 0.22);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }
    // v4: the anglerfish's lure and eyes are the only bright things on the sweep.
    if (game.leviathan && game.leviathan.state === 'passing') {
      const lv = game.leviathan;
      const fl = Math.hypot(lv.dirX, lv.dirZ) || 1;
      const fx = lv.dirX / fl;
      const fz = lv.dirZ / fl;
      const rx = fz;
      const rz = -fx;
      // v5: an eased heartbeat pulse rather than a linear throb (sine squared, never linear).
      const pbeat = 0.5 + 0.5 * Math.cos(clock * 4.2);
      const pulse = 0.88 + 0.18 * pbeat * pbeat;
      // The lure: a wide halo, a bright globe and a hot core, hung at the tip of the (now thicker)
      // stalk. Big enough to read as the creature's lamp at twenty blocks, not a distant speck.
      gl.uniform3f(glowProg.uniform.uCenter, lv.x + fx * 5.6, lv.y + 2.6, lv.z + fz * 5.6);
      gl.uniform3f(glowProg.uniform.uColor, 0.80, 1.0, 0.76);
      gl.uniform1f(glowProg.uniform.uSize, 4.6 * pulse);
      gl.uniform1f(glowProg.uniform.uAlpha, 0.30);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.uniform1f(glowProg.uniform.uSize, 2.0 * pulse);
      gl.uniform1f(glowProg.uniform.uAlpha, 0.95);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.uniform1f(glowProg.uniform.uSize, 0.85);
      gl.uniform1f(glowProg.uniform.uAlpha, 1.0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      // A pair of amber eyes on the front of the head, just proud of its surface so the head cube
      // cannot occlude them. Both stay on the face in the shot's three-quarter pose.
      for (const side of [-1, 1]) {
        gl.uniform3f(
          glowProg.uniform.uCenter,
          lv.x + fx * 4.0 + rx * 1.35 * side,
          lv.y + 0.7,
          lv.z + fz * 4.0 + rz * 1.35 * side,
        );
        gl.uniform3f(glowProg.uniform.uColor, 1.0, 0.62, 0.18);
        gl.uniform1f(glowProg.uniform.uSize, 1.6);
        gl.uniform1f(glowProg.uniform.uAlpha, 0.35);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.uniform1f(glowProg.uniform.uSize, 0.78);
        gl.uniform1f(glowProg.uniform.uAlpha, 1.0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      // Bioluminescent spots trace both flanks, just outside the body surface, so the whole
      // silhouette reads even against the dark reef wall.
      for (let i = 0; i < 7; i += 1) {
        const along = -5.6 + i * 1.4;
        for (const side of [-1, 1]) {
          gl.uniform3f(
            glowProg.uniform.uCenter,
            lv.x + fx * along + rx * 2.5 * side,
            lv.y + 1.55,
            lv.z + fz * along + rz * 2.5 * side,
          );
          gl.uniform3f(glowProg.uniform.uColor, 0.42, 1.0, 0.84);
          gl.uniform1f(glowProg.uniform.uSize, 0.5 + 0.1 * Math.sin(clock * 2 + i));
          gl.uniform1f(glowProg.uniform.uAlpha, 0.9);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        }
      }
    }
    gl.disableVertexAttribArray(glowProg.attrib.aCorner);

    gl.useProgram(beamProg.program);
    gl.uniformMatrix4fv(beamProg.uniform.uProj, false, proj);
    gl.uniformMatrix4fv(beamProg.uniform.uView, false, view);
    gl.uniform3fv(beamProg.uniform.uRight, right);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.enableVertexAttribArray(beamProg.attrib.aCorner);
    gl.vertexAttribPointer(beamProg.attrib.aCorner, 2, gl.FLOAT, false, 0, 0);
    for (const b of game.beacons) {
      const base = Math.min(b.baseY - 2.1, b.y - 0.4);
      gl.uniform3f(beamProg.uniform.uBase, b.x, base, b.z);
      gl.uniform1f(beamProg.uniform.uHeight, Math.max(0.2, SEA - base));
      gl.uniform1f(beamProg.uniform.uWidth, 1.1);
      const guide = b.state !== 'raised' && game.guide?.beacon === b;
      gl.uniform1f(beamProg.uniform.uWidth, guide ? 1.5 : 1.1);
      gl.uniform3f(beamProg.uniform.uColor, guide ? 0.6 : 0.2, 0.9, guide ? 0.85 : 0.75);
      gl.uniform1f(beamProg.uniform.uAlpha, b.state === 'raised' ? 0.16 : (guide ? 0.2 : 0.11));
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    // Updraft currents: a soft, breathing column of bright water, so the lift is visible before
    // the swimmer is in it. The bubbles rising inside are the secondary layer (emitAmbient).
    if (game.updrafts) {
      for (const c of game.updrafts) {
        const pulse = 0.75 + 0.25 * Math.sin(clock * 1.1 + c.phase);
        gl.uniform3f(beamProg.uniform.uBase, c.x, c.base, c.z);
        gl.uniform1f(beamProg.uniform.uHeight, Math.max(1, c.top - c.base));
        gl.uniform1f(beamProg.uniform.uWidth, c.radius * 1.15);
        gl.uniform3f(beamProg.uniform.uColor, 0.38, 0.98, 0.86);
        gl.uniform1f(beamProg.uniform.uAlpha, 0.085 * pulse);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }
    gl.disableVertexAttribArray(beamProg.attrib.aCorner);

    // Sun shafts: drawn only while the eye is under water, fading with the murk.
    if (cam.y < SEA - 0.2) {
      gl.useProgram(rayProg.program);
      gl.uniformMatrix4fv(rayProg.uniform.uProj, false, proj);
      gl.uniformMatrix4fv(rayProg.uniform.uView, false, view);
      gl.uniform3fv(rayProg.uniform.uRight, right);
      gl.uniform1f(rayProg.uniform.uTime, clock);
      gl.uniform3f(rayProg.uniform.uColor, 0.55, 0.95, 0.9);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
      gl.enableVertexAttribArray(rayProg.attrib.aCorner);
      gl.vertexAttribPointer(rayProg.attrib.aCorner, 2, gl.FLOAT, false, 0, 0);
      const depthFade = Math.max(0.25, Math.min(1, (SEA - cam.y) / 14));
      // Ambient layer of the leviathan pass: the god rays dim while it crosses the reef.
      const rayDim = game.leviathan && (game.leviathan.state === 'passing' || game.leviathan.state === 'warning')
        ? (game.leviathan.state === 'passing' ? 0.55 : 0.8)
        : 1;
      for (let i = 0; i < RAYS.length; i += 1) {
        const ray = RAYS[i];
        const sway = Math.sin(clock * 0.11 + i * 1.7) * 2.4;
        const bx = Math.round(cam.x / 8) * 8 + ray.dx + sway;
        const bz = Math.round(cam.z / 8) * 8 + ray.dz + Math.cos(clock * 0.09 + i * 2.1) * 1.8;
        gl.uniform3f(rayProg.uniform.uBase, bx, 0, bz);
        gl.uniform1f(rayProg.uniform.uHeight, SEA + 1);
        gl.uniform1f(rayProg.uniform.uWidth, ray.w);
        gl.uniform1f(rayProg.uniform.uAlpha, ray.a * depthFade * rayDim * (1 - 0.55 * Math.min(1, game.murk / 100)));
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      gl.disableVertexAttribArray(rayProg.attrib.aCorner);
    }

    // Bubbles and marine snow.
    gl.useProgram(particleProg.program);
    gl.uniformMatrix4fv(particleProg.uniform.uProj, false, proj);
    gl.uniformMatrix4fv(particleProg.uniform.uView, false, view);
    drawParticles(particles, particleBuffer);
    drawParticles(snow.map((s) => ({ pos: [s.x, s.y, s.z], size: s.size, alpha: 0.18, color: [0.6, 0.9, 0.88] })), snowBuffer);

    // Target outline.
    if (game.target) {
      gl.useProgram(lineProg.program);
      gl.uniformMatrix4fv(lineProg.uniform.uProj, false, proj);
      gl.uniformMatrix4fv(lineProg.uniform.uView, false, view);
      gl.uniform4f(lineProg.uniform.uColor, 1.0, 0.55, 0.4, 0.85);
      drawOutline(game.target);
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  /**
   * One leopard-sized cube in the creature's frame: +z along its heading, +x to its right, +y up.
   * Faces and normals are rotated into that frame so the cubes read as one body, not a pile.
   */
  function emitLevCube(data, cx, cy, cz, hx, hy, hz, fx, fz, rx, rz, color, emissive) {
    for (const face of FACES) {
      const [ca, cb, cc] = face.corners;
      const corners = [ca, cb, cc, [ca[0] + cc[0] - cb[0], ca[1] + cc[1] - cb[1], ca[2] + cc[2] - cb[2]]];
      const n = face.n;
      const nx = rx * n[0] + fx * n[2];
      const ny = n[1];
      const nz = rz * n[0] + fz * n[2];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const c = corners[k];
        const lx = (c[0] - 0.5) * 2 * hx;
        const ly = (c[1] - 0.5) * 2 * hy;
        const lz = (c[2] - 0.5) * 2 * hz;
        const uv = FACE_UV[k];
        data.push(
          cx + rx * lx + fx * lz, cy + ly, cz + rz * lx + fz * lz,
          nx, ny, nz,
          color[0] * face.tint, color[1] * face.tint, color[2] * face.tint,
          1.0,
          uv[0], uv[1],
          emissive,
        );
      }
    }
  }

  /** The leviathan: a giant anglerfish built from ~10 large dark cubes, a pale belly and a lure. */
  function drawLeviathan(game) {
    const lv = game.leviathan;
    if (!lv || lv.state !== 'passing') return;
    const fl = Math.hypot(lv.dirX, lv.dirZ) || 1;
    const fx = lv.dirX / fl;
    const fz = lv.dirZ / fl;
    const rx = fz;
    const rz = -fx;
    const dark = [0.31, 0.41, 0.43];
    const dark2 = [0.37, 0.48, 0.50];
    const belly = [0.88, 0.97, 0.90];
    const fin = [0.24, 0.34, 0.36];
    leviathanData.length = 0;
    const part = (fwd, up, side, hx, hy, hz, color, glow = 0) => {
      emitLevCube(
        leviathanData,
        lv.x + fx * fwd + rx * side,
        lv.y + up,
        lv.z + fz * fwd + rz * side,
        hx, hy, hz, fx, fz, rx, rz, color, glow,
      );
    };
    part(-1.4, 0, 0, 2.15, 1.75, 3.2, dark, 0.05); // body
    part(-4.6, 0, 0, 1.25, 1.05, 1.5, fin, 0.03); // rear taper toward the tail
    part(1.9, 0.15, 0, 2.1, 1.6, 2.0, dark2, 0.07); // head
    part(2.5, -1.55, 0, 1.75, 0.5, 1.75, dark, 0.03); // lower jaw, proud of the head
    part(0.2, -1.5, 0, 1.5, 0.6, 2.8, belly, 0.18); // pale belly
    part(-5.9, 0.1, 0, 0.18, 2.5, 1.3, fin); // tail fin
    part(-1.4, 2.05, 0, 0.18, 0.95, 1.5, fin); // dorsal fin
    part(3.4, 2.1, 0, 0.18, 0.38, 2.2, fin); // lure stalk arcing over the jaw
    part(-1.8, -1.6, 1.95, 0.15, 0.8, 1.3, fin); // pectoral fins
    part(-1.8, -1.6, -1.95, 0.15, 0.8, 1.3, fin);
    // A row of pale teeth standing proud of the jaw, so the mouth reads even in the murk.
    for (let i = 0; i < 6; i += 1) part(4.15, -1.0, -1.5 + i * 0.6, 0.11, 0.26, 0.12, belly, 0.6);

    gl.bindBuffer(gl.ARRAY_BUFFER, leviathanBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(leviathanData), gl.DYNAMIC_DRAW);
    const stride = 13 * 4;
    gl.enableVertexAttribArray(blockProg.attrib.aPos);
    gl.vertexAttribPointer(blockProg.attrib.aPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(blockProg.attrib.aNormal);
    gl.vertexAttribPointer(blockProg.attrib.aNormal, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(blockProg.attrib.aColor);
    gl.vertexAttribPointer(blockProg.attrib.aColor, 3, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(blockProg.attrib.aAO);
    gl.vertexAttribPointer(blockProg.attrib.aAO, 1, gl.FLOAT, false, stride, 36);
    gl.enableVertexAttribArray(blockProg.attrib.aUV);
    gl.vertexAttribPointer(blockProg.attrib.aUV, 2, gl.FLOAT, false, stride, 40);
    gl.enableVertexAttribArray(blockProg.attrib.aGlow);
    gl.vertexAttribPointer(blockProg.attrib.aGlow, 1, gl.FLOAT, false, stride, 48);
    gl.drawArrays(gl.TRIANGLES, 0, leviathanData.length / 13);
  }

  /** One eased cube per drifting block, using the same shader and vertex layout as the chunks. */
  function drawDrifting(list) {
    if (!list || !list.length) return;
    driftData.length = 0;
    for (const b of list) {
      const def = BLOCKS[b.id];
      const tint = hashTint(b.x, b.y, b.z);
      const bx = b.x + Math.sin(clock * 3.4 + b.z * 1.7) * 0.035;
      const by = b.y + b.offset;
      const bz = b.z + Math.cos(clock * 3.1 + b.x * 1.9) * 0.03;
      for (const face of FACES) {
        const [ca, cb, cc] = face.corners;
        const corners = [ca, cb, cc, [ca[0] + cc[0] - cb[0], ca[1] + cc[1] - cb[1], ca[2] + cc[2] - cb[2]]];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          const corner = corners[k];
          const uv = FACE_UV[k];
          driftData.push(
            bx + corner[0], by + corner[1], bz + corner[2],
            face.n[0], face.n[1], face.n[2],
            def.color[0] * face.tint * tint, def.color[1] * face.tint * tint, def.color[2] * face.tint * tint,
            1.0,
            uv[0], uv[1],
            def.emissive,
          );
        }
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, driftBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(driftData), gl.DYNAMIC_DRAW);
    const stride = 13 * 4;
    gl.enableVertexAttribArray(blockProg.attrib.aPos);
    gl.vertexAttribPointer(blockProg.attrib.aPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(blockProg.attrib.aNormal);
    gl.vertexAttribPointer(blockProg.attrib.aNormal, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(blockProg.attrib.aColor);
    gl.vertexAttribPointer(blockProg.attrib.aColor, 3, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(blockProg.attrib.aAO);
    gl.vertexAttribPointer(blockProg.attrib.aAO, 1, gl.FLOAT, false, stride, 36);
    gl.enableVertexAttribArray(blockProg.attrib.aUV);
    gl.vertexAttribPointer(blockProg.attrib.aUV, 2, gl.FLOAT, false, stride, 40);
    gl.enableVertexAttribArray(blockProg.attrib.aGlow);
    gl.vertexAttribPointer(blockProg.attrib.aGlow, 1, gl.FLOAT, false, stride, 48);
    gl.drawArrays(gl.TRIANGLES, 0, driftData.length / 13);
  }

  function drawParticles(list, buffer) {
    if (!list.length) return;
    const data = [];
    for (const p of list) {
      const pos = p.pos ?? [p.x, p.y, p.z];
      const t = p.pos ? 1 : Math.max(0, 1 - p.life / p.max);
      data.push(pos[0], pos[1], pos[2], p.size, (p.alpha ?? 0.6) * (p.pos ? 1 : t), p.color[0], p.color[1], p.color[2]);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(particleProg.attrib.aPos);
    gl.vertexAttribPointer(particleProg.attrib.aPos, 3, gl.FLOAT, false, 8 * 4, 0);
    gl.enableVertexAttribArray(particleProg.attrib.aSize);
    gl.vertexAttribPointer(particleProg.attrib.aSize, 1, gl.FLOAT, false, 8 * 4, 12);
    gl.enableVertexAttribArray(particleProg.attrib.aAlpha);
    gl.vertexAttribPointer(particleProg.attrib.aAlpha, 1, gl.FLOAT, false, 8 * 4, 16);
    gl.enableVertexAttribArray(particleProg.attrib.aColor);
    gl.vertexAttribPointer(particleProg.attrib.aColor, 3, gl.FLOAT, false, 8 * 4, 20);
    gl.drawArrays(gl.POINTS, 0, data.length / 8);
    gl.disableVertexAttribArray(particleProg.attrib.aSize);
    gl.disableVertexAttribArray(particleProg.attrib.aAlpha);
    gl.disableVertexAttribArray(particleProg.attrib.aColor);
  }

    // A crisp outline made from 12 short lines, rebuilt into a small buffer for the aimed block.
  const outlineBuffer = gl.createBuffer();
  function drawOutline(t) {
    const e = 0.006;
    const x0 = t.x - e;
    const y0 = t.y - e;
    const z0 = t.z - e;
    const x1 = t.x + 1 + e;
    const y1 = t.y + 1 + e;
    const z1 = t.z + 1 + e;
    const v = [];
    const seg = (a, b) => v.push(...a, ...b);
    seg([x0, y0, z0], [x1, y0, z0]);
    seg([x1, y0, z0], [x1, y0, z1]);
    seg([x1, y0, z1], [x0, y0, z1]);
    seg([x0, y0, z1], [x0, y0, z0]);
    seg([x0, y1, z0], [x1, y1, z0]);
    seg([x1, y1, z0], [x1, y1, z1]);
    seg([x1, y1, z1], [x0, y1, z1]);
    seg([x0, y1, z1], [x0, y1, z0]);
    seg([x0, y0, z0], [x0, y1, z0]);
    seg([x1, y0, z0], [x1, y1, z0]);
    seg([x1, y0, z1], [x1, y1, z1]);
    seg([x0, y0, z1], [x0, y1, z1]);
    gl.bindBuffer(gl.ARRAY_BUFFER, outlineBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(lineProg.attrib.aPos);
    gl.vertexAttribPointer(lineProg.attrib.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.LINES, 0, v.length / 3);
    gl.disableVertexAttribArray(lineProg.attrib.aPos);
  }

  function emitAmbient(dt, game) {
    // A steady stream from every vent, plus the swimmer's own breath.
    for (const vent of game.world.vents) {
      if (Math.random() < dt * 6) addBubble(vent.x + (Math.random() - 0.5) * 1.4, vent.y + 0.2, vent.z + (Math.random() - 0.5) * 1.4, 2 + Math.random() * 3, [0.62, 0.98, 0.92], 0.5);
    }
    // Updraft columns: bubbles climbing the whole column, densest at its base. Ambient layer.
    if (game.updrafts) {
      for (const c of game.updrafts) {
        if (Math.random() < dt * 9) {
          addBubble(
            c.x + (Math.random() - 0.5) * c.radius * 1.6,
            c.base + Math.random() * Math.max(2, (c.top - c.base) * 0.55),
            c.z + (Math.random() - 0.5) * c.radius * 1.6,
            1.6 + Math.random() * 3,
            [0.5, 1, 0.9],
            0.42,
          );
          const p = particles[particles.length - 1];
          p.vy += 1.6 + Math.random() * 1.6;
        }
      }
    }
    // Golden pearls shed a slow shimmer of bubbles — a hint of treasure in the dark.
    if (game.pearls) {
      for (const p of game.pearls) {
        if (p.taken || !p.gold) continue;
        if (Math.random() < dt * 3) addBubble(p.x + (Math.random() - 0.5) * 0.7, p.y - 0.2, p.z + (Math.random() - 0.5) * 0.7, 1.4 + Math.random() * 1.8, [1, 0.8, 0.4], 0.4);
      }
    }
    if (game.mode === 'play' && Math.random() < dt * 2.2) {
      const eye = cameraEye;
      addBubble(eye[0] + Math.cos(game.camera.yaw) * 0.35, eye[1] - 0.35, eye[2] - Math.sin(game.camera.yaw) * 0.35, 2 + Math.random() * 2.4, [0.7, 0.95, 0.95], 0.4);
    }
  }

  return {
    draw,
    resize,
    addBubble,
    burst,
    updateParticles,
    emitAmbient,
    get chunks() {
      return chunks;
    },
  };
}

// The water plane's height is shared with the game and the HUD's depth readout.
export const WATER_LEVEL = SEA;

// The palette the HUD and the renderer share.
export const palette = PALETTE;
