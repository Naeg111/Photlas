import { useCallback } from 'react'
import { OAUTH_LOGIN_TOAST_FLAG_KEY } from '../config/app'
import { useAuth } from '../contexts/AuthContext'
import { fetchLoginUser } from '../utils/fetchLoginUser'
import { isNativeApp } from '../utils/nativeApp'

interface CompleteLoginOptions {
  /** 「ログインしました」を出すか。利用規約の同意などが済んでから出る（useOAuthLoginToast） */
  showsLoginToast: boolean
}

type CompleteLogin = (accessToken: string, options?: CompleteLoginOptions) => Promise<void>

/** Spec#163: SNS ログインや連携で受け取った通行証から、ユーザー情報を取り、ログインした状態にする処理を返す */
export function useCompleteLogin(): CompleteLogin {
  const { login, logout } = useAuth()

  return useCallback(async (accessToken, { showsLoginToast } = { showsLoginToast: false }) => {
    try {
      const user = await fetchLoginUser(accessToken)
      if (showsLoginToast) sessionStorage.setItem(OAUTH_LOGIN_TOAST_FLAG_KEY, '1')
      login(user, accessToken, true)
    } catch (error) {
      // アプリでは、ネイティブ側がもうログインを保存しているので、消してログインしていない状態にそろえる
      if (isNativeApp()) logout()
      throw error
    }
  }, [login, logout])
}
