import { describe, expect, it } from 'vitest'
import { formatElapsed } from './formatElapsed'

describe('formatElapsed', () => {
  it.each([
    [0, '0:00'],
    [59.9, '0:00'],
    [60, '0:01'],
    [5_025, '1:23'],
    [43_200, '12:00'],
  ])('Spec#164 - %d秒を %s にする', (seconds, expected) => {
    expect(formatElapsed(seconds)).toBe(expected)
  })
})
