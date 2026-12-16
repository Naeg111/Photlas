import { describe, it, expect } from 'vitest'
import { isTakenAtInRange, parseExifDateTime, parseExifOffsetMinutes } from './takenAt'

/**
 * Spec#161: EXIF の撮影日時と UTC オフセットの読み取り
 */
describe('parseExifDateTime', () => {
  it.each([
    ['標準の形', '2026:11:11 14:30:00'],
    ['日付の区切りが -', '2026-11-11 14:30:00'],
    ['日付の区切りが /', '2026/11/11 14:30:00'],
    ['日付と時刻のあいだが T', '2026-11-11T14:30:00'],
    ['末尾に UTC', '2026:11:11 14:30:00 UTC'],
    ['末尾に小数の秒', '2026:11:11 14:30:00.12'],
    ['末尾にオフセット', '2026:11:11 14:30:00+09:00'],
    ['前後に空白', ' 2026:11:11 14:30:00 '],
  ])('Spec#161 - %s の撮影日時を読み取る', (_name, value) => {
    expect(parseExifDateTime(value)).toBe('2026-11-11T14:30:00')
  })

  it('Spec#161 - うるう年の2月29日と、1日の最後の時刻を読み取る', () => {
    expect(parseExifDateTime('2024:02:29 23:59:59')).toBe('2024-02-29T23:59:59')
  })

  it.each([
    ['0 だけの値', '0000:00:00 00:00:00'],
    ['空白だけの値', '    :  :     :  :  '],
    ['空文字', ''],
    ['実在しない日', '2026:02:30 10:00:00'],
    ['うるう年でない2月29日', '2025:02:29 10:00:00'],
    ['実在しない月', '2026:13:01 10:00:00'],
    ['実在しない時', '2026:11:11 25:00:00'],
    ['24時', '2026:11:11 24:00:00'],
    ['実在しない分', '2026:11:11 14:60:00'],
    ['実在しない秒', '2026:11:11 14:30:60'],
    ['秒なし', '2026:11:11 14:30'],
    ['日付だけ', '2026:11:11'],
    ['秒が3桁', '2026:11:11 14:30:000'],
    ['日時でない文字', 'unknown'],
  ])('Spec#161 - %s は撮影日時なしとみなす', (_name, value) => {
    expect(parseExifDateTime(value)).toBeUndefined()
  })

  it.each([undefined, null, 20261111, new Date()])(
    'Spec#161 - 文字列でない値は撮影日時なしとみなす',
    (value) => {
      expect(parseExifDateTime(value)).toBeUndefined()
    },
  )
})

describe('parseExifOffsetMinutes', () => {
  it.each([
    ['+09:00', 540],
    ['-05:00', -300],
    ['+05:45', 345],
    ['+14:00', 840],
    ['-12:00', -720],
    ['+00:00', 0],
    ['-00:00', 0],
  ])('Spec#161 - %s を分に直す', (value, expected) => {
    // toBe は 0 と -0 を区別するため、-0 がそのまま送られないことも確かめられる
    expect(parseExifOffsetMinutes(value)).toBe(expected)
  })

  it.each(['', ':', '   :  ', '+9:00', '+0900', 'Z', '+14:15', '-12:15', '+09:10', '+08:75', '09:00', undefined, null, 540])(
    'Spec#161 - 使えない値 %s はオフセットなしとみなす',
    (value) => {
      expect(parseExifOffsetMinutes(value)).toBeUndefined()
    },
  )
})

describe('isTakenAtInRange', () => {
  const now = new Date('2026-12-17T15:30:00Z')

  it.each(['1990-01-01T00:00:00', '2026-12-17T15:30:00', '2026-12-19T15:30:00'])(
    'Spec#161 - %s は範囲内（1990年の初めと、今の UTC + 2日ちょうどを含む）',
    (takenAt) => {
      expect(isTakenAtInRange(takenAt, now)).toBe(true)
    },
  )

  it.each(['1989-12-31T23:59:59', '2026-12-19T15:30:01', '2037-01-01T00:00:00'])(
    'Spec#161 - %s は範囲外',
    (takenAt) => {
      expect(isTakenAtInRange(takenAt, now)).toBe(false)
    },
  )
})
