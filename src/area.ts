import clipping, { type MultiPolygon } from 'polygon-clipping'

export type Spot = [lng: number, lat: number]
export type Area = Spot[]
type P = [number, number]
const M = 111195 // metres in one degree of latitude

const turn = (a: P, b: P, c: P) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
const cut = (a: P, b: P, c: P, d: P): P => { const s = turn(c, d, a), t = s / (s - turn(c, d, b)); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] }
const signed = (p: P[]) => p.reduce((sum, a, i) => { const b = p[(i + 1) % p.length]; return sum + a[0] * b[1] - b[0] * a[1] }, 0) / 2

/** Turns a line that crosses itself into one simple shape, keeping the bigger part at each crossing. */
export function uncross(points: P[]): P[] {
  let p = points
  search: for (;;) {
    for (let i = 0; i < p.length; i++) for (let j = i + 2; j < p.length; j++) {
      if (i === 0 && j === p.length - 1) continue
      const a = p[i], b = p[i + 1], c = p[j], d = p[(j + 1) % p.length]
      if (turn(a, b, c) * turn(a, b, d) >= 0 || turn(c, d, a) * turn(c, d, b) >= 0) continue
      const x = cut(a, b, c, d), loop = [x, ...p.slice(i + 1, j + 1)], rest = [...p.slice(0, i + 1), x, ...p.slice(j + 1)]
      p = Math.abs(signed(loop)) > Math.abs(signed(rest)) ? loop : rest
      continue search
    }
    return p
  }
}

/** Drops points that lie within `slack` of the line between their neighbours. */
export function simplify(p: P[], slack: number): P[] {
  if (p.length < 3) return p
  const a = p[0], b = p[p.length - 1], len = Math.hypot(b[0] - a[0], b[1] - a[1])
  let far = 0, at = 0
  for (let i = 1; i < p.length - 1; i++) {
    const d = len ? Math.abs(turn(a, b, p[i])) / len : Math.hypot(p[i][0] - a[0], p[i][1] - a[1])
    if (d > far) { far = d; at = i }
  }
  return far <= slack ? [a, b] : [...simplify(p.slice(0, at + 1), slack).slice(0, -1), ...simplify(p.slice(at), slack)]
}

/** From a finger's path on the screen to at most 80 corners. */
export function outline(path: P[]): P[] {
  let p = path, slack = 2
  do { p = uncross(simplify(path, slack)); slack *= 1.5 } while (p.length > 80)
  return p
}

/** Size in square metres, and the circle around it (the database works these out in the same way). */
export function measure(area: Area) {
  const lngs = area.map((p) => p[0]), lats = area.map((p) => p[1])
  const lng = (Math.min(...lngs) + Math.max(...lngs)) / 2, lat = (Math.min(...lats) + Math.max(...lats)) / 2, wide = M * Math.cos((lat * Math.PI) / 180)
  const flat = area.map(([x, y]): P => [(x - lng) * wide, (y - lat) * M])
  return { lat, lng, r: Math.ceil(Math.max(...flat.map(([x, y]) => Math.hypot(x, y)))), size: Math.abs(signed(flat)) }
}

/** The part of the drawn area that is inside the circle. `ring` runs clockwise. */
export function clip(area: Area, ring: Spot[]): Area {
  let out: P[] = area
  for (let i = 0; i < ring.length - 1 && out.length; i++) {
    const c = ring[i], d = ring[i + 1], from = out
    out = []
    from.forEach((b, k) => {
      const a = from[(k + from.length - 1) % from.length], wasIn = turn(c, d, a) <= 0, isIn = turn(c, d, b) <= 0
      if (wasIn !== isIn) out.push(cut(a, b, c, d))
      if (isIn) out.push(b)
    })
  }
  return out as Area
}

const flatten = (area: Area, [lng, lat]: Spot): P[] => { const wide = M * Math.cos((lat * Math.PI) / 180); return area.map(([x, y]) => [(x - lng) * wide, (y - lat) * M]) }
const biggest = (shapes: MultiPolygon) => shapes.map((s) => s[0].slice(0, -1) as Area).sort((a, b) => measure(b).size - measure(a).size)[0]

/** The biggest part of `inner` that lies inside `outer`, or null when they don't meet. */
export function trim(inner: Area, outer: Area): Area | null {
  return biggest(clipping.intersection([inner], [outer])) ?? null
}

/** Gives both shapes the same number of corners, so that corner i of the first can travel to corner i of the second. */
export function pair(from: Area, to: Area): [Area, Area] {
  const home = from[0], wide = M * Math.cos((home[1] * Math.PI) / 180)
  const a = simplify(flatten(from, home), 0.5); let b = simplify(flatten(to, home), 0.5)
  if (signed(a) * signed(b) < 0) b = b.reverse()
  const walk = (p: P[]) => {
    const at = [0]; p.forEach((q, i) => { const n = p[(i + 1) % p.length]; at.push(at[i] + Math.hypot(n[0] - q[0], n[1] - q[1])) })
    const all = at[p.length]
    return { corners: at.slice(0, -1).map((d) => d / all), point: (t: number): P => {
      const d = (((t % 1) + 1) % 1) * all; let i = p.length - 1; while (at[i] > d) i--
      const q = p[i], n = p[(i + 1) % p.length], k = (d - at[i]) / (at[i + 1] - at[i] || 1)
      return [q[0] + (n[0] - q[0]) * k, q[1] + (n[1] - q[1]) * k]
    } }
  }
  const A = walk(a), B = walk(b), steps = Array.from({ length: 96 }, (_, i) => i / 96)
  // Turn the second shape so that its sides match the nearest sides of the first.
  let shift = 0, best = Infinity
  for (const o of steps) {
    const cost = steps.reduce((sum, t) => { const p = A.point(t), q = B.point(t + o); return sum + (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 }, 0)
    if (cost < best) { best = cost; shift = o }
  }
  const stops = [...A.corners, ...B.corners.map((t) => (t - shift + 1) % 1)].sort((x, y) => x - y).filter((t, i, l) => !i || t - l[i - 1] > 1e-4)
  const back = (p: P): Spot => [+(home[0] + p[0] / wide).toFixed(6), +(home[1] + p[1] / M).toFixed(6)]
  return [stops.map((t) => back(A.point(t))), stops.map((t) => back(B.point(t + shift)))]
}

/** What is left of the first shape when the zone is `p` (0 to 1) of the way to the final one. */
export function between(from: Area, to: Area, p: number): Area[] {
  if (p <= 0 || from.length !== to.length) return [from]
  const now = from.map(([x, y], i): Spot => [x + (to[i][0] - x) * p, y + (to[i][1] - y) * p])
  try { return clipping.intersection([now], [from]).map((s) => s[0].slice(0, -1) as Area) } catch { return [now] }
}
