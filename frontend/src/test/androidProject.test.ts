import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CapacitorConfig } from '@capacitor/cli'
import { version } from '../../package.json'
import { GOOGLE_PLAY_URL } from '../config/app'
import { parseAppLink } from '../utils/appLink'
import { isOlderVersion } from '../utils/isOlderVersion'
import { APP_LINK_EXAMPLE_PATHS } from './appLinkPaths'

/**
 * Spec#163: Android アプリの設定のテスト。
 * Android Studio の画面で変えられる設定や、保護の設定が、知らないうちに変わっていないかを確かめる。
 */
const ANDROID_DIR = join(__dirname, '../../android')

function readAndroidFile(path: string): string {
  return readFileSync(join(ANDROID_DIR, path), 'utf-8')
}

function readXml(path: string): Document {
  return new DOMParser().parseFromString(readAndroidFile(path), 'application/xml')
}

/** 要素に付いている `android:` の設定を読む */
function readAttribute(element: Element | null, name: string): string | null {
  return element?.getAttribute(`android:${name}`) ?? null
}

const manifest = readXml('app/src/main/AndroidManifest.xml')
const developmentManifest = readXml('app/src/debug/AndroidManifest.xml')
const application = manifest.querySelector('application')

/** リンクからアプリを開く設定（ホーム画面から開く設定は除く） */
function findLinkFilters(source: Document): Element[] {
  return [...source.querySelectorAll('intent-filter')].filter((filter) => filter.querySelector('data'))
}

/** OS に渡す一覧のうち、パスの決まりに合うか */
function isOpenedByAndroid(path: string): boolean {
  return findLinkFilters(manifest).flatMap((filter) => [...filter.querySelectorAll('data')]).some((data) => {
    const pattern = readAttribute(data, 'pathAdvancedPattern')
    return readAttribute(data, 'path') === path || (pattern !== null && new RegExp(`^${pattern}$`).test(path))
  })
}

async function loadCapacitorConfig(mode?: string): Promise<CapacitorConfig> {
  vi.resetModules()
  vi.stubEnv('PHOTLAS_APP_BUILD', mode)
  return (await import('../../capacitor.config')).default
}

describe('Spec#163 - Android のプロジェクトの設定', () => {
  it('アプリの ID が jp.photlas.app で、Android 13 以上を対象にしている', () => {
    expect(readAndroidFile('app/build.gradle')).toContain('applicationId "jp.photlas.app"')
    expect(readAndroidFile('variables.gradle')).toContain('minSdkVersion = 33')
  })

  it('アプリのバージョンを package.json から読む', () => {
    expect(readAndroidFile('app/build.gradle')).toMatch(/versionName .*package\.json.*\.version/)
  })

  it('公開する版（1.0.0 以上）には、更新のお願いで開く Google Play の URL が入っている', () => {
    const isReleaseVersion = !isOlderVersion(version, '1.0.0')

    expect(isReleaseVersion && GOOGLE_PLAY_URL === null).toBe(false)
  })

  it('アプリのデータを、バックアップにも機種変更の移行にも入れない', () => {
    // 端末ごとに分けている更新用トークンが、別の端末に移らないようにする
    expect(readAttribute(application, 'allowBackup')).toBe('false')
    expect(readAttribute(application, 'dataExtractionRules')).toBe('@xml/data_extraction_rules')

    const rules = readXml('app/src/main/res/xml/data_extraction_rules.xml')
    for (const way of ['cloud-backup', 'device-transfer']) {
      const excluded = [...rules.querySelectorAll(`${way} > exclude`)].map((rule) => rule.getAttribute('domain'))
      expect(excluded, way).toEqual(expect.arrayContaining(['root', 'file', 'database', 'sharedpref', 'external']))
      expect(rules.querySelector(`${way} > include`)).toBeNull()
    }
  })

  it('配布するアプリでは、暗号化していない通信（http）を許さない', () => {
    expect(readAttribute(application, 'usesCleartextTraffic')).toBe('false')
    expect(readAttribute(application, 'networkSecurityConfig')).toBeNull()
  })

  it('開発用のビルドで http を許すのは、手元のサーバーだけ', () => {
    const config = readXml('app/src/debug/res/xml/network_security_config.xml')
    const permitted = [...config.querySelectorAll('[cleartextTrafficPermitted="true"]')]

    expect(permitted.map((element) => element.tagName)).toEqual(['domain-config'])
    expect([...permitted[0].querySelectorAll('domain')].map((domain) => domain.textContent)).toEqual(['localhost'])
  })

  it('独自スキーム（photlas://）で開けるのは、開発用のビルドだけ', () => {
    const readSchemes = (source: Document) =>
      [...source.querySelectorAll('data')].map((data) => readAttribute(data, 'scheme')).filter(Boolean)

    expect(readSchemes(manifest)).toEqual(['https'])
    expect(readSchemes(developmentManifest)).toEqual(['photlas'])
  })

  it('photlas.jp のリンクを、確かめ済みのアプリとして受け取る', () => {
    const [filter, ...others] = findLinkFilters(manifest)

    expect(others).toEqual([])
    expect(readAttribute(filter, 'autoVerify')).toBe('true')
    expect([...filter.querySelectorAll('data')].map((data) => readAttribute(data, 'host')).filter(Boolean))
      .toEqual(['photlas.jp'])
  })

  it.each(APP_LINK_EXAMPLE_PATHS)('OS に渡す一覧と、画面側の判定がそろっている（%s）', (path) => {
    expect(isOpenedByAndroid(path)).toBe(parseAppLink(`https://photlas.jp${path}`) !== null)
  })

  it('外から開ける画面は1つだけで、同じ画面を2つ作らない', () => {
    const exported = [...manifest.querySelectorAll('*')].filter((element) => readAttribute(element, 'exported') === 'true')

    expect(exported.map((element) => readAttribute(element, 'name'))).toEqual(['.MainActivity'])
    expect(readAttribute(exported[0], 'launchMode')).toBe('singleTask')
  })

  it('使う権限は、通信・位置情報・記録中の通知だけ', () => {
    const permissions = [...manifest.querySelectorAll('uses-permission')].map((element) => readAttribute(element, 'name'))

    expect(permissions.sort()).toEqual([
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
      // Spec#164: 裏に回しても位置の記録を続けるためのもの。ACCESS_BACKGROUND_LOCATION は求めない
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
      'android.permission.INTERNET',
      'android.permission.POST_NOTIFICATIONS',
    ])
  })

  it('GPS のない端末でも入れられる', () => {
    // 現在地の権限を書くと、Google Play は GPS のある端末だけを対象にしてしまう
    const optional = [...manifest.querySelectorAll('uses-feature')]
      .filter((element) => readAttribute(element, 'required') === 'false')
      .map((element) => readAttribute(element, 'name'))

    expect(optional).toEqual(expect.arrayContaining(['android.hardware.location', 'android.hardware.location.gps']))
  })

  it('端末がダークモードでも、いつも明るい表示にする', () => {
    const styles = readAndroidFile('app/src/main/res/values/styles.xml')

    expect(styles).toContain('Theme.AppCompat.Light.NoActionBar')
    expect(styles).not.toContain('DayNight')
    expect(existsSync(join(ANDROID_DIR, 'app/src/main/res/values-night'))).toBe(false)
  })

  it('署名の鍵を、リポジトリに入れない', () => {
    const ignored = readAndroidFile('.gitignore').split('\n')

    expect(ignored).toEqual(expect.arrayContaining(['*.jks', '*.keystore', 'google-services.json']))
  })

  it('ビルドの道具（Gradle）を、中身を照合してから使う', () => {
    expect(readAndroidFile('gradle/wrapper/gradle-wrapper.properties')).toMatch(/^distributionSha256Sum=[0-9a-f]{64}$/m)
  })
})

describe('Spec#164 - 位置の記録の Android の設定', () => {
  const RECORDING_DIR = '../native/photlas-recording'
  const recordingManifest = readXml(`${RECORDING_DIR}/android/src/main/AndroidManifest.xml`)

  it('記録のサービスは、位置情報の種類で、アプリを「最近使ったアプリ」から消したら止まる', () => {
    const service = recordingManifest.querySelector('service')

    expect(readAttribute(service, 'foregroundServiceType')).toBe('location')
    expect(readAttribute(service, 'stopWithTask')).toBe('true')
  })

  it('記録のサービスと「停止」ボタンの受け口を、ほかのアプリから呼べない', () => {
    const parts = [...recordingManifest.querySelectorAll('service, receiver')]

    expect(parts.map((part) => readAttribute(part, 'exported'))).toEqual(['false', 'false'])
  })

  it.each([
    ['values', 'en', 'en'],
    ['values-ja', 'ja', 'ja'],
    ['values-ko', 'ko', 'ko'],
    ['values-b+zh+Hans', 'zh-Hans', 'zh-CN'],
    ['values-b+zh+Hant', 'zh-Hant', 'zh-TW'],
  ])('記録が止まったときの通知の文が、画面・iOS とそろっている（%s）', (folder, iosLanguage, webLanguage) => {
    // Given
    const strings = readXml(`${RECORDING_DIR}/android/src/main/res/${folder}/strings.xml`)
    const readString = (name: string) =>
      strings.querySelector(`string[name="recording_${name}"]`)?.textContent?.replace(/\\'/g, "'")
    const iosTexts = JSON.parse(readAndroidFile(`${RECORDING_DIR}/ios/Sources/PhotlasRecording/Resources/Localizable.xcstrings`)).strings
    const webTexts = JSON.parse(readAndroidFile(`../src/i18n/locales/${webLanguage}.json`)).recording.notice
    const notices = ['timeLimit', 'battery', 'cannotSave', 'locationSettingsChanged', 'simulatedLocation', 'loginExpired']

    // When / Then
    for (const notice of notices) {
      const text = readString(`stopped_${notice.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`)
      expect(text, notice).toBe(iosTexts[notice].localizations[iosLanguage].stringUnit.value)
      expect(text, notice).toBe(webTexts[notice])
    }
    expect(readString('stopped_title')).toBe(iosTexts.title.localizations[iosLanguage].stringUnit.value)
    for (const name of ['ongoing', 'stop', 'channel_ongoing', 'channel_stopped']) expect(readString(name), name).toBeTruthy()
  })
})

describe('Spec#163 - Capacitor の Android の設定', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each([
    [undefined, false],
    ['app-dev', true],
  ])('WebView の中身を調べる機能は、開発用だけで使える（%s）', async (mode, isAllowed) => {
    const config = await loadCapacitorConfig(mode)

    expect(config.android?.webContentsDebuggingEnabled).toBe(isAllowed)
    expect(config.android?.allowMixedContent).toBeUndefined()
  })

  it('端末がダークモードでも、時計などの文字を黒くする', async () => {
    const config = await loadCapacitorConfig()

    expect(config.plugins?.SystemBars).toEqual({ style: 'LIGHT' })
  })
})
