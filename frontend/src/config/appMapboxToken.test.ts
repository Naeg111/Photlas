import { findAppBuild } from './appBuild'
import { resolveAppMapboxToken } from './appMapboxToken'

const appBuild = (mode: string) => {
  const build = findAppBuild(mode)
  if (!build) throw new Error(`アプリ用のモードではありません: ${mode}`)
  return build
}

/** Spec#163: アプリ専用の Mapbox のトークンのテスト */
describe('resolveAppMapboxToken', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('Spec#163 - 公開用のトークンなら、そのまま使う', () => {
    expect(resolveAppMapboxToken('pk.app', appBuild('app'))).toBe('pk.app')
  })

  it.each([undefined, ''])('Spec#163 - 本番用のビルドで入っていなければ、地図の出ないアプリを作らないよう止める（%s）', (token) => {
    expect(() => resolveAppMapboxToken(token, appBuild('app'))).toThrow('PHOTLAS_APP_MAPBOX_TOKEN')
  })

  it('Spec#163 - 開発用のビルドで入っていなければ、知らせて続ける', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(resolveAppMapboxToken(undefined, appBuild('app-dev'))).toBe('')

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('PHOTLAS_APP_MAPBOX_TOKEN'))
  })

  it.each(['app', 'app-dev'])('Spec#163 - 秘密のトークンをアプリに入れないよう止める。中身はエラーに出さない（%s）', (mode) => {
    const secretToken = 'sk.secret-value'

    expect(() => resolveAppMapboxToken(secretToken, appBuild(mode))).toThrow(/pk\./)
    expect(() => resolveAppMapboxToken(secretToken, appBuild(mode))).not.toThrow(/secret-value/)
  })
})
