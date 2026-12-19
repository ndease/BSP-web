// WebGL2 port of BSP-1's Metal 3D preview (Sources/BSP1/Viewport3D/Renderer3D.swift and
// Shaders3D.swift). Geometry comes from the core's `scene.build` (SceneMesh.swift); textures are
// uploaded as palette indices + coverage and coloured through COLORMAP, as in the original.

import { core } from '../core/core'
import type { SceneInfo, SceneSprite } from '../core/types'

const VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec2 aUV;
layout(location=2) in float aLight;
layout(location=3) in float aSurface;
uniform mat4 uViewProj;
uniform float uScroll;
out vec2 vUV; out float vLight; out vec3 vWorld; out float vDist; flat out float vSurface;
void main() {
  vec4 w = vec4(aPos, 1.0);
  gl_Position = uViewProj * w;
  vUV = vec2(aUV.x + uScroll, aUV.y);
  vLight = aLight; vWorld = aPos; vDist = gl_Position.w; vSurface = aSurface;
}`

const FS = `#version 300 es
precision highp float;
precision highp usampler2D;
in vec2 vUV; in float vLight; in vec3 vWorld; in float vDist; flat in float vSurface;
uniform sampler2D uTex;       // RG8: palette index, coverage
uniform sampler2D uCmap;      // 256x34 RGBA
uniform sampler2D uFlags;     // R8 per-surface selected flag, 1024 wide
uniform vec3 uCamPos;
uniform vec4 uParams;         // x visibility, y sky texture height, z fullbright, w unused
uniform vec3 uSkyTop;
uniform vec3 uHover;          // x hovered surface id, y glow, z flag table size
uniform vec4 uHoverTint;
uniform vec4 uSelTint;
out vec4 frag;
vec4 cmap(float idx, float row) { return texelFetch(uCmap, ivec2(int(idx), int(row)), 0); }
void main() {
  vec4 c;
  if (vLight < 0.0) {
    vec3 d = vWorld - uCamPos;
    float ang = atan(d.y, d.x);
    float horiz = max(length(d.xy), 0.001);
    float t = clamp(d.z / horiz, -1.5, 3.0);
    float su = -ang / 6.2831853 * 4.0;
    float row = 100.0 - 160.0 * t;
    vec4 s = texture(uTex, vec2(su, row / uParams.y));
    vec3 rgb = cmap(floor(s.r * 255.0 + 0.5), 0.0).rgb;
    rgb = mix(rgb, uSkyTop, smoothstep(20.0, -36.0, row));
    float below = smoothstep(uParams.y - 24.0, uParams.y + 48.0, row);
    frag = vec4(mix(rgb, vec3(14.0, 14.0, 15.0) / 255.0, below), 1.0);
    return;
  }
  vec4 t = texture(uTex, vUV);
  if (t.g < 0.5) discard;
  float idx = floor(t.r * 255.0 + 0.5);
  if (uParams.z > 0.5) {
    c = cmap(idx, 0.0);
  } else {
    // Doom lighting (GZDoom software light mode), as in BSP-1's Metal shader.
    float L = vLight * 255.0;
    float z = max(vDist, 1.0);
    float vis = min(uParams.x / z, 24.0 / 32.0);
    float shade = 2.0 - (L + 12.0) / 128.0;
    float ls = clamp(shade - vis, 0.0, 31.0 / 32.0);
    c = cmap(idx, min(floor(ls * 32.0), 31.0));
  }
  int sid = int(vSurface + 0.5);
  if (sid > 0 && float(sid) < uHover.z && texelFetch(uFlags, ivec2(sid % 1024, sid / 1024), 0).r > 0.5) {
    c.rgb = mix(c.rgb, uSelTint.rgb, uSelTint.w);
  }
  if (uHover.x > 0.5 && abs(vSurface - uHover.x) < 0.5) c.rgb = mix(c.rgb, uHoverTint.rgb, uHover.y);
  frag = vec4(c.rgb, 1.0);
}`

export interface Camera {
  x: number; y: number; z: number
  /** Degrees, Doom convention: 0 = east, counter-clockwise. */
  yaw: number
  pitch: number
  fov: number
}

export function forward(c: Camera) {
  const y = c.yaw * Math.PI / 180, p = c.pitch * Math.PI / 180
  return [Math.cos(y) * Math.cos(p), Math.sin(y) * Math.cos(p), Math.sin(p)]
}

/** Column-major view-projection (BSP-1: Camera3D.viewProjection). */
export function viewProjection(c: Camera, aspect: number, near = 4, far = 32768): Float32Array {
  const f = forward(c)
  const yr = c.yaw * Math.PI / 180
  const r = [Math.sin(yr), -Math.cos(yr), 0]
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]
  const e = [c.x, c.y, c.z]
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const view = [ // rows
    [r[0], r[1], r[2], -dot(r, e)],
    [u[0], u[1], u[2], -dot(u, e)],
    [-f[0], -f[1], -f[2], dot(f, e)],
    [0, 0, 0, 1],
  ]
  const ys = 1 / Math.tan(c.fov * Math.PI / 360), xs = ys / aspect
  const proj = [
    [xs, 0, 0, 0],
    [0, ys, 0, 0],
    [0, 0, (far + near) / (near - far), 2 * near * far / (near - far)],
    [0, 0, -1, 0],
  ]
  const out = new Float32Array(16)
  for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) {
    let s = 0
    for (let k = 0; k < 4; k++) s += proj[row][k] * view[k][col]
    out[col * 4 + row] = s
  }
  return out
}

interface Tex { tex: WebGLTexture; width: number; height: number }

export class Renderer3D {
  private gl: WebGL2RenderingContext
  private prog: WebGLProgram
  private u: Record<string, WebGLUniformLocation | null> = {}
  private vao: WebGLVertexArrayObject
  private sceneBuf: WebGLBuffer
  private spriteBuf: WebGLBuffer
  private textures = new Map<string, Tex>()
  private missing: Tex
  private cmap: WebGLTexture
  private flags: WebGLTexture
  private scene: SceneInfo | null = null
  private sceneVerts = 0
  private skyTop: [number, number, number] = [0.5, 0.5, 0.5]
  private palette: number[] = []
  hover = 0
  fullbright = false

  readonly canvas: HTMLCanvasElement

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', { antialias: false })
    if (!gl) throw new Error('This browser has no WebGL2')
    this.gl = gl
    this.prog = link(gl, VS, FS)
    for (const n of ['uViewProj', 'uScroll', 'uTex', 'uCmap', 'uFlags', 'uCamPos', 'uParams', 'uSkyTop', 'uHover', 'uHoverTint', 'uSelTint']) {
      this.u[n] = gl.getUniformLocation(this.prog, n)
    }
    this.vao = gl.createVertexArray()!
    this.sceneBuf = gl.createBuffer()!
    this.spriteBuf = gl.createBuffer()!
    this.missing = this.indexTexture(2, 2, new Uint8Array([4, 255, 0, 0, 0, 0, 4, 255]))
    this.cmap = gl.createTexture()!
    this.flags = gl.createTexture()!
    this.setSelectedSurfaces([], 1)
  }

  private indexTexture(w: number, h: number, bytes: Uint8Array): Tex {
    const gl = this.gl
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, w, h, 0, gl.RG, gl.UNSIGNED_BYTE, bytes)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
    return { tex, width: w, height: h }
  }

  /** Re-uploads palette-dependent data. Call when resources change. */
  loadResources(palette: number[]) {
    const gl = this.gl
    this.palette = palette
    for (const t of this.textures.values()) gl.deleteTexture(t.tex)
    this.textures.clear()
    const r = core().call('res.colormap', {})
    gl.bindTexture(gl.TEXTURE_2D, this.cmap)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 34, 0, gl.RGBA, gl.UNSIGNED_BYTE, r.blobs[r.result.blob])
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  }

  private texture(key: string): Tex {
    const hit = this.textures.get(key)
    if (hit) return hit
    const kind = key.slice(0, 2)
    let name = key.slice(2)
    if (name.endsWith('#S')) name = name.slice(0, -2)
    const req = kind === 'F:' ? 'flat' : kind === 'S:' ? 'sprite' : 'texture'
    let t = this.missing
    try {
      const r = core().call('res.picture', { kind: req, name, indexed: true })
      if (r.result) {
        t = this.indexTexture(r.result.width, r.result.height, r.blobs[r.result.pixels.blob])
        if (kind === 'K:') {
          this.computeSkyTop(r.blobs[r.result.pixels.blob], r.result.width)
          this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.CLAMP_TO_EDGE)
        }
      }
    } catch (e) { console.warn(e) }
    this.textures.set(key, t)
    return t
  }

  private computeSkyTop(px: Uint8Array, width: number) {
    let r = 0, g = 0, b = 0, n = 0
    for (let i = 0; i < Math.min(px.length / 2, width * 4); i++) {
      if (px[i * 2 + 1] < 128) continue
      const c = px[i * 2] * 3
      r += this.palette[c] ?? 128; g += this.palette[c + 1] ?? 128; b += this.palette[c + 2] ?? 128; n++
    }
    if (n) this.skyTop = [r / n / 255, g / n / 255, b / n / 255]
  }

  /** Rebuilds the level geometry from the core. */
  buildScene() {
    const gl = this.gl
    const r = core().call('scene.build', {})
    this.scene = r.result
    const bytes = r.blobs[r.result.vertices.blob]
    this.sceneVerts = bytes.length / 28
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sceneBuf)
    gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW)
    this.texture(r.result.skyKey)
  }

  get sprites(): SceneSprite[] { return this.scene?.sprites ?? [] }
  get surfaceCount() { return this.scene?.surfaceCount ?? 1 }

  setSelectedSurfaces(ids: number[], count: number) {
    const gl = this.gl
    const w = 1024, h = Math.max(1, Math.ceil(count / w))
    const data = new Uint8Array(w * h)
    for (const id of ids) if (id < data.length) data[id] = 255
    gl.bindTexture(gl.TEXTURE_2D, this.flags)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  }

  private bindLayout(buf: WebGLBuffer) {
    const gl = this.gl
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0)
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 28, 12)
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 20)
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 28, 24)
  }

  render(cam: Camera, tic: number) {
    const gl = this.gl, c = this.canvas
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr)
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
    gl.viewport(0, 0, w, h)
    gl.clearColor(14 / 255, 14 / 255, 15 / 255, 1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    if (!this.scene) return
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.useProgram(this.prog)
    gl.uniformMatrix4fv(this.u.uViewProj, false, viewProjection(cam, w / Math.max(1, h)))
    gl.uniform3f(this.u.uCamPos, cam.x, cam.y, cam.z)
    const sky = this.texture(this.scene.skyKey)
    gl.uniform4f(this.u.uParams, 160, sky.height || 128, this.fullbright ? 1 : 0, 0)
    gl.uniform3f(this.u.uSkyTop, ...this.skyTop)
    gl.uniform3f(this.u.uHover, this.hover, 0.18, this.surfaceCount)
    gl.uniform4f(this.u.uHoverTint, 1, 1, 1, 1)
    gl.uniform4f(this.u.uSelTint, 1, 90 / 255, 31 / 255, 0.28)
    gl.uniform1i(this.u.uTex, 0); gl.uniform1i(this.u.uCmap, 1); gl.uniform1i(this.u.uFlags, 2)
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.cmap)
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.flags)
    gl.activeTexture(gl.TEXTURE0)

    this.bindLayout(this.sceneBuf)
    for (const b of this.scene.batches) {
      if (b.start + b.count > this.sceneVerts) continue
      const t = this.texture(b.key)
      gl.bindTexture(gl.TEXTURE_2D, t.tex)
      // Scrolling walls (special 48) move one texel per tic.
      gl.uniform1f(this.u.uScroll, b.key.endsWith('#S') ? (tic % t.width) / t.width : 0)
      gl.drawArrays(gl.TRIANGLES, b.start, b.count)
    }

    // Sprites, billboarded toward the camera (BSP-1: SceneBuilder3D.billboards).
    gl.uniform3f(this.u.uHover, 0, 0, 0)
    gl.uniform1f(this.u.uScroll, 0)
    const yr = cam.yaw * Math.PI / 180, rx = Math.sin(yr), ry = -Math.cos(yr)
    const groups = new Map<string, number[]>()
    for (const s of this.sprites) {
      if (Math.abs(s.x - cam.x) < 20 && Math.abs(s.y - cam.y) < 20) continue
      const x0 = -s.leftOffset, x1 = s.width - s.leftOffset
      const top = s.hanging ? s.z : s.z + s.topOffset, bottom = top - s.height
      const ax = s.x + rx * x0, ay = s.y + ry * x0, bx = s.x + rx * x1, by = s.y + ry * x1
      const v = (x: number, y: number, z: number, u: number, vv: number) => [x, y, z, u, vv, s.light, 0]
      const arr = groups.get(s.key) ?? []
      arr.push(...v(ax, ay, bottom, 0, 1), ...v(ax, ay, top, 0, 0), ...v(bx, by, top, 1, 0),
        ...v(ax, ay, bottom, 0, 1), ...v(bx, by, top, 1, 0), ...v(bx, by, bottom, 1, 1))
      groups.set(s.key, arr)
    }
    if (groups.size) {
      const all: number[] = [], ranges: [string, number, number][] = []
      for (const [k, arr] of groups) { ranges.push([k, all.length / 7, arr.length / 7]); all.push(...arr) }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuf)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(all), gl.DYNAMIC_DRAW)
      this.bindLayout(this.spriteBuf)
      for (const [k, start, count] of ranges) {
        const t = this.texture(k)
        gl.bindTexture(gl.TEXTURE_2D, t.tex)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.drawArrays(gl.TRIANGLES, start, count)
      }
    }
    gl.bindVertexArray(null)
  }

  dispose() {
    const gl = this.gl
    for (const t of this.textures.values()) gl.deleteTexture(t.tex)
    gl.deleteBuffer(this.sceneBuf); gl.deleteBuffer(this.spriteBuf)
    gl.deleteProgram(this.prog)
  }
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src); gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error')
    return s
  }
  const p = gl.createProgram()!
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs))
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link error')
  return p
}
