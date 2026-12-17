import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { HowToUseDialog } from './HowToUseDialog'
import i18n from '../i18n'

/**
 * Spec#114: 操作方法ダイアログ
 * TDD Red段階
 */
describe('HowToUseDialog', () => {
  const mockOnOpenChange = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('open=trueの場合にダイアログが表示される', () => {
    render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('open=falseの場合にダイアログが表示されない', () => {
    render(<HowToUseDialog open={false} onOpenChange={mockOnOpenChange} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('タイトル「操作方法」が表示される', () => {
    render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
    expect(screen.getByText('操作方法')).toBeInTheDocument()
  })

  describe('アコーディオンの4カテゴリが表示される', () => {
    it('「基本の使い方」カテゴリが表示される', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      expect(screen.getByText('基本の使い方')).toBeInTheDocument()
    })

    it('「マップの操作」カテゴリが表示される', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      expect(screen.getByText('マップの操作')).toBeInTheDocument()
    })

    it('「写真の投稿」カテゴリが表示される', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      expect(screen.getByText('写真の投稿')).toBeInTheDocument()
    })

    it('「その他の機能」カテゴリが表示される', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      expect(screen.getByText('その他の機能')).toBeInTheDocument()
    })
  })

  describe('Spec#161: 撮影日時の情報がある写真だけ投稿できることの案内', () => {
    it.each([
      ['ja', '写真の投稿', /投稿できるのは、撮影日時の情報が含まれている写真だけです/],
      ['en', 'Post Photos', /Only photos that contain the date and time taken can be posted/],
      ['ko', '사진 게시', /촬영 일시 정보가 포함된 사진만 게시할 수 있습니다/],
      ['zh-CN', '发布照片', /只能发布包含拍摄时间信息的照片/],
      ['zh-TW', '發布照片', /只能發布包含拍攝時間資訊的照片/],
    ])('%s: 「%s」を開くと案内が表示される', async (language, category, guide) => {
      await i18n.changeLanguage(language)
      try {
        render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)

        fireEvent.click(screen.getByRole('button', { name: category }))

        expect(screen.getByText(guide)).toBeInTheDocument()
      } finally {
        await i18n.changeLanguage('ja')
      }
    })
  })

  describe('初期状態は全カテゴリが閉じている', () => {
    it('「スポットを探す」（基本の使い方の小項目）は初期状態では非表示', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      // アコーディオンが閉じている場合、内容は DOM に存在しない
      expect(screen.queryByText('スポットを探す')).not.toBeInTheDocument()
    })
  })

  describe('カテゴリを開くと小項目が表示される', () => {
    it('「基本の使い方」を開くと「スポットを探す」「フィルターで絞り込む」が表示される', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      fireEvent.click(screen.getByText('基本の使い方'))
      expect(screen.getByText('スポットを探す')).toBeInTheDocument()
      expect(screen.getByText('フィルターで絞り込む')).toBeInTheDocument()
    })

    it('「マップの操作」を開くと方位リセット・場所検索・現在位置が表示される', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      fireEvent.click(screen.getByText('マップの操作'))
      expect(screen.getByText('方位リセットボタン')).toBeInTheDocument()
      expect(screen.getByText('場所検索ボタン')).toBeInTheDocument()
      expect(screen.getByText('現在位置ボタン')).toBeInTheDocument()
    })

    // Spec#115: 方角インジケーターのON/OFFトグル説明
    it('「マップの操作」を開くと「向いている方角の表示」が表示される', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      fireEvent.click(screen.getByText('マップの操作'))
      expect(screen.getByText('向いている方角の表示')).toBeInTheDocument()
    })

    it('「写真の投稿」を開くと「写真を投稿する」が表示される', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      fireEvent.click(screen.getByText('写真の投稿'))
      expect(screen.getByText('写真を投稿する')).toBeInTheDocument()
    })

    it('「その他の機能」を開くと全6項目（順序通り）が表示される', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      fireEvent.click(screen.getByText('その他の機能'))
      expect(screen.getByText('お気に入りに保存する')).toBeInTheDocument()
      expect(screen.getByText('プロフィールを充実させる')).toBeInTheDocument()
      expect(screen.getByText('ホーム画面に追加する')).toBeInTheDocument()
      expect(screen.getByText('言語の切り替え')).toBeInTheDocument()
      expect(screen.getByText('撮影場所の指摘')).toBeInTheDocument()
      expect(screen.getByText('不適切な投稿の通報')).toBeInTheDocument()
    })
  })

  // Spec#146: 撮影場所の指摘説明を距離ルールに書き換え
  describe('Spec#146 - 撮影場所の指摘説明が距離ルールになっている', () => {
    it('「その他の機能」を開くと指摘の距離ルール（30m以上・1km以内）が表示される', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      fireEvent.click(screen.getByText('その他の機能'))
      expect(screen.getByText(/30m以上/)).toBeInTheDocument()
      expect(screen.getByText(/1km以内/)).toBeInTheDocument()
    })
  })

  describe('1つだけ開くアコーディオン', () => {
    it('別カテゴリを開くと、前に開いていたカテゴリは閉じる', () => {
      render(<HowToUseDialog open={true} onOpenChange={mockOnOpenChange} />)
      fireEvent.click(screen.getByText('基本の使い方'))
      expect(screen.getByText('スポットを探す')).toBeInTheDocument()

      fireEvent.click(screen.getByText('写真の投稿'))
      expect(screen.queryByText('スポットを探す')).not.toBeInTheDocument()
      expect(screen.getByText('写真を投稿する')).toBeInTheDocument()
    })
  })
})
