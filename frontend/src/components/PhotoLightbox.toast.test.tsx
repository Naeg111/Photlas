import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { PhotoLightbox } from './PhotoLightbox'
import { Toaster } from './ui/sonner'

/**
 * Spec#161: ライトボックスの手前に出るメッセージ（トースト）を押しても、ライトボックスが閉じないようにする
 *
 * PhotoLightbox.test.tsx は sonner をモックにしているため、本物のメッセージを出すこのテストは別のファイルに分ける
 */
// jsdom には、sonner がスワイプの検出に使う関数がない
Element.prototype.setPointerCapture ??= vi.fn()

describe('PhotoLightbox とメッセージ（トースト）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('読み込み失敗')))
  })

  afterEach(() => {
    act(() => {
      toast.dismiss()
    })
    cleanup()
    vi.unstubAllGlobals()
  })

  it('Spec#161 - 画像の読み込みに失敗したメッセージを押しても、ライトボックスは閉じない', async () => {
    const onOpenChange = vi.fn()
    render(
      <>
        <Toaster />
        <PhotoLightbox open onOpenChange={onOpenChange} imageUrl="https://example.com/photo.jpg" />
      </>,
    )

    await userEvent.click(await screen.findByText(/画像の読み込みに失敗しました/))

    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
