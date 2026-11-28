// A tiny dependency-free flat-shaded polygon renderer.
// Each device is built from real 3D primitives (boxes, quads, discs,
// octahedra) so the scene reads as modelled hardware, not glowing dots.
// Everything is plain Canvas 2D: no WebGL, no libraries, deterministic.

// ---- math -----------------------------------------------------------------

export function rotate(p, yaw, pitch) {
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const x = p.x * cy + p.z * sy
  let z = -p.x * sy + p.z * cy
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const y = p.y * cp - z * sp
  z = p.y * sp + z * cp
  return { x, y, z }
}

function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }
}

function norm(v) {
  const len = Math.hypot(v.x, v.y, v.z) || 1
  return { x: v.x / len, y: v.y / len, z: v.z / len }
}

// Light sits on the camera side, high and to the left — gives the models a
// consistent raked, cinematic key light.
const LIGHT = norm({ x: -0.42, y: -0.6, z: 0.68 })

function shadeRGB(rgb, normal, opts = {}) {
  // Orient the normal toward the camera so front faces are never dark.
  const nz = normal.z >= 0 ? normal : { x: -normal.x, y: -normal.y, z: -normal.z }
  const diffuse = Math.max(0, nz.x * LIGHT.x + nz.y * LIGHT.y + nz.z * LIGHT.z)
  const ambient = opts.ambient ?? 0.34
  const gain = opts.gain ?? 0.9
  const rim = opts.rim ? Math.pow(1 - Math.abs(nz.z), 2.2) * opts.rim : 0
  const k = Math.min(1.18, ambient + diffuse * gain + rim)
  return [
    Math.min(255, rgb[0] * k),
    Math.min(255, rgb[1] * k),
    Math.min(255, rgb[2] * k),
  ]
}

// ---- geometry builders ----------------------------------------------------

function box(cx, cy, cz, hx, hy, hz, color, opts) {
  const v = [
    { x: cx - hx, y: cy - hy, z: cz - hz },
    { x: cx + hx, y: cy - hy, z: cz - hz },
    { x: cx + hx, y: cy + hy, z: cz - hz },
    { x: cx - hx, y: cy + hy, z: cz - hz },
    { x: cx - hx, y: cy - hy, z: cz + hz },
    { x: cx + hx, y: cy - hy, z: cz + hz },
    { x: cx + hx, y: cy + hy, z: cz + hz },
    { x: cx - hx, y: cy + hy, z: cz + hz },
  ]
  const faceIdx = [
    [0, 1, 2, 3],
    [5, 4, 7, 6],
    [4, 0, 3, 7],
    [1, 5, 6, 2],
    [4, 5, 1, 0],
    [3, 2, 6, 7],
  ]
  return faceIdx.map((f) => ({ pts: f.map((i) => v[i]), color, ...opts }))
}

function quad(a, b, c, d, color, opts) {
  return { pts: [a, b, c, d], color, ...opts }
}

// A filled disc in the local X/Y plane (optionally offset in z), used for
// parabolic dishes. Segments keep it light.
function disc(cx, cy, cz, radius, segments, color, opts) {
  const pts = []
  for (let i = 0; i < segments; i += 1) {
    const a = (i / segments) * Math.PI * 2
    pts.push({ x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius, z: cz })
  }
  return { pts, color, ...opts }
}

function octahedron(r, color, opts) {
  const v = [
    { x: 0, y: -r, z: 0 },
    { x: 0, y: r, z: 0 },
    { x: r, y: 0, z: 0 },
    { x: -r, y: 0, z: 0 },
    { x: 0, y: 0, z: r },
    { x: 0, y: 0, z: -r },
  ]
  const tris = [
    [0, 2, 4], [0, 4, 3], [0, 5, 2], [0, 3, 5],
    [1, 4, 2], [1, 3, 4], [1, 2, 5], [1, 5, 3],
  ]
  return tris.map((t) => ({ pts: t.map((i) => v[i]), color, ...opts }))
}

// ---- device models --------------------------------------------------------
// Local units are roughly in [-1, 1]; the scene multiplies by a per-type scale.

function satelliteModel(accent) {
  const bodyCol = [120, 134, 168]
  const bodyDark = [78, 90, 120]
  const panelCol = [46, 74, 150]
  const faces = []

  // Main bus.
  faces.push(...box(0, 0, 0, 0.22, 0.26, 0.22, bodyCol))
  // Lower thruster block.
  faces.push(...box(0, -0.34, 0, 0.12, 0.1, 0.12, bodyDark))

  // Solar wings — two large quads on the X axis, with a cell grid overlay.
  const wingY = 0.22
  const wingZ = 0.02
  const inner = 0.28
  const outer = 0.98
  faces.push(
    quad(
      { x: -inner, y: -wingY, z: wingZ },
      { x: -outer, y: -wingY, z: wingZ },
      { x: -outer, y: wingY, z: wingZ },
      { x: -inner, y: wingY, z: wingZ },
      panelCol,
      { kind: 'panel', double: true, gain: 1.05, ambient: 0.3 },
    ),
    quad(
      { x: inner, y: -wingY, z: wingZ },
      { x: outer, y: -wingY, z: wingZ },
      { x: outer, y: wingY, z: wingZ },
      { x: inner, y: wingY, z: wingZ },
      panelCol,
      { kind: 'panel', double: true, gain: 1.05, ambient: 0.3 },
    ),
  )
  // Booms connecting wings to the bus.
  const lines = [
    { a: { x: -0.22, y: 0, z: 0 }, b: { x: -inner, y: 0, z: wingZ }, color: [150, 164, 196], width: 1.4 },
    { a: { x: 0.22, y: 0, z: 0 }, b: { x: inner, y: 0, z: wingZ }, color: [150, 164, 196], width: 1.4 },
    // High-gain antenna mast.
    { a: { x: 0, y: 0.26, z: 0 }, b: { x: 0.0, y: 0.52, z: 0.16 }, color: [170, 182, 210], width: 1.3 },
  ]
  // Dish at the end of the mast.
  faces.push(disc(0.0, 0.54, 0.18, 0.12, 14, [196, 206, 228], { kind: 'dish', gain: 0.8, ambient: 0.4 }))

  return {
    faces,
    lines,
    core: { x: 0, y: 0, z: 0.23, color: accent, size: 0.14 },
    spin: 0.0004,
  }
}

function groundModel(accent) {
  const steel = [96, 110, 140]
  const dark = [64, 74, 100]
  const faces = []

  // Base platform.
  faces.push(...box(0, -0.6, 0, 0.5, 0.12, 0.5, dark))
  faces.push(...box(0, -0.42, 0, 0.3, 0.1, 0.3, steel))

  // Pedestal / yoke.
  const lines = [
    { a: { x: -0.16, y: -0.32, z: 0 }, b: { x: -0.16, y: 0.06, z: -0.08 }, color: [150, 164, 196], width: 2 },
    { a: { x: 0.16, y: -0.32, z: 0 }, b: { x: 0.16, y: 0.06, z: -0.08 }, color: [150, 164, 196], width: 2 },
    // Feed arm reaching to dish focus.
    { a: { x: 0, y: 0.1, z: -0.1 }, b: { x: 0, y: 0.42, z: 0.5 }, color: [170, 182, 210], width: 1.3 },
  ]

  // Parabolic dish — a disc tilted to look skyward, plus a rim ring + inner.
  const tilt = -0.62
  const dishFace = rotatePartXLocal(
    disc(0, 0.26, 0.16, 0.56, 22, [206, 214, 232], { kind: 'dish', gain: 0.78, ambient: 0.46 }),
    tilt,
    { y: 0.26, z: 0.16 },
  )
  const dishInner = rotatePartXLocal(
    disc(0, 0.26, 0.19, 0.4, 20, [150, 170, 206], { kind: 'dish', gain: 0.7, ambient: 0.4 }),
    tilt,
    { y: 0.26, z: 0.16 },
  )
  faces.push(dishFace, dishInner)

  return {
    faces,
    lines,
    core: { x: 0, y: 0.42, z: 0.52, color: accent, size: 0.07 },
    spin: 0,
  }
}

// Rotate a part about the X axis around a pivot (for tilting the dish).
function rotatePartXLocal(part, a, pivot = { y: 0, z: 0 }) {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const map = (p) => {
    const y = p.y - pivot.y
    const z = p.z - pivot.z
    return { x: p.x, y: pivot.y + (y * c - z * s), z: pivot.z + (y * s + z * c) }
  }
  return { ...part, pts: part.pts.map(map) }
}

function serviceModel(accent) {
  const gold = [214, 150, 70]
  const faces = []
  // Outer crystalline shell.
  faces.push(...octahedron(0.62, gold, { kind: 'crystal', gain: 1.0, ambient: 0.28, rim: 0.5 }))
  // Inner core cage (smaller, brighter) gives a layered vault feel.
  faces.push(...octahedron(0.3, [236, 190, 120], { kind: 'crystal', gain: 0.6, ambient: 0.5 }))
  return {
    faces,
    lines: [],
    core: { x: 0, y: 0, z: 0, color: accent, size: 0.22 },
    ring: { radius: 0.9, color: accent },
    spin: -0.0005,
  }
}

const builders = {
  satellite: satelliteModel,
  ground: groundModel,
  service: serviceModel,
}

const cache = new Map()

export function getModel(type, accent) {
  const key = `${type}:${accent}`
  if (!cache.has(key)) {
    const build = builders[type] || satelliteModel
    cache.set(key, build(accent))
  }
  return cache.get(key)
}

// ---- rendering helpers -----------------------------------------------------

export function faceNormal(pts) {
  return norm(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])))
}

export function shadeToCss(color, normal, alpha, opts) {
  const rgb = shadeRGB(color, normal, opts)
  return `rgba(${rgb[0] | 0}, ${rgb[1] | 0}, ${rgb[2] | 0}, ${alpha})`
}

// Draw a complete model into a 2D context given a projector fn.
// `project(point)` must return { x, y, z, scale }. Faces across the whole
// model are depth-sorted here; the scene composites models by center depth.
export function collectFaces(model, worldPos, scale, spinAngle, view) {
  const out = []
  const place = (p) => ({
    x: worldPos.x + p.x * scale,
    y: worldPos.y + p.y * scale,
    z: worldPos.z + p.z * scale,
  })
  const spin = (p) => {
    if (!spinAngle) return p
    const c = Math.cos(spinAngle)
    const s = Math.sin(spinAngle)
    return { x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c }
  }
  const transform = (part) => {
    const worldPts = part.pts.map((p) => place(spin(p)))
    const viewPts = worldPts.map((p) => rotate(p, view.yaw, view.pitch))
    return { viewPts }
  }
  model.faces.forEach((face) => {
    const { viewPts } = transform(face)
    const avgZ = viewPts.reduce((s, p) => s + p.z, 0) / viewPts.length
    out.push({ type: 'face', face, viewPts, z: avgZ })
  })
  model.lines.forEach((line) => {
    const a = rotate(place(spin(line.a)), view.yaw, view.pitch)
    const b = rotate(place(spin(line.b)), view.yaw, view.pitch)
    out.push({ type: 'line', line, viewPts: [a, b], z: (a.z + b.z) / 2 })
  })
  return out
}
