import { useState } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PhotoLightbox } from './PhotoLightbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'

/**
 * PhotoLightbox の、閉じるアニメーションの途中と、その後の動きのテスト
 *
 * アニメーションの途中を確かめるため、PhotoLightbox.test.tsx と違って motion/react をモックにしない。
 */

const onDetailOpenChange = vi.fn()

/** 写真詳細（PhotoDetailDialog）と同じ条件のダイアログの上に、ライトボックスを開くテスト用の部品 */
function DetailWithLightbox() {
  const [isLightboxOpen, setIsLightboxOpen] = useState(false)
  return (
    <>
      <Dialog open onOpenChange={onDetailOpenChange} modal={false}>
        <DialogContent onFocusOutside={(e) => { if (isLightboxOpen) e.preventDefault() }}>
          <DialogTitle>写真詳細</DialogTitle>
          <DialogDescription>説明</DialogDescription>
          <button onClick={() => setIsLightboxOpen(true)}>写真を開く</button>
          <button>お気に入り</button>
        </DialogContent>
      </Dialog>
      <PhotoLightbox open={isLightboxOpen} onOpenChange={setIsLightboxOpen} imageUrl="https://example.com/photo.jpg" />
    </>
  )
}

/** ライトボックスを開き、開くアニメーションが終わるまで待つ */
async function openLightbox(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  render(<DetailWithLightbox />)
  await user.click(screen.getByText('写真を開く'))
  const lightbox = screen.getByRole('dialog', { name: '写真の拡大表示' })
  // 開くアニメーションが始まる前に閉じると、消えるアニメーションが一瞬で終わってしまうので、開き終わるまで待つ
  await waitFor(() => expect(lightbox).toHaveStyle({ opacity: '1' }))
  return lightbox
}

describe('PhotoLightbox を閉じるアニメーションの途中', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(() => {})))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('Tab キーを押すと写真詳細の中で次の要素に移り、写真詳細は閉じない', async () => {
    const user = userEvent.setup()
    const lightbox = await openLightbox(user)
    await user.keyboard('{Escape}')

    await user.tab()

    expect(lightbox).toBeInTheDocument()
    expect(screen.getByText('お気に入り')).toHaveFocus()
    expect(onDetailOpenChange).not.toHaveBeenCalled()
  })

  it('消えかけのライトボックスを押しても、写真詳細は閉じない', async () => {
    const user = userEvent.setup()
    const lightbox = await openLightbox(user)
    await user.click(within(lightbox).getByRole('button'))

    expect(lightbox).toBeInTheDocument()
    await user.click(lightbox)

    await waitFor(() => expect(lightbox).not.toBeInTheDocument())
    expect(onDetailOpenChange).not.toHaveBeenCalled()
    expect(screen.getByText('写真を開く')).toHaveFocus()
  })

  it('写真詳細は、開いている間だけ読み上げソフトの対象から外れ、消え終わると対象に戻る', async () => {
    const user = userEvent.setup()
    const lightbox = await openLightbox(user)
    expect(screen.queryByRole('dialog', { name: '写真詳細' })).not.toBeInTheDocument()

    await user.keyboard('{Escape}')

    await waitFor(() => expect(lightbox).not.toBeInTheDocument())
    expect(screen.getByRole('dialog', { name: '写真詳細' })).toBeInTheDocument()
  })

  it('開き直しても、Tab キーで後ろに移らず、閉じると元の要素に戻る', async () => {
    const user = userEvent.setup()
    const lightbox = await openLightbox(user)
    await user.keyboard('{Escape}')

    await user.keyboard('{Enter}')
    await user.tab()

    await waitFor(() => expect(lightbox).toHaveStyle({ opacity: '1' }))
    expect(lightbox).toContainElement(document.activeElement as HTMLElement)

    await user.keyboard('{Escape}')
    expect(screen.getByText('写真を開く')).toHaveFocus()
    expect(onDetailOpenChange).not.toHaveBeenCalled()
  })
})

describe('PhotoLightbox のドラッグの途中で閉じた後', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response('fake-image')))
    // jsdom は URL.createObjectURL をサポートしないため、置き換える
    URL.createObjectURL = () => 'blob:http://localhost/mock'
    URL.revokeObjectURL = () => {}
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** 画像の表示を待ってホイールで拡大し、ドラッグできる状態にする */
  async function zoomIn(): Promise<HTMLElement> {
    const image = await screen.findByAltText('フルサイズ写真')
    fireEvent.wheel(image, { deltaY: -100 })
    expect(screen.getByRole('presentation')).toHaveStyle({ cursor: 'grab' })
    return image
  }

  /** ライトボックスが消えるのを待ってから、押していたボタンを離す */
  async function releaseAfterClosed(user: ReturnType<typeof userEvent.setup>, lightbox: HTMLElement) {
    await waitFor(() => expect(lightbox).not.toBeInTheDocument())
    await user.pointer({ keys: '[/MouseLeft]', target: document.body })
  }

  it('画像を押したまま閉じても、開き直したときにドラッグ中のままにならない', async () => {
    const user = userEvent.setup()
    const lightbox = await openLightbox(user)
    await user.pointer({ keys: '[MouseLeft>]', target: await zoomIn() })
    expect(screen.getByRole('presentation')).toHaveStyle({ cursor: 'grabbing' })

    await user.keyboard('{Escape}')
    await releaseAfterClosed(user, lightbox)

    await user.click(screen.getByText('写真を開く'))
    await zoomIn()
  })

  it('消えかけの画像を押しても、開き直したときにドラッグ中のままにならない', async () => {
    const user = userEvent.setup()
    const lightbox = await openLightbox(user)
    const image = await zoomIn()

    await user.keyboard('{Escape}')
    await user.pointer({ keys: '[MouseLeft>]', target: image })
    await releaseAfterClosed(user, lightbox)

    await user.click(screen.getByText('写真を開く'))
    await zoomIn()
  })
})
