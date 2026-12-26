import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Share } from '@capacitor/share'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isNativeApp } from './nativeApp'
import { shareLink } from './shareLink'

vi.mock('@capacitor/share', () => ({ Share: { share: vi.fn() } }))
vi.mock('./nativeApp', () => ({ isNativeApp: vi.fn() }))

/** Spec#163: リンクの共有のテスト */
describe('shareLink', () => {
  const link = { title: '東京タワー', url: 'https://photlas.jp/photo-viewer/1' }
  const writeText = vi.fn(async () => {})
  const stubNavigator = (share?: () => Promise<void>) => vi.stubGlobal('navigator', { share, clipboard: { writeText } })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(isNativeApp).mockReturnValue(false)
    stubNavigator()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('Spec#58 - ブラウザに共有の機能があれば、それを使う', async () => {
    const share = vi.fn(async () => {})
    stubNavigator(share)
    vi.mocked(isNativeApp).mockReturnValue(true)

    await shareLink(link)

    expect(share).toHaveBeenCalledWith(link)
    expect(Share.share).not.toHaveBeenCalled()
  })

  it('Spec#163 - 共有の機能がないアプリ（Android）では、OS の共有画面を出す', async () => {
    vi.mocked(isNativeApp).mockReturnValue(true)

    await shareLink(link)

    expect(Share.share).toHaveBeenCalledWith(link)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('Spec#58 - 共有の機能がないブラウザでは、URL をコピーする', async () => {
    await shareLink(link)

    expect(writeText).toHaveBeenCalledWith(link.url)
    expect(Share.share).not.toHaveBeenCalled()
  })

  it.each([
    ['ブラウザ', () => stubNavigator(() => Promise.reject(Object.assign(new Error('Abort due to cancellation'), { name: 'AbortError' })))],
    ['アプリ', () => {
      vi.mocked(isNativeApp).mockReturnValue(true)
      vi.mocked(Share.share).mockRejectedValueOnce(new Error('Share canceled'))
    }],
  ])('Spec#163 - 共有画面を途中で閉じたときは、失敗にしない（%s）', async (_name, prepare) => {
    prepare()

    await expect(shareLink(link)).resolves.toBeUndefined()
  })

  it('Spec#163 - Android の部品が、途中で閉じたときに返す言葉が変わっていない', () => {
    // 言葉で見分けているので、部品の更新で変わると、閉じただけで失敗のお知らせが出てしまう
    const plugin = readFileSync(join(__dirname, '../../node_modules/@capacitor/share/android/src/main/java/com/capacitorjs/plugins/share/SharePlugin.java'), 'utf-8')

    expect(plugin).toContain('call.reject("Share canceled")')
  })

  it('Spec#163 - 共有できなかったときは、失敗を知らせる', async () => {
    vi.mocked(isNativeApp).mockReturnValue(true)
    vi.mocked(Share.share).mockRejectedValueOnce(new Error("Can't share while sharing is in progress"))

    await expect(shareLink(link)).rejects.toThrow()
  })
})
