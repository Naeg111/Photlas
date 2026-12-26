import { App as CapacitorApp } from '@capacitor/app'
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { minimizeApp } from '../native/minimizeApp'
import { getAppPlatform } from '../utils/nativeApp'
import { runBackHandler } from './useBackHandler'
import { useLatest } from './useLatest'

/**
 * Spec#163: Android の「戻る」（画面下の ◁ や、戻るしぐさ）を受け取る。
 *
 * ダイアログを開いても履歴は増えないので、そのままでは「戻る」でダイアログを閉じられない。
 * 順に、手前の画面を閉じる → 前の画面に戻る → 最初の画面ならアプリを裏に回す。
 */
export function useBackButton(): void {
  const navigate = useNavigate()
  const latestGoBack = useLatest(() => {
    if (runBackHandler() || pressEscape()) return
    if (hasPreviousPage()) navigate(-1)
    else minimizeApp()
  })

  useEffect(() => {
    if (getAppPlatform() !== 'android') return
    const listener = CapacitorApp.addListener('backButton', () => latestGoBack.current())
    return () => { void listener.then(({ remove }) => remove()) }
  }, [latestGoBack])
}

/**
 * Escape キーを押したことにして、手前のダイアログを閉じる。
 * ダイアログが閉じたか、閉じるのを止めた（閉じてはいけない画面だった）なら true を返す。
 *
 * ダイアログ（Radix UI）は document で Escape キーを待っている。そこに直接送るので、入力欄や地図には届かない。
 * ほかの部品が document で Escape キーを受け取って preventDefault すると、「戻る」が効かなくなるので、足さないこと。
 */
function pressEscape(): boolean {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  return !document.dispatchEvent(event)
}

/**
 * 前の画面があるか。React Router が履歴に付ける番号（最初の画面が 0）で確かめる。
 *
 * イベントに付いてくる canGoBack は使わない。画面に触れずに進んだとき（リンクから開いたときなど）は、
 * 前の画面があっても false になるため。
 */
function hasPreviousPage(): boolean {
  return (window.history.state?.idx ?? 0) > 0
}
