import { createHash } from 'node:crypto'
import type { AppBuild } from './appBuild'

/**
 * Spec#163: アプリに同梱する index.html の CSP（読み込んでよい相手を決める設定）。
 *
 * Web の CSP は CloudFront が付けるので、同梱したファイルには付かない。そのため、ビルドのときに `<meta>` で入れる。
 * 許す相手は Web（`infra/terraform/envs/prod/cloudfront_policies.tf`）と同じにする。違いは次の2つ。
 * - `connect-src` に API の呼び先を足す（アプリでは、同じ場所（'self'）ではなくなるため）
 * - `script-src` の 'unsafe-inline' の代わりに、ページに書いたスクリプトのハッシュを入れる
 */
const CHARSET_TAG = '<meta charset="UTF-8" />'

function buildAppCsp(html: string, { apiUrl }: AppBuild): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${hashInlineScripts(html).join(' ')} https://www.googletagmanager.com https://www.google-analytics.com`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https://*.photlas.jp https://*.cloudfront.net https://*.mapbox.com https://*.s3.ap-northeast-1.amazonaws.com",
    `connect-src 'self' https://*.photlas.jp https://*.mapbox.com https://events.mapbox.com https://www.google-analytics.com https://*.sentry.io https://*.cloudfront.net https://*.s3.ap-northeast-1.amazonaws.com ${apiUrl}`,
    "worker-src 'self' blob:",
    'child-src blob:',
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; ')
}

/** ページに直接書かれたスクリプトのハッシュ。外部ファイルのものと、動かないデータ（JSON-LD）は除く */
function hashInlineScripts(html: string): string[] {
  return [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)]
    // \b だと data-src= にも当たるので、属性の前の空白で見分ける
    .filter(([, attributes]) => !/\ssrc=|application\/ld\+json/.test(attributes))
    .map(([, , script]) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`)
}

/** ビルドの最後の index.html に CSP を入れる。前にあるスクリプトには効かないので、文字コードの指定のすぐ後に置く */
export function injectAppCsp(html: string, appBuild: AppBuild): string {
  if (!html.includes(CHARSET_TAG)) throw new Error('index.html に、CSP を入れる場所が見つかりません')
  const csp = buildAppCsp(html, appBuild)
  return html.replace(CHARSET_TAG, `${CHARSET_TAG}\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`)
}
