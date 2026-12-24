import { describe, expect, it } from 'vitest'
import { isOlderVersion } from './isOlderVersion'

/** Spec#163: バージョン番号の比較のテスト */
describe('isOlderVersion', () => {
  it.each([
    ['0.1.0', '0.1.1', true],
    ['0.9.9', '1.0.0', true],
    ['1.2.0', '1.10.0', true], // 文字ではなく数として比べる
    ['1.0.0', '1.0.0', false],
    ['1.0.1', '1.0.0', false],
    ['2.0.0', '1.9.9', false],
    ['0.1.0', '0.0.0', false],
  ])('Spec#163 - %s は最低 %s より古いか → %s', (current, minimum, expected) => {
    expect(isOlderVersion(current, minimum)).toBe(expected)
  })

  it.each(['', '1.0', 'latest', '1.0.0.0', undefined])(
    'Spec#163 - 最低バージョンが読めない形なら、使えなくしない（%s）',
    (minimum) => {
      expect(isOlderVersion('0.1.0', minimum)).toBe(false)
    }
  )
})
