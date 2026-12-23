import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkAppStartup, type AppStartupResult } from '../utils/checkAppStartup'
import { MAINTENANCE_DETECTED_EVENT } from '../utils/maintenance'
import { useStartupCheck } from './useStartupCheck'

vi.mock('../utils/checkAppStartup', () => ({ checkAppStartup: vi.fn() }))

/** Spec#163: 画面からは起こしにくい順番のテスト。画面を通した動きは AppStartupGate.test.tsx で確かめる */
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

  it('Spec#163 - 確かめている間にメンテナンスが始まったら、あとから届いた「使ってよい」で画面を消さない', async () => {
    let finishCheck: (result: AppStartupResult) => void = () => {}
    vi.mocked(checkAppStartup).mockReturnValueOnce(new Promise(resolve => { finishCheck = resolve }))
    const { result } = renderHook(() => useStartupCheck())

    act(() => { window.dispatchEvent(new Event(MAINTENANCE_DETECTED_EVENT)) })
    await act(async () => finishCheck('ok'))
    expect(result.current.notice).toBe('maintenance')
    expect(result.current.isChecking).toBe(false)

    vi.mocked(checkAppStartup).mockResolvedValueOnce('ok')
    await act(async () => result.current.handleRetry())
    expect(result.current.notice).toBeNull()
  })
})
