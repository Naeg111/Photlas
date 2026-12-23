import { useCallback, useEffect, useState } from 'react'
import { checkAppStartup, type AppStartupResult } from '../utils/checkAppStartup'
import { MAINTENANCE_DETECTED_EVENT } from '../utils/maintenance'

/** アプリを使えない理由。どれでもなければ null */
export type StartupNotice = 'updateRequired' | 'maintenance' | 'offline'

interface UseStartupCheckReturn {
  notice: StartupNotice | null
  /** 起動時の確認が済み、使い始めているか */
  hasStarted: boolean
  isChecking: boolean
  /** メンテナンス中の画面でもう一度試したが、通信できなかったか */
  hasRetryFailed: boolean
  handleRetry: () => void
}

/** 確認の結果から、次に出す画面を決める */
function decideNotice(result: AppStartupResult, current: StartupNotice | null): StartupNotice | null {
  if (result === 'ok') return null
  if (result !== 'failed') return result
  // 確かめられなかっただけなので、メンテナンスが終わったとも、古い版でなくなったとも限らない
  if (current === 'maintenance' || current === 'updateRequired') return current
  // 電波がないと地図を読み込めず、起動の画面のまま止まってしまうので、理由を出す。
  // 電波はあるのに確かめられないときは、そのまま使えるようにする（サーバーだけが故障したときも、地図は見られるように）
  return navigator.onLine ? null : 'offline'
}

/** Spec#163: アプリの起動時の確認と、使っている途中で始まったメンテナンスの検知 */
export function useStartupCheck(): UseStartupCheckReturn {
  const [notice, setNotice] = useState<StartupNotice | null>(null)
  const [hasStarted, setHasStarted] = useState(false)
  const [isChecking, setIsChecking] = useState(true)
  const [hasRetryFailed, setHasRetryFailed] = useState(false)

  const applyResult = useCallback((result: AppStartupResult) => {
    setNotice(current => decideNotice(result, current))
    setHasRetryFailed(result === 'failed')
    setIsChecking(false)
  }, [])

  // checkAppStartup は、失敗しても例外を投げずに 'failed' を返す
  useEffect(() => {
    checkAppStartup().then(applyResult)
  }, [applyResult])

  useEffect(() => {
    if (!isChecking && !notice) setHasStarted(true)
  }, [isChecking, notice])

  useEffect(() => {
    const handleMaintenance = () => {
      setNotice(current => current === 'updateRequired' ? current : 'maintenance')
      setHasRetryFailed(false)
    }
    window.addEventListener(MAINTENANCE_DETECTED_EVENT, handleMaintenance)
    return () => window.removeEventListener(MAINTENANCE_DETECTED_EVENT, handleMaintenance)
  }, [])

  const handleRetry = useCallback(() => {
    setIsChecking(true)
    checkAppStartup().then(applyResult)
  }, [applyResult])

  return { notice, hasStarted, isChecking, hasRetryFailed, handleRetry }
}
