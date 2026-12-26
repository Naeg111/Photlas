import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { leaveScreen } from '../hooks/useLeaveGuard'
import i18n from '../i18n'
import { analyzedPhoto, apiError, filledDraft, postQuota, readyDraft } from '../test/photoBatch'
import { analyzeDraft } from '../utils/analyzeDraft'
import type { PhotoDraft } from '../utils/photoDraft'
import { fetchPostQuota } from '../utils/photoPostingApi'
import { sendPhoto } from '../utils/photoSender'
import { readPhotoFiles } from '../utils/readPhotoFiles'
import { fetchTags } from '../utils/tagsApi'
import { PhotoContributionDialog } from './PhotoContributionDialog'

/**
 * Spec#162: 複数枚の投稿画面。
 * 写真の読み取り・解析・送信の中身と流れの細かい決まりは、それぞれのファイルのテストで確かめる。
 * ここでは、画面の切り替え・ボタン・確認の表示を確かめる。
 */

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))
vi.mock('../utils/readPhotoFiles', () => ({ readPhotoFiles: vi.fn() }))
vi.mock('../utils/analyzeDraft', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/analyzeDraft')>()),
  analyzeDraft: vi.fn(),
}))
vi.mock('../utils/photoSender', () => ({ sendPhoto: vi.fn() }))
vi.mock('../utils/photoPostingApi', () => ({ fetchPostQuota: vi.fn() }))
vi.mock('../utils/tagsApi', () => ({ fetchTags: vi.fn() }))
vi.mock('./PhotoCropEditor', () => ({ PhotoCropEditor: () => <div data-testid="photo-crop-area" /> }))
vi.mock('./PhotoLocationPicker', () => ({
  PhotoLocationPicker: ({ onSelect }: any) => (
    <button onClick={() => onSelect({ lat: 35, lng: 139 })}>この場所にする</button>
  ),
}))

const callbacks = { onOpenChange: vi.fn(), onUnauthorized: vi.fn(), onPhotosPosted: vi.fn() }

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const click = (name: string | RegExp) => userEvent.click(button(name))
const heading = (name: string) => screen.queryByRole('heading', { name })
const cards = () => screen.getAllByTestId('photo-card')

async function openDialog() {
  const view = render(<PhotoContributionDialog open {...callbacks} />)
  await waitFor(() => expect(screen.queryByText('読み込み中...')).not.toBeInTheDocument())
  return view
}

function selectPhotos(...drafts: PhotoDraft[]) {
  vi.mocked(readPhotoFiles).mockResolvedValue({ drafts, rejected: [], isOverLimit: false })
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')
  if (!input) throw new Error('写真を選ぶ欄がありません')
  return userEvent.upload(input, [new File(['x'], 'x.jpg', { type: 'image/jpeg' })])
}

async function openWith(...drafts: PhotoDraft[]) {
  const view = await openDialog()
  await selectPhotos(...drafts)
  return view
}

/** 終わらない通信（解析中・送信中のままにする） */
const never = () => new Promise<never>(() => {})

describe('PhotoContributionDialog', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal('URL', Object.assign(URL, { revokeObjectURL: vi.fn() }))
    vi.mocked(fetchPostQuota).mockResolvedValue(postQuota())
    vi.mocked(fetchTags).mockResolvedValue({ tags: [] } as never)
    vi.mocked(analyzeDraft).mockResolvedValue(analyzedPhoto())
    vi.mocked(sendPhoto).mockResolvedValue({ photoId: 1, hasIgnoredEdits: false })
  })

  afterEach(() => vi.unstubAllGlobals())

  describe('開いたとき', () => {
    it('閉じているあいだは、何も出さず、残り枚数も取らない', () => {
      render(<PhotoContributionDialog open={false} {...callbacks} />)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(fetchPostQuota).not.toHaveBeenCalled()
    })

    it('残り枚数を取るまでは「読み込み中...」を出し、写真を選べない', async () => {
      vi.mocked(fetchPostQuota).mockReturnValue(never())
      render(<PhotoContributionDialog open {...callbacks} />)
      expect(screen.getByText('読み込み中...')).toBeInTheDocument()
      expect(button('写真を選択')).toBeDisabled()
    })

    it('「写真を選択」と、選べる形式と、あと何枚投稿できるかを出す', async () => {
      vi.mocked(fetchPostQuota).mockResolvedValue(postQuota({ postsRemaining: 63 }))
      await openDialog()
      expect(heading('写真を投稿')).toBeInTheDocument()
      expect(button('写真を選択')).toBeEnabled()
      expect(screen.getByText('あと63枚投稿できます')).toBeInTheDocument()
      expect(screen.getByText('JPEG、PNG、HEIC（最大100MB）')).toBeInTheDocument()
      expect(button('投稿する')).toBeDisabled()
    })

    it('一度に複数枚を選べる。HEIC も選べる', async () => {
      await openDialog()
      const input = document.querySelector('input[type="file"]')
      expect(input).toHaveAttribute('multiple')
      expect(input).toHaveAttribute('accept', 'image/jpeg,image/png,image/heic')
    })

    it('残り枚数を取れなかったら、「あと○枚」を出さずに選べるようにする', async () => {
      vi.mocked(fetchPostQuota).mockRejectedValue(new TypeError('Failed to fetch'))
      await openDialog()
      expect(screen.queryByText(/枚投稿できます/)).not.toBeInTheDocument()
      expect(button('写真を選択')).toBeEnabled()
    })

    it('停止中のアカウントには、停止中であることだけを出す（3.14）', async () => {
      vi.mocked(fetchPostQuota).mockRejectedValue(apiError(403, 'ACCOUNT_SUSPENDED'))
      await openDialog()
      expect(screen.getByText('アカウントが停止されています')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '写真を選択' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '投稿する' })).not.toBeInTheDocument()
      await click('閉じる')
      expect(callbacks.onOpenChange).toHaveBeenCalledWith(false)
    })

    it('英語の設定では、英語で出す（枚数の単数・複数も分ける）', async () => {
      await i18n.changeLanguage('en')
      try {
        vi.mocked(fetchPostQuota).mockResolvedValue(postQuota({ postsRemaining: 1 }))
        await openDialog()
        expect(screen.getByText('You can post 1 more photo')).toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('ja')
      }
    })
  })

  describe('入力の段階', () => {
    it('選んだ写真をカードで並べ、「写真を追加」で足せる', async () => {
      await openWith(readyDraft('a'), readyDraft('b', { position: null }))
      expect(cards()).toHaveLength(2)
      expect(within(cards()[1]).getByText('場所が未指定')).toBeInTheDocument()
      expect(button('投稿する')).toBeDisabled()
      expect(button('写真を追加')).toBeEnabled()

      await selectPhotos(readyDraft('c'))
      expect(cards()).toHaveLength(3)
    })

    it('同じ写真を続けて選んでも反応するように、選んだあとは欄を空に戻す', async () => {
      await openWith(readyDraft('a'))
      expect(document.querySelector<HTMLInputElement>('input[type="file"]')?.value).toBe('')
      await selectPhotos()
      expect(readPhotoFiles).toHaveBeenCalledTimes(2)
      expect(vi.mocked(readPhotoFiles).mock.calls[1][0]).toHaveLength(1)
    })

    it('✕ で写真を外せる', async () => {
      await openWith(readyDraft('a'))
      await click('この写真を外す')
      expect(screen.queryByTestId('photo-card')).not.toBeInTheDocument()
    })

    it('「地図で場所を指定」で地図だけの画面を開き、「この場所にする」で一覧に戻る', async () => {
      await openWith(readyDraft('a', { position: null }))
      await click('地図で場所を指定')
      expect(heading('地図で場所を指定')).toBeInTheDocument()
      expect(screen.queryByTestId('photo-crop-area')).not.toBeInTheDocument()

      await click('この場所にする')
      expect(heading('写真を投稿')).toBeInTheDocument()
      expect(screen.queryByText('場所が未指定')).not.toBeInTheDocument()
      expect(button('投稿する')).toBeEnabled()
    })

    it('カードを押すと1枚分の編集画面を開き、直した値が一覧に出る', async () => {
      await openWith(readyDraft('a'), readyDraft('b'))
      await userEvent.click(within(cards()[1]).getByRole('button', { name: '写真の情報を編集' }))
      expect(heading('写真の情報を編集')).toBeInTheDocument()
      await userEvent.click(screen.getByText('動物'))
      await click('一覧に戻る')

      expect(within(cards()[0]).queryByText('動物')).not.toBeInTheDocument()
      expect(within(cards()[1]).getByText('動物')).toBeInTheDocument()
    })

    it('編集画面から戻ったら、一覧の元の位置までスクロールする', async () => {
      await openWith(readyDraft('a'), readyDraft('b'))
      const list = screen.getByTestId('photo-list')
      list.scrollTop = 240
      fireEvent.scroll(list)
      await userEvent.click(within(cards()[1]).getByRole('button', { name: '写真の情報を編集' }))
      await click('一覧に戻る')
      expect(screen.getByTestId('photo-list').scrollTop).toBe(240)
    })

    it('「まとめて入力」で、一覧の写真すべてに当てはめる', async () => {
      await openWith(readyDraft('a'), readyDraft('b', { deviceType: null }))
      await click('まとめて入力')
      await userEvent.click(screen.getByText('植物'))
      await userEvent.click(screen.getByText('ミラーレス'))
      await click('全体に当てはめる')

      expect(cards().map((card) => within(card).getAllByTestId('photo-value').map((v) => v.textContent))).toEqual([
        ['植物', '一眼レフ'],
        ['植物', 'ミラーレス'],
      ])
    })

    it('Spec#165 - 機材種別に「フィルム」を出さない', async () => {
      await openWith(readyDraft('a'))
      await click('まとめて入力')
      expect(screen.getByText('コンパクトデジカメ')).toBeInTheDocument()
      expect(screen.queryByText('フィルム')).not.toBeInTheDocument()
    })

    it('写真を選ぶ前は、「まとめて入力」を出さない', async () => {
      await openDialog()
      expect(screen.queryByRole('button', { name: 'まとめて入力' })).not.toBeInTheDocument()
    })
  })

  describe('解析中', () => {
    it('カードに「解析中」を出し、閉じる以外の操作をできなくする', async () => {
      vi.mocked(analyzeDraft).mockReturnValue(never())
      await openWith(readyDraft('a'))
      await click('投稿する')

      expect(within(cards()[0]).getByText('解析中')).toBeInTheDocument()
      expect(within(cards()[0]).queryByRole('button')).not.toBeInTheDocument()
      expect(button('まとめて入力')).toBeDisabled()
      expect(screen.queryByRole('button', { name: '写真を追加' })).not.toBeInTheDocument()
      expect(button('キャンセル')).toBeEnabled()
    })
  })

  describe('確認の段階（3.3）', () => {
    it('AI が埋めた項目があれば、確かめてほしいことと「AI」の印を出す', async () => {
      await openWith(readyDraft('a'))
      await click('投稿する')
      expect(await screen.findByText('AI が入力した項目を確かめてください')).toBeInTheDocument()
      expect(within(cards()[0]).getAllByText('AI')).toHaveLength(2)
      expect(button('この内容で投稿する')).toBeEnabled()
      expect(screen.queryByRole('button', { name: '写真を追加' })).not.toBeInTheDocument()
      expect(sendPhoto).not.toHaveBeenCalled()
    })

    it('AI が1つも埋めなければ、別の見出しにする。カテゴリーが空なら送れない', async () => {
      vi.mocked(analyzeDraft).mockResolvedValue(analyzedPhoto({ categories: [], weather: null }))
      await openWith(readyDraft('a'))
      await click('投稿する')
      expect(await screen.findByText('投稿する前に内容を確かめてください')).toBeInTheDocument()
      expect(screen.getByText('カテゴリーを選んでください')).toBeInTheDocument()
      expect(button('この内容で投稿する')).toBeDisabled()
    })

    it('「まとめて入力」は使えるが、機材種別は出さない', async () => {
      await openWith(readyDraft('a'))
      await click('投稿する')
      await screen.findByText('AI が入力した項目を確かめてください')
      await click('まとめて入力')
      expect(screen.queryByText('ミラーレス')).not.toBeInTheDocument()
      await userEvent.click(screen.getByText('植物'))
      await click('全体に当てはめる')
      expect(within(cards()[0]).getByText('植物')).toBeInTheDocument()
      expect(within(cards()[0]).getAllByText('AI')).toHaveLength(1)
    })
  })

  describe('送信（3.6）', () => {
    it('「この内容で投稿する」で送り、「完了」を1.5秒見せてから閉じる', async () => {
      await openWith(filledDraft('a'))
      vi.useFakeTimers()
      try {
        await act(async () => fireEvent.click(button('投稿する')))
        expect(within(cards()[0]).getByText('完了')).toBeInTheDocument()
        expect(callbacks.onOpenChange).not.toHaveBeenCalled()
        act(() => vi.advanceTimersByTime(1500))
        expect(callbacks.onOpenChange).toHaveBeenCalledWith(false)
      } finally {
        vi.useRealTimers()
      }
      expect(callbacks.onPhotosPosted).toHaveBeenCalledWith([1])
    })

    it('失敗した写真が残ったら閉じず、カードの「送り直す」から送り直せる', async () => {
      vi.mocked(sendPhoto).mockRejectedValueOnce(apiError(500))
      await openWith(filledDraft('a'))
      await click('投稿する')
      expect(await screen.findByText('失敗')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /投稿する/ })).not.toBeInTheDocument()

      await click('送り直す')
      expect(await screen.findAllByText('完了')).not.toHaveLength(0)
    })

    it('ログインが切れたら、親に知らせる', async () => {
      vi.mocked(sendPhoto).mockRejectedValue(apiError(401))
      await openWith(filledDraft('a'))
      await click('投稿する')
      await waitFor(() => expect(callbacks.onUnauthorized).toHaveBeenCalledWith({ hasPosted: false }))
    })
  })

  describe('閉じるときの確認（3.19）', () => {
    const confirmation = () => screen.queryByRole('alertdialog')

    it('写真を選んでいなければ、確認なしで閉じる', async () => {
      await openDialog()
      await click('キャンセル')
      expect(callbacks.onOpenChange).toHaveBeenCalledWith(false)
    })

    it('写真があれば、入力を破棄するかを確かめる。「戻る」なら続けられる', async () => {
      await openWith(readyDraft('a'))
      await click('キャンセル')
      expect(confirmation()).toHaveTextContent('入力した内容を破棄しますか？')
      expect(callbacks.onOpenChange).not.toHaveBeenCalled()
      await click('戻る')
      expect(confirmation()).not.toBeInTheDocument()
      expect(cards()).toHaveLength(1)

      await click('キャンセル')
      await click('破棄する')
      expect(callbacks.onOpenChange).toHaveBeenCalledWith(false)
    })

    it('右上の ✕ や Esc キーで閉じるときも、確かめる', async () => {
      await openWith(readyDraft('a'))
      await click('Close')
      expect(confirmation()).toBeInTheDocument()
      await click('戻る')
      await userEvent.keyboard('{Escape}')
      expect(confirmation()).toBeInTheDocument()
      expect(callbacks.onOpenChange).not.toHaveBeenCalled()
    })

    it('送信中は、送信を止めるかを確かめる', async () => {
      vi.mocked(sendPhoto).mockReturnValue(never())
      await openWith(filledDraft('a'))
      await click('投稿する')
      await click('キャンセル')
      expect(confirmation()).toHaveTextContent('送信を止めますか？')
      expect(confirmation()).toHaveTextContent('送信中の写真も止まります。送信済みの写真は残ります。')
      await click('送信を止める')
      expect(callbacks.onOpenChange).toHaveBeenCalledWith(false)
    })

    it('送信のあとに写真が残っていたら、残りの枚数を出して確かめる', async () => {
      vi.mocked(sendPhoto).mockResolvedValueOnce({ photoId: 1, hasIgnoredEdits: false }).mockRejectedValue(apiError(500))
      await openWith(filledDraft('a'), filledDraft('b'), filledDraft('c'))
      await click('投稿する')
      await screen.findAllByText('失敗')
      await click('閉じる')
      expect(confirmation()).toHaveTextContent('残りの写真2枚を破棄しますか？')
      await click('破棄する')
      expect(callbacks.onOpenChange).toHaveBeenCalledWith(false)
    })

    it('確認を出しているあいだに送信がすべて終わったら、確認を閉じる', async () => {
      let finish!: (result: { photoId: number; hasIgnoredEdits: boolean }) => void
      vi.mocked(sendPhoto).mockReturnValue(new Promise((resolve) => (finish = resolve)))
      await openWith(filledDraft('a'))
      await click('投稿する')
      await click('キャンセル')
      await act(async () => finish({ photoId: 1, hasIgnoredEdits: false }))
      expect(confirmation()).not.toBeInTheDocument()
    })
  })

  describe('Spec#163: 投稿の途中で、リンクが開かれたとき', () => {
    const confirmation = () => screen.queryByRole('alertdialog')

    it('写真を選んでいなければ、確認なしで閉じてリンクを開く', async () => {
      const openLink = vi.fn()
      await openDialog()

      act(() => leaveScreen(openLink))

      expect(callbacks.onOpenChange).toHaveBeenCalledWith(false)
      expect(openLink).toHaveBeenCalledOnce()
    })

    it('写真があれば確かめ、「破棄する」のときだけ、閉じてからリンクを開く', async () => {
      const openLink = vi.fn()
      await openWith(readyDraft('a'))

      act(() => leaveScreen(openLink))
      expect(confirmation()).toHaveTextContent('入力した内容を破棄しますか？')
      expect(openLink).not.toHaveBeenCalled()

      await click('破棄する')
      expect(openLink).toHaveBeenCalledOnce()
      expect(callbacks.onOpenChange.mock.invocationCallOrder[0]).toBeLessThan(openLink.mock.invocationCallOrder[0])
    })

    it('「戻る」で続けたら、あとで投稿画面を閉じてもリンクを開かない', async () => {
      const openLink = vi.fn()
      await openWith(readyDraft('a'))

      act(() => leaveScreen(openLink))
      await click('戻る')
      await click('キャンセル')
      await click('破棄する')

      expect(callbacks.onOpenChange).toHaveBeenCalledWith(false)
      expect(openLink).not.toHaveBeenCalled()
    })
  })

  it('詳細カテゴリーの一覧を、表示言語で取る', async () => {
    await openDialog()
    expect(fetchTags).toHaveBeenCalledWith('ja', expect.anything())
    expect(toast.error).not.toHaveBeenCalled()
  })
})
