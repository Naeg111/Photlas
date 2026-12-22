import { useEffect, useState } from 'react'
import { API_V1_URL } from '../config/api'
import { fetchJson } from '../utils/fetchJson'

/** ログイン中のユーザーが使えるログインの方法 */
export interface LoginMethods {
  hasPassword: boolean
  /** つながっている SNS（GOOGLE・LINE・APPLE） */
  oauthProviders: string[]
}

/**
 * Spec#163: パスワードの有無と、つながっている SNS を調べるフック。
 *
 * @returns 調べている間と、調べられなかったときは null
 */
export function useLoginMethods(): LoginMethods | null {
  const [loginMethods, setLoginMethods] = useState<LoginMethods | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    const fetchLoginMethods = async () => {
      try {
        const { hasPassword, oauthProviders } = await fetchJson<LoginMethods>(
          `${API_V1_URL}/users/me`,
          { requireAuth: true, signal: controller.signal }
        )
        // サーバーが古い版の間は項目がないので、調べられなかったものとして扱う
        if (typeof hasPassword !== 'boolean' || !Array.isArray(oauthProviders)) return
        setLoginMethods({ hasPassword, oauthProviders })
      } catch {
        // 調べられなくてもアカウント設定は使えるので、null のままにする
      }
    }

    fetchLoginMethods()
    return () => controller.abort()
  }, [])

  return loginMethods
}
