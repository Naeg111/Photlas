import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { injectAppCsp } from './appCsp'
import { findAppBuild, type AppBuild } from './appBuild'

/** Spec#163: アプリに同梱する index.html に入れる CSP のテスト */
const INLINE_SCRIPT = "console.log('inline')"
const HTML = `<!doctype html><html><head><meta charset="UTF-8" /><script>${INLINE_SCRIPT}</script>`
  + '<script type="application/ld+json">{"name":"Photlas"}</script>'
  + '<script type="module" src="/assets/index.js"></script></head><body></body></html>'

function appBuildOf(mode: string): AppBuild {
  const appBuild = findAppBuild(mode)
  if (!appBuild) throw new Error(`no such mode: ${mode}`)
  return appBuild
}

/** 「決まりの名前 → 許す相手の一覧」にする */
function parseCsp(csp: string): Record<string, string[]> {
  const directives = csp.split(';').map(directive => directive.trim().split(/\s+/)).filter(([name]) => name)
  return Object.fromEntries(directives.map(([name, ...sources]) => [name, sources]))
}

function cspOf(mode: string, html = HTML): Record<string, string[]> {
  const document = new DOMParser().parseFromString(injectAppCsp(html, appBuildOf(mode)), 'text/html')
  const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]')
  return parseCsp(meta?.getAttribute('content') ?? '')
}

/** Web の CSP（CloudFront が付ける） */
function webCsp(): Record<string, string[]> {
  const terraform = readFileSync(
    path.resolve(process.cwd(), '../infra/terraform/envs/prod/cloudfront_policies.tf'), 'utf-8'
  )
  return parseCsp(/content_security_policy = "([^"]+)"/.exec(terraform)?.[1] ?? '')
}

describe('injectAppCsp', () => {
  it('Spec#163 - 最初のスクリプトより前に入れる（あとに入れると、前のスクリプトに効かない）', () => {
    const html = injectAppCsp(HTML, appBuildOf('app'))

    expect(html.indexOf('Content-Security-Policy')).toBeGreaterThan(-1)
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<script'))
  })

  it('Spec#163 - ページに書かれたスクリプトは、同梱したもの（ハッシュが合うもの）だけ動かす', () => {
    const { 'script-src': scriptSources } = cspOf('app')
    const hash = createHash('sha256').update(INLINE_SCRIPT).digest('base64')

    expect(scriptSources).toContain(`'sha256-${hash}'`)
    expect(scriptSources).not.toContain("'unsafe-inline'")
    // 外部ファイルのスクリプトと、動かないデータ（JSON-LD）のハッシュは要らない
    expect(scriptSources.filter(source => source.startsWith("'sha256-"))).toHaveLength(1)
  })

  it('Spec#163 - data-src のように、名前の一部に src が付く属性があっても、ページに書かれたスクリプトとして扱う', () => {
    const html = HTML.replace(`<script>${INLINE_SCRIPT}`, `<script data-src="x">${INLINE_SCRIPT}`)
    const hash = createHash('sha256').update(INLINE_SCRIPT).digest('base64')

    expect(cspOf('app', html)['script-src']).toContain(`'sha256-${hash}'`)
  })

  it('Spec#163 - API の呼び先を許し、本番用では暗号化していない通信を許さない', () => {
    const { 'connect-src': connectSources } = cspOf('app')

    expect(connectSources).toContain('https://photlas.jp')
    expect(connectSources.some(source => source.startsWith('http:'))).toBe(false)
  })

  it('Spec#163 - 開発用では、ローカルのバックエンドへの通信を許す', () => {
    expect(cspOf('app-dev')['connect-src']).toContain('http://localhost:8080')
  })

  it('Spec#163 - スクリプトと API の呼び先のほかは、Web の CSP と同じにする', () => {
    const { 'script-src': appScripts, 'connect-src': appConnects, ...appOthers } = cspOf('app')
    const { 'script-src': webScripts, 'connect-src': webConnects, ...webOthers } = webCsp()

    expect(appOthers).toEqual(webOthers)
    expect(appConnects).toEqual([...webConnects, 'https://photlas.jp'])
    expect(appScripts.filter(source => !source.startsWith("'sha256-")))
      .toEqual(webScripts.filter(source => source !== "'unsafe-inline'"))
  })
})
