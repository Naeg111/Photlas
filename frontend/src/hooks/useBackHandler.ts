import { useEffect } from 'react'
import { useLatest } from './useLatest'

/** Android の「戻る」を受け持つ処理。null なら、「戻る」を押しても何もしない */
type BackHandler = (() => void) | null

/** 「戻る」を受け持っている画面。新しく出した（手前にある）ものが後ろに並ぶ */
const activeHandlers: { current: BackHandler }[] = []

/**
 * Spec#163: Android の「戻る」を、この画面が受け持つ。
 *
 * `components/ui` のダイアログは、これを使わなくても「戻る」で閉じる。Escape キーで閉じない、自前の重ね表示で使う。
 * ダイアログより先に受け取るので、上にダイアログを重ねる画面では、その間 isActive を false にする。
 */
export function useBackHandler(handler: BackHandler, isActive = true): void {
  const latestHandler = useLatest(handler)

  useEffect(() => {
    if (!isActive) return
    activeHandlers.push(latestHandler)
    return () => {
      activeHandlers.splice(activeHandlers.lastIndexOf(latestHandler), 1)
    }
  }, [isActive, latestHandler])
}

/** Spec#163: 「戻る」を受け持つ画面があれば任せる。任せたら true を返す */
export function runBackHandler(): boolean {
  const handler = activeHandlers.at(-1)
  handler?.current?.()
  return handler !== undefined
}
