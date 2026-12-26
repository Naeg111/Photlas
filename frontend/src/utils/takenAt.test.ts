import { describe, it, expect } from 'vitest'
import sharedCases from '../../native/photlas-recording/test-data/taken-at.json'
import { isTakenAtInRange, parseExifDateTime, parseExifOffsetMinutes } from './takenAt'

/**
 * Spec#161: EXIF の撮影日時と UTC オフセットの読み取り。
 * アプリのネイティブ側（Swift・Kotlin）と結果がそろうように、同じデータで確かめる（Spec#165）。
 */
describe('parseExifDateTime', () => {
  it.each(sharedCases.dateTimes)('Spec#161 - $name（$value）を読み取る', ({ value, expected }) => {
    expect(parseExifDateTime(value)).toBe(expected ?? undefined)
  })

  it.each([undefined, null, 20261111, new Date()])(
    'Spec#161 - 文字列でない値は撮影日時なしとみなす',
    (value) => {
      expect(parseExifDateTime(value)).toBeUndefined()
    },
  )
})

describe('parseExifOffsetMinutes', () => {
  it.each(sharedCases.offsets)('Spec#161 - 「$value」を分に直す', ({ value, expected }) => {
    // toBe は 0 と -0 を区別するため、-0 がそのまま送られないことも確かめられる
    expect(parseExifOffsetMinutes(value)).toBe(expected ?? undefined)
  })

  it.each([undefined, null, 540])('Spec#161 - 文字列でない値はオフセットなしとみなす', (value) => {
    expect(parseExifOffsetMinutes(value)).toBeUndefined()
  })
})

describe('isTakenAtInRange', () => {
  const { now, cases } = sharedCases.ranges

  it.each(cases)('Spec#161 - 1990年の初めから、今の UTC + 2日まで（$takenAt）', ({ takenAt, expected }) => {
    expect(isTakenAtInRange(takenAt, new Date(now))).toBe(expected)
  })
})
