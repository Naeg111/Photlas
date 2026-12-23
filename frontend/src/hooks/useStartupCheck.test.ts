import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkAppStartup } from '../utils/checkAppStartup'
import { useStartupCheck } from './useStartupCheck'

vi.mock('../utils/checkAppStartup', () => ({ checkAppStartup: vi.fn() }))

/** Spec#163: 画面からは起こせない順番のテスト。画面を通した動きは AppStartupGate.test.tsx で確かめる */
describe('useStartupCheck', () => {
  beforeEach(() => {
    vi.mocked(checkAppStartup).mockReset()
  })

  it('Spec#163 - 古い版と分かったあとは、確かめ直して失敗しても、更新のお願いを出したままにする', async () => {
    vi.mocked(checkAppStartup).mockResolvedValueOnce('updateRequired').mockResolvedValueOnce('failed')
    const { result } = renderHook(() => useStartupCheck())
    await act(async () => {})
    expect(result.current.notice).toBe('updateRequired')

    await act(async () => result.current.handleRetry())

    expect(result.current.notice).toBe('updateRequired')
    expect(result.current.hasStarted).toBe(false)
  })
})
