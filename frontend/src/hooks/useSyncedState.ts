import { useCallback, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'

/**
 * state と同じ値を、ref からもすぐに読めるカスタムフック。
 *
 * 時間のかかる処理（写真を1枚ずつ送るなど）の途中で、画面を描き直す前の最新の値を読みたいときに使う。
 *
 * @returns [画面の表示に使う値, 処理の途中で読む ref, 今の値から次の値を作る更新関数]
 */
export function useSyncedState<T>(
  initialValue: T
): [T, MutableRefObject<T>, (update: (current: T) => T) => void] {
  const [value, setValue] = useState(initialValue)
  const ref = useRef(initialValue)
  const update = useCallback((updater: (current: T) => T) => {
    ref.current = updater(ref.current)
    setValue(ref.current)
  }, [])
  return [value, ref, update]
}
