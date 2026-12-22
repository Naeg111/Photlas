import { describe, it, expect } from 'vitest'
import i18n from '../i18n'
import { formatWaitTime } from './formatWaitTime'

const ja = i18n.getFixedT('ja')

describe('Spec#162 - formatWaitTime', () => {
  it.each([
    [1, '1分'],
    [60, '1分'],
    [61, '2分'],
    [3540, '59分'],
    // 分に切り上げてから1時間を超えるかを見るので、59分1秒は「60分」ではなく「1時間0分」
    [3541, '1時間0分'],
    [3660, '1時間1分'],
    [86400, '24時間0分'],
  ])('%i 秒は「%s」（分単位に切り上げる）', (seconds, expected) => {
    expect(formatWaitTime(seconds, ja)).toBe(expected)
  })
})
