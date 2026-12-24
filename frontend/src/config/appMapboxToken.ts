import type { AppBuild } from './appBuild'

/**
 * Spec#163: アプリ専用の Mapbox のトークンを入れる環境変数の名前（`frontend/.env.local` に書く）。
 *
 * Web のトークンは Web サイトからの通信だけを許しているので、アプリでは使えない。
 * 名前を `VITE_` で始めないのは、制限をかけられないこのトークンを、Web のビルドに混ぜないため。
 */
export const APP_MAPBOX_TOKEN_NAME = 'PHOTLAS_APP_MAPBOX_TOKEN'

/** 公開してよいトークンの先頭の文字。`sk.` で始まる秘密のトークンは、アプリに入れると取り出されてしまう */
const PUBLIC_TOKEN_PREFIX = 'pk.'

/** アプリに入れるトークンを決める。本番用のビルドで入っていないときと、公開用でないときは止める */
export function resolveAppMapboxToken(token: string | undefined, { isDevelopment }: AppBuild): string {
  if (!token) return handleMissingToken(isDevelopment)
  if (!token.startsWith(PUBLIC_TOKEN_PREFIX)) {
    throw new Error(`${APP_MAPBOX_TOKEN_NAME} には、${PUBLIC_TOKEN_PREFIX} で始まる公開用のトークンを入れてください`)
  }
  return token
}

function handleMissingToken(isDevelopment: boolean): string {
  const message = `${APP_MAPBOX_TOKEN_NAME} が入っていないので、アプリで地図が出ません（frontend/.env.local に書いてください）`
  if (!isDevelopment) throw new Error(message)
  console.warn(message)
  return ''
}
