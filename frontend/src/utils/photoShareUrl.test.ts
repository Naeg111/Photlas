import { describe, expect, it, vi } from 'vitest'
import { getPhotoShareUrl } from './photoShareUrl'
import { isNativeApp } from './nativeApp'

vi.mock('./nativeApp', () => ({ isNativeApp: vi.fn(() => false) }))

/** 写真を共有するときの URL のテスト */
describe('getPhotoShareUrl', () => {
  it('Spec#58 - Web では、表示中のサイトの URL を返す', () => {
    expect(getPhotoShareUrl(12)).toBe(`${window.location.origin}/photo-viewer/12`)
  })

  it('Spec#163 - アプリでは、受け取った人が開ける Web の URL を返す', () => {
    vi.mocked(isNativeApp).mockReturnValueOnce(true)

    expect(getPhotoShareUrl(12)).toBe('https://photlas.jp/photo-viewer/12')
  })
})
