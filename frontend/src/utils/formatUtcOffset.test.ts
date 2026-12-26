import { describe, expect, it } from 'vitest'
import { formatUtcOffset } from './formatUtcOffset'

describe('formatUtcOffset', () => {
  it.each([
    [540, 'UTC+9'],
    [-300, 'UTC-5'],
    [345, 'UTC+5:45'],
    [-210, 'UTC-3:30'],
    [0, 'UTC+0'],
  ])('Spec#165 - %i 分を %s と表示する', (minutes, expected) => {
    expect(formatUtcOffset(minutes)).toBe(expected)
  })
})
