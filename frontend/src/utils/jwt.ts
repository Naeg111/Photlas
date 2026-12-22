/**
 * Spec#163: 通行証（JWT）の中身を読むヘルパー。
 *
 * 署名は確かめないので、読んだ値は期限の目安など、画面の都合にだけ使う（本人かどうかはサーバーが確かめる）。
 */

export interface JwtPayload {
  /** 発行時刻（1970年からの秒数） */
  iat?: number
  /** 期限（1970年からの秒数） */
  exp?: number
}

/** 通行証の中身を返す。読めないときは null。 */
export function readJwtPayload(token: string): JwtPayload | null {
  try {
    const encoded = token.split('.')[1]
    // JWT は base64 の「+」「/」を「-」「_」に置き換えて書く。atob が読める形に戻す
    const payload: unknown = JSON.parse(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')))
    return typeof payload === 'object' ? (payload as JwtPayload | null) : null
  } catch {
    return null
  }
}
