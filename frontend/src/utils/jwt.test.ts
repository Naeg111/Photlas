import { describe, it, expect } from 'vitest'
import { readJwtPayload } from './jwt'

/**
 * Spec#163: 通行証（JWT）の中身を読む関数のテスト
 */
describe('readJwtPayload', () => {
  const buildToken = (payload: string) => `header.${payload}.signature`

  it('Spec#163 - 発行時刻と期限を読める', () => {
    const token = buildToken(btoa(JSON.stringify({ iat: 100, exp: 3700 })))

    expect(readJwtPayload(token)).toEqual({ iat: 100, exp: 3700 })
  })

  it('Spec#163 - URL 用の記号（- と _）を含む中身も読める', () => {
    // 「?」と「~」は、並びによって base64 の「/」「+」になる。JWT ではそれぞれ「_」「-」と書かれる
    const payload = { sub: 'a??~~~>>>?@example.com', exp: 3700 }
    const base64 = btoa(JSON.stringify(payload))
    const base64url = base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    expect(base64url).toMatch(/[-_]/)

    expect(readJwtPayload(buildToken(base64url))).toEqual(payload)
  })

  it.each([
    ['区切りがない', 'not-a-jwt'],
    ['中身が空', 'header..signature'],
    ['JSON でない', `header.${btoa('text')}.signature`],
    ['オブジェクトでない', `header.${btoa('123')}.signature`],
  ])('Spec#163 - 読めない通行証は null を返す（%s）', (_name, token) => {
    expect(readJwtPayload(token)).toBeNull()
  })
})
