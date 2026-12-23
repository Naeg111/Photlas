import { isNativeApp } from './nativeApp'
import { getWebPageUrl } from './webPageUrl'

vi.mock('./nativeApp', () => ({ isNativeApp: vi.fn(() => false) }))

/** サーバーが作る Web のページへのリンク先のテスト */
describe('getWebPageUrl', () => {
  it('Spec#163 - Web では、同じサイトの中のリンクのままにする', () => {
    expect(getWebPageUrl('/tags/sakura?lang=ja')).toBe('/tags/sakura?lang=ja')
  })

  it('Spec#163 - アプリでは、アプリの中にないページなので、Web の URL にする', () => {
    vi.mocked(isNativeApp).mockReturnValueOnce(true)

    expect(getWebPageUrl('/tags/sakura?lang=ja')).toBe('https://photlas.jp/tags/sakura?lang=ja')
  })
})
