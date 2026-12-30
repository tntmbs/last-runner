import { expect, it } from 'vitest'
import { gameCode } from '../src/invite'
it('reads game codes from invites only', () => {
  expect(gameCode('https://tntmbs.github.io/last-runner/#/join/ab2de')).toBe('AB2DE')
  expect(gameCode(' XY9ZK\n')).toBe('XY9ZK')
  for (const t of ['https://example.com', 'https://x.y/#/join/ABCDEF', 'https://x.y/#/join/AB', 'WIFI:S:home;;', 'javascript:alert(1)', '']) expect(gameCode(t)).toBeNull()
})
