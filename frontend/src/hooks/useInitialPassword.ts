import { useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { API_V1_URL } from '../config/api'
import { ApiError } from '../utils/apiClient'
import { translateErrorCode } from '../utils/apiErrorMessage'
import { fetchJson } from '../utils/fetchJson'
import { notifyIfRateLimited } from '../utils/notifyIfRateLimited'

interface InitialPasswordInput {
  password: string
  /** メールに届いた確認コード */
  code: string
}

/**
 * Spec#163（3.13）: 初めてのパスワードの設定で使う通信（確認コードを送る・パスワードを設定する）。
 * どちらも成功したかどうかを返し、失敗したときは理由を画面に知らせる。
 */
export function useInitialPassword() {
  const { t } = useTranslation()
  const [isSending, setIsSending] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const sendCode = async (): Promise<boolean> => {
    setIsSending(true)
    try {
      await fetchJson(`${API_V1_URL}/auth/oauth2/password-code`, { method: 'POST', requireAuth: true })
      return true
    } catch (error) {
      notifyFailure(error, t, 'settings.sendPasswordCodeFailed')
      return false
    } finally {
      setIsSending(false)
    }
  }

  const setInitialPassword = async (input: InitialPasswordInput): Promise<boolean> => {
    setIsSubmitting(true)
    try {
      await fetchJson(`${API_V1_URL}/auth/oauth2/set-password`, {
        method: 'POST',
        requireAuth: true,
        body: input,
      })
      return true
    } catch (error) {
      notifyFailure(error, t, 'settings.setPasswordFailed')
      return false
    } finally {
      setIsSubmitting(false)
    }
  }

  return { isSending, isSubmitting, sendCode, setInitialPassword }
}

function notifyFailure(error: unknown, t: TFunction, fallbackKey: string): void {
  if (notifyIfRateLimited(error, t)) return
  const code = error instanceof ApiError ? error.code : undefined
  toast.error(translateErrorCode(code, t, fallbackKey))
}
