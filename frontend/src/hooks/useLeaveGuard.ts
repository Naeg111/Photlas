import { useEffect } from 'react'
import { useLatest } from './useLatest'

/** 今の画面を離れる前の確認を受け持つ処理。離れてよくなったら proceed を呼ぶ */
type LeaveGuard = (proceed: () => void) => void

/** 確認を受け持てる画面は1つだけ。同時に2つ以上の画面が使うようになったら、順に確かめる形に変える */
let activeGuard: LeaveGuard | null = null

/** Spec#163: 途中の入力がある画面が、リンクから別の画面へ移る前の確認を受け持つ。画面を閉じたら終わる */
export function useLeaveGuard(guard: LeaveGuard): void {
  const latestGuard = useLatest(guard)

  useEffect(() => {
    const currentGuard: LeaveGuard = (proceed) => latestGuard.current(proceed)
    activeGuard = currentGuard
    return () => {
      if (activeGuard === currentGuard) activeGuard = null
    }
  }, [latestGuard])
}

/** Spec#163: 今の画面を離れてよいかを確かめてから進む。途中の入力がある画面がなければ、すぐ進む */
export function leaveScreen(proceed: () => void): void {
  if (activeGuard) activeGuard(proceed)
  else proceed()
}
