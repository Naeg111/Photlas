import { describe, expect, it } from 'vitest'
import { WEB_ORIGIN } from '../utils/webPageUrl'
import { findAppBuild } from './appBuild'

/** Spec#163: アプリ用ビルドの設定のテスト */
describe('findAppBuild', () => {
  // ログインの戻り先は、ネイティブ側が API の呼び先から、画面側（utils/appLink.ts）が WEB_ORIGIN から決める。
  // 食い違うと、戻り先のリンクを画面側が捨ててしまう
  it('Spec#163 - 本番用のアプリでは、API の呼び先と Web の場所が同じ', () => {
    expect(findAppBuild('app')?.apiUrl).toBe(WEB_ORIGIN)
  })

  it('Spec#163 - Web 用のモードには、アプリの設定がない', () => {
    expect(findAppBuild('production')).toBeUndefined()
  })
})
