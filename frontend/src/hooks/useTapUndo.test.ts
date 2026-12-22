import { describe, it, expect, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useTapUndo } from './useTapUndo'

/** スマホで、選択肢に指を置いてそのままスクロールしたときに、選んだことを取り消す */
describe('useTapUndo', () => {
  it('選んだあとにスクロールすると、1回だけ取り消す', () => {
    const undo = vi.fn()
    const { result } = renderHook(() => useTapUndo())
    result.current.rememberUndo(undo)
    result.current.scrollHandlers.onTouchMove()
    result.current.scrollHandlers.onScroll()
    expect(undo).toHaveBeenCalledTimes(1)
  })

  it.each(['onPointerUp', 'onKeyUp'] as const)('指やキーを離したあと（%s）のスクロールでは取り消さない', (release) => {
    const undo = vi.fn()
    const { result } = renderHook(() => useTapUndo())
    result.current.rememberUndo(undo)
    result.current.scrollHandlers[release]()
    result.current.scrollHandlers.onScroll()
    expect(undo).not.toHaveBeenCalled()
  })
})
