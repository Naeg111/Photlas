import { useState } from 'react'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PhotoLightbox } from './PhotoLightbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'
import { toast } from 'sonner'
import i18n from '../i18n'

/**
 * PhotoLightbox コンポーネントのテスト
 * Spec#27: パネル・ダイアログ群の移行
 * Spec#88: ローディング表示テスト追加
 *
 * 写真を全画面で拡大表示するライトボックス
 */

// motion/react のモック
vi.mock('motion/react', () => ({
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}))

// Spec#65: sonnerのモック
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

// jsdom は URL.createObjectURL をサポートしないためモック
let objectUrlCounter = 0
if (!URL.createObjectURL) {
  URL.createObjectURL = () => ''
}
if (!URL.revokeObjectURL) {
  URL.revokeObjectURL = () => {}
}
vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
  return `blob:http://localhost/mock-${++objectUrlCounter}`
})
vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

/**
 * fetch をモックして画像Blobを即座に返すヘルパー
 */
function mockFetchImmediate() {
  const blob = new Blob(['fake-image'], { type: 'image/jpeg' })
  // Response の本文は1度しか読めないので、呼び出しごとに新しい Response を返す
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () =>
    new Response(blob, { headers: { 'Content-Length': String(blob.size) } })
  ))
}

/**
 * fetch をモックして、画像ごとに好きな順番で読み込みを終わらせるヘルパー。
 * 本物の fetch と同じく、中断されると AbortError で失敗する。
 */
function mockFetchManual() {
  const requests = new Map<string, { signal: AbortSignal; finish: () => void }>()
  vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string, { signal }: { signal: AbortSignal }) =>
    new Promise<Response>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      requests.set(url, { signal, finish: () => resolve(new Response('fake-image')) })
    })
  ))
  return requests
}

/** 写真とほかのボタンがある画面の上に、ライトボックスを開くテスト用の部品 */
function PageWithLightbox() {
  const [isOpen, setIsOpen] = useState(false)
  return (
    <>
      <button onClick={() => setIsOpen(true)}>写真を開く</button>
      <button>後ろのボタン</button>
      <PhotoLightbox open={isOpen} onOpenChange={setIsOpen} imageUrl="https://example.com/photo.jpg" />
    </>
  )
}

describe('PhotoLightbox', () => {
  const defaultProps = {
    open: true,
    onOpenChange: vi.fn(),
    imageUrl: 'https://example.com/photo.jpg',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchImmediate()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('Spec#93 追加対応: 言語の切り替え', () => {
    afterEach(async () => {
      await act(async () => {
        await i18n.changeLanguage('ja')
      })
    })

    it('開いている間に言語が切り替わっても、画像を取り直さない', async () => {
      render(<PhotoLightbox {...defaultProps} />)
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))

      await act(async () => {
        await i18n.changeLanguage('en')
      })

      expect(fetch).toHaveBeenCalledTimes(1)
    })

    it('読み込みに失敗したら、今の言語でお知らせを出す', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network error')))
      await act(async () => {
        await i18n.changeLanguage('en')
      })

      render(<PhotoLightbox {...defaultProps} />)

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith('Failed to load image. Please close and open it again.')
      )
    })
  })

  describe('親コンポーネントの再描画', () => {
    it('開いている間に onOpenChange が新しい関数に変わっても、画像を取り直さない', async () => {
      const { rerender } = render(<PhotoLightbox {...defaultProps} onOpenChange={() => {}} />)
      await screen.findByAltText('フルサイズ写真')

      for (let i = 0; i < 5; i++) {
        rerender(<PhotoLightbox {...defaultProps} onOpenChange={() => {}} />)
      }

      expect(fetch).toHaveBeenCalledTimes(1)
    })

    it('onOpenChange が変わった後に Escape キーを押すと、新しい関数だけを onOpenChange(false) で呼ぶ', async () => {
      const oldOnOpenChange = vi.fn()
      const newOnOpenChange = vi.fn()
      const { rerender } = render(<PhotoLightbox {...defaultProps} onOpenChange={oldOnOpenChange} />)
      await screen.findByAltText('フルサイズ写真')
      rerender(<PhotoLightbox {...defaultProps} onOpenChange={newOnOpenChange} />)

      fireEvent.keyDown(document, { key: 'Escape' })

      expect(newOnOpenChange).toHaveBeenCalledTimes(1)
      expect(newOnOpenChange).toHaveBeenCalledWith(false)
      expect(oldOnOpenChange).not.toHaveBeenCalled()
    })
  })

  describe('開閉と画像の切り替え', () => {
    it('閉じている間に Escape キーを押しても、onOpenChange を呼ばない', () => {
      render(<PhotoLightbox {...defaultProps} open={false} />)

      fireEvent.keyDown(document, { key: 'Escape' })

      expect(defaultProps.onOpenChange).not.toHaveBeenCalled()
    })

    it('閉じて開き直すと、拡大率が100%に戻り、画像を読み込み直す', async () => {
      const { rerender } = render(<PhotoLightbox {...defaultProps} />)
      const image = await screen.findByAltText('フルサイズ写真')
      const firstBlobUrl = image.getAttribute('src')
      fireEvent.wheel(image, { deltaY: -100 })
      expect(screen.getByText('拡大: 110%')).toBeInTheDocument()

      rerender(<PhotoLightbox {...defaultProps} open={false} />)
      expect(URL.revokeObjectURL).toHaveBeenCalledWith(firstBlobUrl)

      rerender(<PhotoLightbox {...defaultProps} />)
      expect(screen.getByText('拡大: 100%')).toBeInTheDocument()
      const reopenedImage = await screen.findByAltText('フルサイズ写真')
      expect(reopenedImage.getAttribute('src')).not.toBe(firstBlobUrl)
      expect(fetch).toHaveBeenCalledTimes(2)
    })

    it('読み込みの途中で閉じると、読み込みを中断する', async () => {
      vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(() => {})))
      const { rerender } = render(<PhotoLightbox {...defaultProps} />)
      const { signal } = vi.mocked(fetch).mock.calls[0][1] as RequestInit
      expect(signal?.aborted).toBe(false)

      rerender(<PhotoLightbox {...defaultProps} open={false} />)

      expect(signal?.aborted).toBe(true)
    })

    it('開いている間に imageUrl が変わると、新しい画像を読み込む', async () => {
      const { rerender } = render(<PhotoLightbox {...defaultProps} />)
      const firstBlobUrl = (await screen.findByAltText('フルサイズ写真')).getAttribute('src')

      rerender(<PhotoLightbox {...defaultProps} imageUrl="https://example.com/other.jpg" />)

      await waitFor(() =>
        expect(screen.getByAltText('フルサイズ写真').getAttribute('src')).not.toBe(firstBlobUrl)
      )
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(fetch).toHaveBeenLastCalledWith('https://example.com/other.jpg', expect.anything())
    })

    it('読み込みの途中で imageUrl が変わると、前の読み込みを中断し、後から終わっても前の画像を表示しない', async () => {
      const requests = mockFetchManual()
      const { rerender } = render(<PhotoLightbox {...defaultProps} imageUrl="https://example.com/a.jpg" />)
      rerender(<PhotoLightbox {...defaultProps} imageUrl="https://example.com/b.jpg" />)

      requests.get('https://example.com/b.jpg')!.finish()
      const blobUrlOfB = (await screen.findByAltText('フルサイズ写真')).getAttribute('src')
      await act(async () => {
        requests.get('https://example.com/a.jpg')!.finish()
        await new Promise((resolve) => setTimeout(resolve, 20))
      })

      expect(screen.getByAltText('フルサイズ写真')).toHaveAttribute('src', blobUrlOfB)
      expect(requests.get('https://example.com/a.jpg')!.signal.aborted).toBe(true)
      expect(requests.get('https://example.com/b.jpg')!.signal.aborted).toBe(false)
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('読み込みの途中で画面を離れると、読み込みを中断する', () => {
      const requests = mockFetchManual()
      const { unmount } = render(<PhotoLightbox {...defaultProps} />)
      expect(requests.get(defaultProps.imageUrl)!.signal.aborted).toBe(false)

      unmount()

      expect(requests.get(defaultProps.imageUrl)!.signal.aborted).toBe(true)
    })
  })

  describe('キーボード操作', () => {
    it('開くと、ライトボックス全体にフォーカスが移る', async () => {
      const user = userEvent.setup()
      render(<PageWithLightbox />)

      await user.click(screen.getByText('写真を開く'))

      expect(screen.getByRole('dialog', { name: '写真の拡大表示' })).toHaveFocus()
    })

    it.each([
      { name: 'Tab', shift: false },
      { name: 'Shift+Tab', shift: true },
    ])('開いた直後から $name を押し続けても、後ろの要素に移らない', async ({ shift }) => {
      const user = userEvent.setup()
      render(<PageWithLightbox />)
      await user.click(screen.getByText('写真を開く'))
      const lightbox = screen.getByRole('dialog')

      for (let i = 0; i < 4; i++) {
        await user.tab({ shift })
        expect(lightbox).toContainElement(document.activeElement as HTMLElement)
      }
    })

    it('閉じると、開く前にフォーカスがあった要素に戻る', async () => {
      const user = userEvent.setup()
      render(<PageWithLightbox />)
      const opener = screen.getByText('写真を開く')
      await user.click(opener)
      expect(opener).not.toHaveFocus()

      await user.keyboard('{Escape}')

      await waitFor(() => expect(opener).toHaveFocus())
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('ほかのダイアログの上で開いているとき、Escape キーはライトボックスだけを閉じる', async () => {
      const user = userEvent.setup()
      const onDialogOpenChange = vi.fn()
      const onLightboxOpenChange = vi.fn()
      const renderPage = (isLightboxOpen: boolean) => (
        <>
          <Dialog open onOpenChange={onDialogOpenChange} modal={false}>
            {/* PhotoDetailDialog と同じく、ライトボックスへフォーカスが移っただけでは閉じない */}
            <DialogContent onFocusOutside={(e) => e.preventDefault()}>
              <DialogTitle>写真詳細</DialogTitle>
              <DialogDescription>説明</DialogDescription>
            </DialogContent>
          </Dialog>
          <PhotoLightbox {...defaultProps} open={isLightboxOpen} onOpenChange={onLightboxOpenChange} />
        </>
      )
      // 実際の画面と同じく、写真詳細を開いた後にライトボックスを開く
      const { rerender } = render(renderPage(false))
      rerender(renderPage(true))

      await user.keyboard('{Escape}')

      expect(onLightboxOpenChange).toHaveBeenCalledTimes(1)
      expect(onLightboxOpenChange).toHaveBeenCalledWith(false)
      expect(onDialogOpenChange).not.toHaveBeenCalled()
    })

    it('閉じるボタンに、読み上げソフト向けの名前がある', () => {
      render(<PhotoLightbox {...defaultProps} />)

      expect(screen.getByRole('button', { name: '閉じる' })).toBeInTheDocument()
    })
  })

  describe('UI Elements - UI要素', () => {
    it('renders lightbox when open prop is true', async () => {
      render(<PhotoLightbox {...defaultProps} />)

      await waitFor(() => {
        expect(screen.getByAltText('フルサイズ写真')).toBeInTheDocument()
      })
    })

    it('does not render lightbox when open prop is false', () => {
      render(<PhotoLightbox {...defaultProps} open={false} />)

      expect(screen.queryByAltText('フルサイズ写真')).not.toBeInTheDocument()
    })

    it('renders close button', () => {
      render(<PhotoLightbox {...defaultProps} />)

      // Xアイコンの閉じるボタン
      const closeButton = screen.getByRole('button')
      expect(closeButton).toBeInTheDocument()
    })

    it('renders image with provided URL', async () => {
      render(<PhotoLightbox {...defaultProps} />)

      await waitFor(() => {
        const image = screen.getByAltText('フルサイズ写真')
        // Spec#88: BlobURLで表示されるため、src属性はblob:で始まる
        expect(image).toHaveAttribute('src', expect.stringContaining('blob:'))
      })
    })

    it('renders zoom percentage display', () => {
      render(<PhotoLightbox {...defaultProps} />)

      expect(screen.getByText(/拡大:/)).toBeInTheDocument()
      expect(screen.getByText(/100%/)).toBeInTheDocument()
    })
  })

  describe('User Interactions - ユーザー操作', () => {
    it('calls onOpenChange(false) when close button is clicked', async () => {
      const user = userEvent.setup()
      render(<PhotoLightbox {...defaultProps} />)

      const closeButton = screen.getByRole('button')
      await user.click(closeButton)

      expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
    })

    it('calls onOpenChange(false) when background is clicked', async () => {
      const user = userEvent.setup()
      render(<PhotoLightbox {...defaultProps} />)

      await waitFor(() => {
        expect(screen.getByAltText('フルサイズ写真')).toBeInTheDocument()
      })

      // 背景（黒い部分）をクリック
      const background = screen.getByAltText('フルサイズ写真').parentElement?.parentElement?.parentElement
      if (background) {
        await user.click(background)
      }

      expect(defaultProps.onOpenChange).toHaveBeenCalledWith(false)
    })
  })

  // ===== Spec#88: ローディング表示テスト =====
  describe('Spec#88: オリジナル画像ローディング表示', () => {
    it('画像読み込み中にローディング画面が表示される（200ms超過時）', async () => {
      // fetch をモックして遅延させる（ReadableStreamで進捗取得を想定）
      const mockFetch = vi.fn().mockImplementation(
        () => new Promise((resolve) => {
          setTimeout(() => {
            resolve(new Response(new Blob(['fake-image-data']), {
              headers: { 'Content-Length': '1000000' },
            }))
          }, 500)
        })
      )
      vi.stubGlobal('fetch', mockFetch)

      render(<PhotoLightbox {...defaultProps} />)

      // 200ms超過後にローディング画面（Photlasアイコン＋プログレスバー）が表示される
      await new Promise(r => setTimeout(r, 300))
      expect(screen.queryByTestId('lightbox-loading')).toBeInTheDocument()

      vi.unstubAllGlobals()
    })

    it('ローディング画面にプログレスバーが表示される', async () => {
      const mockFetch = vi.fn().mockImplementation(
        () => new Promise((resolve) => {
          setTimeout(() => {
            resolve(new Response(new Blob(['fake-image-data']), {
              headers: { 'Content-Length': '1000000' },
            }))
          }, 500)
        })
      )
      vi.stubGlobal('fetch', mockFetch)

      render(<PhotoLightbox {...defaultProps} />)

      await new Promise(r => setTimeout(r, 300))
      expect(screen.queryByTestId('lightbox-progress-bar')).toBeInTheDocument()

      vi.unstubAllGlobals()
    })
  })

  describe('Zoom Functionality - ズーム機能', () => {
    it('changes zoom level on wheel scroll', async () => {
      render(<PhotoLightbox {...defaultProps} />)

      await waitFor(() => {
        expect(screen.getByAltText('フルサイズ写真')).toBeInTheDocument()
      })

      // 初期状態は100%
      expect(screen.getByText('拡大: 100%')).toBeInTheDocument()

      const imageContainer = screen.getByAltText('フルサイズ写真').parentElement?.parentElement

      if (imageContainer) {
        // ホイールスクロールでズームイン（deltaY < 0）
        fireEvent.wheel(imageContainer, { deltaY: -100 })
      }

      // ZOOM_DELTA=0.1でズームインし、110%になることを確認
      expect(screen.getByText('拡大: 110%')).toBeInTheDocument()
    })
  })

  describe('Spec#93 追加対応: 表示言語', () => {
    it('英語の設定では、拡大率と写真の代替テキストが英語になる', async () => {
      await i18n.changeLanguage('en')
      try {
        render(<PhotoLightbox {...defaultProps} />)

        await waitFor(() => {
          expect(screen.getByAltText('Full-size photo')).toBeInTheDocument()
        })
        expect(screen.getByText('Zoom: 100%')).toBeInTheDocument()
        expect(screen.queryByText(/拡大:/)).not.toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('ja')
      }
    })
  })
})
