import { afterEach, describe, it, expect, vi } from 'vitest'
import { trackPhotoSelectRejected } from './photoSelectAnalytics'

/**
 * Spec#161: 写真を弾いた回数の計測
 */
describe('trackPhotoSelectRejected', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['image/jpeg', 'jpeg'],
    ['image/png', 'png'],
    ['image/heic', 'heic'],
  ])('Spec#161 - %s の写真を弾いたら、理由とファイルの形式だけを送る', (mimeType, fileType) => {
    const gtag = vi.fn()
    vi.stubGlobal('gtag', gtag)

    trackPhotoSelectRejected('no_taken_at', mimeType)

    expect(gtag).toHaveBeenCalledTimes(1)
    expect(gtag).toHaveBeenCalledWith('event', 'photo_select_rejected', {
      reason: 'no_taken_at',
      file_type: fileType,
    })
  })

  it('Spec#161 - gtag がなくてもエラーにならない', () => {
    vi.stubGlobal('gtag', undefined)

    expect(() => trackPhotoSelectRejected('broken_file', 'image/jpeg')).not.toThrow()
  })
})
