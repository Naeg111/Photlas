import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CapacitorConfig } from '@capacitor/cli'
import { version } from '../../package.json'
import { APP_STORE_URL } from '../config/app'
import { isOlderVersion } from '../utils/isOlderVersion'

/**
 * Spec#163: iOS アプリの設定のテスト。
 * Xcode の画面で変えられる設定が、知らないうちに変わっていないかを確かめる。
 */
const APP_DIR = join(__dirname, '../../ios/App')

function readIosFile(path: string): string {
  return readFileSync(join(APP_DIR, path), 'utf-8')
}

type BuildConfiguration = 'Debug' | 'Release' | 'Trial'

/** Xcode のプロジェクトから、ビルドの種類（Debug など）ごとの設定の部分だけを取り出す */
function readBuildConfiguration(configuration: BuildConfiguration): string {
  const project = readIosFile('App.xcodeproj/project.pbxproj')
  const blocks = [...project.matchAll(/isa = XCBuildConfiguration;[\s\S]*?\n\t\t\tname = (\w+);/g)]
  return blocks.filter((block) => block[1] === configuration).map((block) => block[0]).join('\n')
}

/** Xcode のプロジェクトから、ある設定に入っている値をすべて取り出す。ビルドの種類を渡すと、その分だけにする */
function readBuildSettings(name: string, configuration?: BuildConfiguration): Set<string> {
  const settings = configuration
    ? readBuildConfiguration(configuration)
    : readIosFile('App.xcodeproj/project.pbxproj')
  return new Set([...settings.matchAll(new RegExp(`\\b${name} = "?([^";]+)"?;`, 'g'))].map((match) => match[1]))
}

/** Info.plist と同じ形式のファイルから、あるキーの配列の中身を取り出す */
function readPlistArray(key: string, path = 'App/Info.plist'): string[] {
  const plist = readIosFile(path)
  const array = new RegExp(`<key>${key}</key>\\s*<array>([\\s\\S]*?)</array>`).exec(plist)?.[1] ?? ''
  return [...array.matchAll(/<string>(.*?)<\/string>/g)].map((match) => match[1])
}

async function loadCapacitorConfig(mode?: string): Promise<CapacitorConfig> {
  vi.resetModules()
  vi.stubEnv('PHOTLAS_APP_BUILD', mode)
  return (await import('../../capacitor.config')).default
}

describe('Spec#163 - iOS のプロジェクトの設定', () => {
  it('アプリのバージョンが package.json の version と同じ', () => {
    expect(readBuildSettings('MARKETING_VERSION')).toEqual(new Set([version]))
  })

  it('公開する版（1.0.0 以上）には、更新のお願いで開く App Store の URL が入っている', () => {
    // 公開した版に入っていないと、あとから「App Store を開く」ボタンを出せない
    const isReleaseVersion = !isOlderVersion(version, '1.0.0')

    expect(isReleaseVersion && APP_STORE_URL === null).toBe(false)
  })

  it('iOS 17.4 以上を対象にし、アプリの ID が jp.photlas.app になっている', () => {
    expect(readBuildSettings('IPHONEOS_DEPLOYMENT_TARGET')).toEqual(new Set(['17.4']))
    expect(readBuildSettings('PRODUCT_BUNDLE_IDENTIFIER', 'Debug')).toEqual(new Set(['jp.photlas.app']))
    expect(readBuildSettings('PRODUCT_BUNDLE_IDENTIFIER', 'Release')).toEqual(new Set(['jp.photlas.app']))
  })

  it('ホーム画面でも、OS のログインの確認でも、アプリの名前が Photlas と出る', () => {
    const plist = readIosFile('App/Info.plist')
    expect(plist).toMatch(/<key>CFBundleDisplayName<\/key>\s*<string>Photlas<\/string>/)
    expect(plist).toMatch(/<key>CFBundleName<\/key>\s*<string>Photlas<\/string>/)
  })

  it('iPhone は縦だけ、iPad は縦と横のどちらでも使える', () => {
    expect(readPlistArray('UISupportedInterfaceOrientations')).toEqual(['UIInterfaceOrientationPortrait'])
    expect(readPlistArray('UISupportedInterfaceOrientations~ipad')).toEqual([
      'UIInterfaceOrientationPortrait',
      'UIInterfaceOrientationPortraitUpsideDown',
      'UIInterfaceOrientationLandscapeLeft',
      'UIInterfaceOrientationLandscapeRight',
    ])
    expect(readIosFile('App/Info.plist')).not.toContain('UIRequiresFullScreen')
  })

  it('端末がダークモードでも、いつも明るい表示にする', () => {
    // 画面は明るい色しかないので、端末に合わせると、時計などの文字だけが白くなって読みにくい
    expect(readIosFile('App/Info.plist')).toMatch(/<key>UIUserInterfaceStyle<\/key>\s*<string>Light<\/string>/)
  })

  it('Apple のログインと、photlas.jp のリンクを受け取る権限がある', () => {
    const path = 'App/App.entitlements'

    expect(readBuildSettings('CODE_SIGN_ENTITLEMENTS', 'Debug')).toEqual(new Set([path]))
    expect(readBuildSettings('CODE_SIGN_ENTITLEMENTS', 'Release')).toEqual(new Set([path]))
    expect(readPlistArray('com.apple.developer.applesignin', path)).toEqual(['Default'])
    expect(readPlistArray('com.apple.developer.associated-domains', path)).toEqual([
      'applinks:photlas.jp',
      'webcredentials:photlas.jp',
    ])
  })

  it('試用版（Trial）は、正式版と別のアプリの ID にし、有料の登録が要る権限を付けない', () => {
    // 無料の Apple Account では、Apple のログインと Associated Domains の権限があると、実機に入れられない
    expect(readBuildSettings('PRODUCT_BUNDLE_IDENTIFIER', 'Trial')).toEqual(new Set(['jp.photlas.app.trial']))
    expect(readBuildSettings('CODE_SIGN_ENTITLEMENTS', 'Trial')).toEqual(new Set())
  })

  it('試用版（Trial）の署名に使うチームの ID を、プロジェクトに書いていない', () => {
    // 個人の Apple Account に結び付く値なので、Git に入れない trial.local.xcconfig に書く
    expect(readBuildConfiguration('Trial')).not.toBe('')
    expect(readBuildSettings('DEVELOPMENT_TEAM', 'Trial')).toEqual(new Set())
  })

  it('開発用（Debug）のほかは、本番用の中身が入っていないとビルドを止める', () => {
    // 試用版も本番のサーバーにつなぐので、公開用と同じように確かめる
    expect(readIosFile('App.xcodeproj/project.pbxproj')).toContain(
      String.raw`if [ \"$CONFIGURATION\" != \"Debug\" ] && ! grep -q '\"apiUrl\": \"https://photlas.jp\"'`
    )
  })

  it('独自スキーム（photlas://）でアプリを開けるようにしていない', () => {
    // ほかのアプリも名乗れるので、配布するアプリでは使わない。開発中のログインには、登録しなくても使える
    expect(readIosFile('App/Info.plist')).not.toContain('CFBundleURLTypes')
  })

  it('暗号化していない通信（http）を許す設定が入っていない', () => {
    expect(readIosFile('App/Info.plist')).not.toContain('NSAppTransportSecurity')
  })

  it('Spec#164 - 画面をロックしても、ほかのアプリを使っていても、位置の記録を続けられる', () => {
    expect(readPlistArray('UIBackgroundModes')).toEqual(['location'])
    // 「使用中のみ許可」で動くので、「常に許可」は求めない
    expect(readIosFile('App/Info.plist')).not.toContain('NSLocationAlways')
  })

  it('Spec#164 - OS に終了させられても記録を続けられるよう、画面を作る前に記録の処理を始める', () => {
    expect(readIosFile('App/AppDelegate.swift')).toMatch(
      /didFinishLaunchingWithOptions[\s\S]*?RecordingService\.shared\.appDidLaunch\(\)/
    )
  })

  it.each([
    ['NSLocationWhenInUseUsageDescription', '現在地を地図に表示するためと、撮影中の位置を記録するために使います。'],
    // 「正確な位置情報」がオフのときに、今回だけ使う許可を求める説明。目的の名前がそのままキーになる
    ['RecordShootingLocation', '写真の撮影場所を正しく記録するために使います。'],
    ['NSCameraUsageDescription', '投稿する写真やプロフィール画像を撮るために使います。'],
  ])('許可を求めるときの説明 %s が5言語である', (key, japanese) => {
    const { strings } = JSON.parse(readIosFile('App/InfoPlist.xcstrings'))
    const localizations = strings[key].localizations as Record<string, { stringUnit: { value: string } }>

    expect(Object.keys(localizations).sort()).toEqual(['en', 'ja', 'ko', 'zh-Hans', 'zh-Hant'])
    expect(localizations.ja.stringUnit.value).toBe(japanese)
    // 翻訳のファイルにだけあって Info.plist にないと、許可を求めたときにアプリが落ちる
    expect(readIosFile('App/Info.plist')).toContain(`<key>${key}</key>`)
  })
})

describe('Spec#163 - Capacitor の設定', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('何も指定しなければ本番用で、WebView を調べる機能とログを切る', async () => {
    const config = await loadCapacitorConfig()

    expect(config.plugins?.PhotlasAuth).toEqual({ apiUrl: 'https://photlas.jp' })
    expect(config.ios?.webContentsDebuggingEnabled).toBe(false)
    expect(config.loggingBehavior).toBe('none')
  })

  it('開発用では、手元のサーバーにつなぎ、WebView を調べられる', async () => {
    const config = await loadCapacitorConfig('app-dev')

    expect(config.plugins?.PhotlasAuth).toEqual({ apiUrl: 'http://localhost:8080' })
    expect(config.ios?.webContentsDebuggingEnabled).toBe(true)
  })

  it.each([undefined, 'app-dev'])('外部のページをアプリの中で開く設定がない（%s）', async (mode) => {
    const config = await loadCapacitorConfig(mode)

    expect(config.server).toBeUndefined()
  })

  it('知らない名前なら、本番用として進めずに止める', async () => {
    await expect(loadCapacitorConfig('constructor')).rejects.toThrow('アプリ用のビルドの名前')
  })
})
