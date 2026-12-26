import { WEB_ORIGIN } from './webPageUrl'

/** OS から渡された URL の、アプリでの開き方 */
export type AppLink =
  /** アプリの中の同じ画面を開く */
  | { kind: 'page'; path: string }
  /** ログインの戻り先。ログインの続きをする */
  | { kind: 'loginCallback'; url: string }

const LOGIN_CALLBACK_PATH = '/app/auth/callback'

/** 確認用のトークンなどが付くので、`?` 以降も渡す画面（メールのリンク） */
const MAIL_LINK_PATHS: readonly string[] = [
  '/verify-email',
  '/reset-password',
  '/confirm-email-change',
  '/review-location',
]

const PHOTO_PATH_PATTERN = /^\/photo-viewer\/\d+$/

/**
 * Spec#163: アプリで開く URL か（SPEC-0163 の 3.4 の一覧）を確かめる。一覧にないものは null を返す。
 *
 * 一覧を変えるときは、OS に渡す一覧（`.well-known/apple-app-site-association` など）も合わせて直す。
 */
export function parseAppLink(url: string): AppLink | null {
  if (!URL.canParse(url)) return null
  const { origin, username, pathname, search } = new URL(url)
  if (origin !== WEB_ORIGIN || username) return null

  // ここで見るのは場所だけ。付いてくる値（コードなど）は、受け取ったネイティブ側（LoginCallback.swift・LoginCallback.kt）が確かめる
  if (pathname === LOGIN_CALLBACK_PATH) return { kind: 'loginCallback', url }

  const path = pathname.replace(/\/$/, '')
  if (MAIL_LINK_PATHS.includes(path)) return { kind: 'page', path: path + search }
  return isPhotoPath(path) ? { kind: 'page', path } : null
}

/** 地図の画面の上に、写真の詳細を重ねて出す URL か */
export function isPhotoPath(path: string): boolean {
  return PHOTO_PATH_PATTERN.test(path)
}
