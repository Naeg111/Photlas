import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { leaveScreen, useLeaveGuard } from './useLeaveGuard'

/** Spec#163: リンクから別の画面へ移る前の確認のテスト */
describe('useLeaveGuard', () => {
  it('Spec#163 - 途中の入力がある画面がなければ、すぐ移る', () => {
    const proceed = vi.fn()

    leaveScreen(proceed)

    expect(proceed).toHaveBeenCalledOnce()
  })

  it('Spec#163 - 途中の入力がある画面が出ている間は、その画面に任せる', () => {
    const guard = vi.fn()
    const proceed = vi.fn()
    const { unmount } = renderHook(() => useLeaveGuard(guard))

    leaveScreen(proceed)

    expect(guard).toHaveBeenCalledOnce()
    expect(proceed).not.toHaveBeenCalled()

    unmount()
    leaveScreen(proceed)
    expect(proceed).toHaveBeenCalledOnce()
  })

  it('Spec#163 - いつも、最後に描画したときの処理を呼ぶ', () => {
    const [first, second] = [vi.fn(), vi.fn()]
    const { rerender } = renderHook(({ guard }) => useLeaveGuard(guard), { initialProps: { guard: first } })

    rerender({ guard: second })
    leaveScreen(vi.fn())

    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledOnce()
  })
})
