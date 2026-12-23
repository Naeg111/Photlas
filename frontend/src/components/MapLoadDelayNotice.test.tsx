import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MapLoadDelayNotice } from './MapLoadDelayNotice'
import { MAP_LOAD_NOTICE_DELAY_MS } from '../config/app'

/** Spec#163: アプリの起動で、地図をなかなか読み込めないときのお知らせのテスト */
describe('MapLoadDelayNotice', () => {
  const NETWORK_ERROR_MESSAGE = '通信できませんでした。電波の状態を確かめて、もう一度お試しください。'
  const reload = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    reload.mockReset()
    vi.stubGlobal('location', { ...window.location, reload })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('Spec#163 - 15秒たつまでは出さず、たったら出す', () => {
    render(<MapLoadDelayNotice />)

    act(() => { vi.advanceTimersByTime(MAP_LOAD_NOTICE_DELAY_MS - 1) })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    act(() => { vi.advanceTimersByTime(1) })
    expect(screen.getByRole('alertdialog', { name: NETWORK_ERROR_MESSAGE })).toBeInTheDocument()
  })

  it('Spec#163 - 「もう一度試す」を押すと、最低バージョンの確認も含めて、起動をやり直す', () => {
    render(<MapLoadDelayNotice />)
    act(() => { vi.advanceTimersByTime(MAP_LOAD_NOTICE_DELAY_MS) })

    fireEvent.click(screen.getByRole('button', { name: 'もう一度試す' }))

    expect(reload).toHaveBeenCalledTimes(1)
  })
})
