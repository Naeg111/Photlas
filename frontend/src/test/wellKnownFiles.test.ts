import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { version } from '../../package.json'
import { parseAppLink } from '../utils/appLink'
import { isOlderVersion } from '../utils/isOlderVersion'
import { APP_LINK_EXAMPLE_PATHS } from './appLinkPaths'

/**
 * Spec#163: photlas.jp のリンクをアプリで開くために、OS が読みに来る2つのファイルのテスト。
 *
 * アプリを見分ける値（Apple のチーム ID、Android の署名の指紋）は、ストアに登録するまで決まらないので、それまでは空にしておく。
 */
interface AppleSiteAssociation {
  applinks: { details: { appIDs: string[]; components: UrlComponent[] }[] }
  webcredentials: { apps: string[] }
}

interface UrlComponent {
  '/': string
  exclude?: boolean
}

interface AndroidStatement {
  relation: string[]
  target: { namespace: string; package_name: string; sha256_cert_fingerprints: string[] }
}

function readWellKnownFile<T>(name: string): T {
  return JSON.parse(readFileSync(join(__dirname, '../../public/.well-known', name), 'utf-8'))
}

const { applinks, webcredentials } = readWellKnownFile<AppleSiteAssociation>('apple-app-site-association')
const [appleLinks] = applinks.details
const androidStatements = readWellKnownFile<AndroidStatement[]>('assetlinks.json')
const androidFingerprints = androidStatements[0].target.sha256_cert_fingerprints

/** Apple の書き方の記号と、同じ意味の正規表現 */
const APPLE_PATTERN_SYMBOLS: Record<string, string> = { '*': '.*', '?': '.', '$(digit)': '[0-9]' }

function matchesApplePattern(pattern: string, path: string): boolean {
  const source = pattern.replace(/\$\(digit\)|[*?]/g, (symbol) => APPLE_PATTERN_SYMBOLS[symbol])
  return new RegExp(`^${source}$`).test(path)
}

/** 上から順に見て、最初に合った決まりに従う */
function isOpenedByIos(path: string): boolean {
  const component = appleLinks.components.find((candidate) => matchesApplePattern(candidate['/'], path))
  return component !== undefined && !component.exclude
}

describe('Spec#163 - OS に渡す、アプリとリンクの対応のファイル', () => {
  it.each(APP_LINK_EXAMPLE_PATHS)('iOS に渡す一覧と、画面側の判定がそろっている（%s）', (path) => {
    expect(isOpenedByIos(path)).toBe(parseAppLink(`https://photlas.jp${path}`) !== null)
  })

  it('iOS では、リンクを開くアプリと、ログインの戻り先を受け取るアプリが同じ', () => {
    expect(applinks.details).toHaveLength(1)
    expect(webcredentials.apps).toEqual(appleLinks.appIDs)
    for (const appId of appleLinks.appIDs) expect(appId).toMatch(/^[A-Z0-9]{10}\.jp\.photlas\.app$/)
  })

  it('Android では、jp.photlas.app だけにリンクを開くことを許す', () => {
    expect(androidStatements).toEqual([{
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: 'jp.photlas.app',
        sha256_cert_fingerprints: androidFingerprints,
      },
    }])
    for (const fingerprint of androidFingerprints) expect(fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)
  })

  it.each([
    ['iOS のアプリの ID', appleLinks.appIDs],
    ['Android の署名の指紋', androidFingerprints],
  ])('公開する版（1.0.0 以上）には、%s が入っている', (_, values) => {
    // 入っていないと、共有リンクやメールのリンクからアプリが開かず、Google・LINE のログインも終えられない
    const isReleaseVersion = !isOlderVersion(version, '1.0.0')

    expect(isReleaseVersion && values.length === 0).toBe(false)
  })
})
