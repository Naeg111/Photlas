import { afterEach, describe, it, expect, vi } from 'vitest'
import { trackPhotoSelectRejected } from './photoSelectAnalytics'

/**
 * Spec#161: 写真を弾いた回数の計測
 */
describe('trackPhotoSelectRejected', () => {
  const createFile = (type: string) => new File(['x'], 'photo', { type })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['image/jpeg', 'jpeg'],
    ['image/png', 'png'],
    ['image/heic', 'heic'],
  ])('Spec#161 - %s の写真を弾いたら、理由・ファイルの形式・枚数だけを送る', (mimeType, fileType) => {
    const gtag = vi.fn()
    vi.stubGlobal('gtag', gtag)

    trackPhotoSelectRejected([{ reason: 'no_taken_at', file: createFile(mimeType) }])

    expect(gtag).toHaveBeenCalledTimes(1)
    expect(gtag).toHaveBeenCalledWith('event', 'photo_select_rejected', {
      reason: 'no_taken_at',
      file_type: fileType,
      photo_count: 1,
    })
  })

  it('Spec#162 - まとめて何枚も弾いたら、理由と形式が同じ写真を1件にまとめて枚数を送る', () => {
    const gtag = vi.fn()
    vi.stubGlobal('gtag', gtag)

    trackPhotoSelectRejected([
      { reason: 'no_taken_at', file: createFile('image/jpeg') },
      { reason: 'no_taken_at', file: createFile('image/jpeg') },
      { reason: 'no_taken_at', file: createFile('image/png') },
      { reason: 'broken_file', file: createFile('image/heic') },
    ])

    expect(gtag.mock.calls.map(([, , params]) => params)).toEqual([
      { reason: 'no_taken_at', file_type: 'jpeg', photo_count: 2 },
      { reason: 'no_taken_at', file_type: 'png', photo_count: 1 },
      { reason: 'broken_file', file_type: 'heic', photo_count: 1 },
    ])
  })

  it('Spec#161 - gtag がなくてもエラーにならない', () => {
    vi.stubGlobal('gtag', undefined)

    expect(() => trackPhotoSelectRejected([{ reason: 'broken_file', file: createFile('image/jpeg') }])).not.toThrow()
  })
})
