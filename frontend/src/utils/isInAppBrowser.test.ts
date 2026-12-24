import { afterEach, describe, expect, it, vi } from 'vitest'
import { isInAppBrowser } from './isInAppBrowser'
import { isNativeApp } from './nativeApp'

vi.mock('./nativeApp', () => ({ isNativeApp: vi.fn(() => false) }))

/** アプリ内ブラウザ（LINE などの中のブラウザ）の判定のテスト */
const ANDROID_WEB_VIEW = 'Mozilla/5.0 (Linux; Android 16; Pixel 9 Build/BP2A; wv) AppleWebKit/537.36'

describe('isInAppBrowser', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['Android の WebView', ANDROID_WEB_VIEW, true],
    ['LINE', 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Line/15.0.0', true],
    ['Safari', 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/18.0 Safari/604.1', false],
  ])('%s の判定が %s になる', (_name, userAgent, expected) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)

    expect(isInAppBrowser()).toBe(expected)
  })

  it('Spec#163 - Photlas のアプリの中では false を返す（「ブラウザで開いてください」と出さない）', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ANDROID_WEB_VIEW)
    vi.mocked(isNativeApp).mockReturnValueOnce(true)

    expect(isInAppBrowser()).toBe(false)
  })
})
