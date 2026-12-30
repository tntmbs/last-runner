import { describe, expect, it } from 'vitest'
import { clip, measure, outline, simplify, uncross, type Area, type Spot } from '../src/area'

const square: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100]]
describe('drawn areas', () => {
  it('keeps a simple shape as it is', () => expect(uncross(square)).toEqual(square))
  it('cuts off the tail when the ends overlap', () => {
    const p = uncross([[50, -20], [50, 0], [100, 0], [100, 100], [0, 100], [0, -10], [70, -10]])
    expect(p.length).toBeLessThan(8)
    expect(p).not.toContainEqual([50, -20]); expect(p).toContainEqual([100, 100])
  })
  it('keeps the bigger half of a figure of eight', () => {
    const p = uncross([[0, 0], [100, 100], [100, 0], [0, 100], [-200, 50]])
    expect(uncross(p)).toEqual(p); expect(p).toContainEqual([-200, 50])
  })
  it('drops points on a straight line', () => expect(simplify([[0, 0], [5, 0.5], [10, 0], [10, 10]], 2)).toEqual([[0, 0], [10, 0], [10, 10]]))
  it('never returns more than 80 corners, even for a scribble', () => {
    const wild = Array.from({ length: 900 }, (_, i): [number, number] => [150 + (100 + 30 * Math.sin(i)) * Math.cos(i / 140), 150 + (100 + 30 * Math.sin(i)) * Math.sin(i / 140)])
    const p = outline(wild); expect(p.length).toBeLessThanOrEqual(80); expect(p.length).toBeGreaterThan(2)
  })
  const d = (m: number) => m / 111195, box: Area = [[-d(200), -d(100)], [d(200), -d(100)], [d(200), d(100)], [-d(200), d(100)]]
  it('measures size and the circle around it', () => { const m = measure(box); expect(m.size).toBeCloseTo(80000, -1); expect(m.r).toBe(224) })
  const ring = (r: number): Spot[] => Array.from({ length: 97 }, (_, i) => [d(r) * Math.sin((i / 96) * 2 * Math.PI), d(r) * Math.cos((i / 96) * 2 * Math.PI)])
  it('is whole inside a big circle, and cut by a small one', () => {
    expect(clip(box, ring(300))).toEqual(box)
    expect(measure(clip(box, ring(50))).size).toBeCloseTo(Math.PI * 2500, -2)
    const cutBox = measure(clip(box, ring(150))).size; expect(cutBox).toBeGreaterThan(50000); expect(cutBox).toBeLessThan(60000)
  })
})
