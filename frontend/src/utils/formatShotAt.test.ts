import { describe, it, expect } from 'vitest'
import { formatShotAt } from './formatShotAt'

/**
 * 撮影日時の表示。写真の詳細と投稿画面（Spec#161）で共有する
 */
describe('formatShotAt', () => {
  it.each([
    ['ja', '2026年1月15日 18:30'],
    ['en', 'January 15, 2026 at 18:30'],
  ])('%s の書式で表示する', (language, expected) => {
    expect(formatShotAt('2026-01-15T18:30:00', language)).toBe(expected)
  })
})
