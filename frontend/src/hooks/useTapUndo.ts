import { useCallback, useMemo, useRef } from 'react'

/**
 * スマホで、選択肢に指を置いてそのままスクロールしたときに、選んだことを取り消すカスタムフック。
 *
 * 選択肢は、指を置いた時点（pointerdown）で選ぶ作りにしている。そのままだと、スクロールしようとして
 * 触れただけの選択肢が選ばれてしまうため、指を離す前にスクロールが始まったら元に戻す。
 *
 * @returns rememberUndo: 選んだときに、元に戻す処理を覚えておく関数
 *          scrollHandlers: スクロールする要素に付けるイベントハンドラー
 */
export function useTapUndo() {
  const undoRef = useRef<(() => void) | null>(null)

  const rememberUndo = useCallback((undo: () => void) => {
    undoRef.current = undo
  }, [])

  const scrollHandlers = useMemo(() => {
    const handleScroll = () => {
      const undo = undoRef.current
      undoRef.current = null
      undo?.()
    }
    const handleRelease = () => {
      undoRef.current = null
    }
    return {
      onScroll: handleScroll,
      onTouchMove: handleScroll,
      onPointerUp: handleRelease,
      onKeyUp: handleRelease,
    }
  }, [])

  return { rememberUndo, scrollHandlers }
}
