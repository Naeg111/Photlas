import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BatchPhase } from '../hooks/usePhotoBatch'
import { filledDraft, readyDraft } from '../test/photoBatch'
import type { PhotoDraft } from '../utils/photoDraft'
import { PhotoDraftCard } from './PhotoDraftCard'

/** Spec#162 3.2・3.3・3.6: 一覧の写真のカード */

const allTags = [
  { tagId: 1, slug: 'cherry-blossom', displayName: '桜', categoryCodes: [206], sortOrder: 1 },
  { tagId: 2, slug: 'farm', displayName: '牧場', categoryCodes: [201], sortOrder: 2 },
  { tagId: 3, slug: 'ranch', displayName: '牧場', categoryCodes: [201], sortOrder: 3 },
]

function renderCard(draft: PhotoDraft, phase: BatchPhase = 'input', isLocked = false) {
  const handlers = { onEdit: vi.fn(), onOpenMap: vi.fn(), onRemove: vi.fn(), onResend: vi.fn() }
  render(<PhotoDraftCard draft={draft} phase={phase} isLocked={isLocked} allTags={allTags} {...handlers} />)
  return handlers
}

const queryButton = (name: string) => screen.queryByRole('button', { name })
const values = () => screen.queryAllByTestId('photo-value').map((value) => value.textContent)

describe('PhotoDraftCard', () => {
  describe('足りない項目と注意の印', () => {
    it('そろっている写真には、印を出さない', () => {
      renderCard(filledDraft('a'), 'confirm')
      expect(screen.queryByText('場所が未指定')).not.toBeInTheDocument()
      expect(screen.queryByText('機材種別が未選択')).not.toBeInTheDocument()
      expect(screen.queryByText('カテゴリーを選んでください')).not.toBeInTheDocument()
      expect(queryButton('地図で場所を指定')).not.toBeInTheDocument()
    })

    it('場所のない写真は、印と「地図で場所を指定」を出す', async () => {
      const { onOpenMap, onEdit } = renderCard(readyDraft('a', { position: null }))
      expect(screen.getByText('場所が未指定')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: '地図で場所を指定' }))
      expect(onOpenMap).toHaveBeenCalledTimes(1)
      expect(onEdit).not.toHaveBeenCalled()
    })

    it('機材種別のない写真は、印を出す', () => {
      renderCard(readyDraft('a', { deviceType: null }))
      expect(screen.getByText('機材種別が未選択')).toBeInTheDocument()
    })

    it.each<[BatchPhase, boolean]>([
      ['input', false],
      ['confirm', true],
      ['leftover', true],
    ])('%s の段階で、カテゴリーが空の印を出すか: %s', (phase, isShown) => {
      renderCard(readyDraft('a'), phase)
      expect(screen.queryByText('カテゴリーを選んでください') !== null).toBe(isShown)
    })

    it('GPS から1km を超えた写真は、印を出す', () => {
      renderCard(readyDraft('a', { position: { lat: 36, lng: 139 } }, { latitude: 35, longitude: 139 }))
      expect(screen.getByText('撮影場所はGPSの位置から1km以内で指定してください')).toBeInTheDocument()
    })

    it('詳細カテゴリーが入りきらなかった写真は、印を出す', () => {
      renderCard(filledDraft('a', { hasKeywordOverflow: true }))
      expect(screen.getByText('入りきらない詳細カテゴリーがあります（3つまで）')).toBeInTheDocument()
    })
  })

  describe('状態', () => {
    it.each([
      ['waiting', '待機中'],
      ['analyzing', '解析中'],
      ['sending', '送信中'],
      ['completed', '完了'],
      ['failed', '失敗'],
    ] as const)('%s は「%s」と出す', (status, label) => {
      renderCard(filledDraft('a', { status }), 'sending', true)
      expect(screen.getByText(label)).toBeInTheDocument()
    })

    it.each(['analyze_quota', 'quarantined'] as const)('%s の写真は「投稿できない」と出す', (postBlock) => {
      renderCard(filledDraft('a', { postBlock }), 'confirm')
      expect(screen.getByText('投稿できない')).toBeInTheDocument()
    })
  })

  describe('入っている値と「AI」の印', () => {
    it('AI が埋めた項目だけに「AI」の印を付ける', () => {
      renderCard(
        filledDraft('a', {
          aiFilled: { category: true, weather: false, keywords: true },
          keywords: [
            { tagId: 1, source: 'ai' },
            { tagId: 2, source: 'common' },
          ],
        }),
        'confirm'
      )
      expect(values()).toEqual(['AI夜景', '晴れ', '一眼レフ', 'AI桜', '牧場'])
    })

    it('同じ表示名の詳細カテゴリーは、1つにまとめる', () => {
      const keywords = [2, 3].map((tagId) => ({ tagId, source: 'user' as const }))
      renderCard(filledDraft('a', { keywords }))
      expect(values()).toEqual(['夜景', '晴れ', '一眼レフ', '牧場'])
    })

    it('詳細カテゴリーの一覧を取れなかったときは、AI の提案に付いてきた名前を出す', () => {
      renderCard(filledDraft('a', { keywords: [{ tagId: 99, source: 'ai', displayName: '紅葉' }] }))
      expect(values()).toContain('紅葉')
    })
  })

  describe('操作', () => {
    it('カードを押すと編集画面を開き、✕ を押すと外す', async () => {
      const { onEdit, onRemove } = renderCard(filledDraft('a'))
      await userEvent.click(screen.getByRole('button', { name: '写真の情報を編集' }))
      expect(onEdit).toHaveBeenCalledTimes(1)
      await userEvent.click(screen.getByRole('button', { name: 'この写真を外す' }))
      expect(onRemove).toHaveBeenCalledTimes(1)
      expect(onEdit).toHaveBeenCalledTimes(1)
    })

    it('解析中・送信中は、どの操作もできない', () => {
      renderCard(readyDraft('a', { position: null }), 'analyzing', true)
      expect(queryButton('写真の情報を編集')).not.toBeInTheDocument()
      expect(queryButton('この写真を外す')).not.toBeInTheDocument()
      expect(queryButton('地図で場所を指定')).not.toBeInTheDocument()
    })

    it('「完了」の写真は、見るだけにする', () => {
      renderCard(filledDraft('a', { status: 'completed' }), 'leftover')
      expect(screen.queryAllByRole('button')).toEqual([])
    })

    it('審査で断られた写真は、外すことだけできる', () => {
      renderCard(filledDraft('a', { postBlock: 'quarantined' }), 'leftover')
      expect(screen.getAllByRole('button')).toEqual([screen.getByRole('button', { name: 'この写真を外す' })])
    })
  })

  describe('送り直し', () => {
    it('送信のあとに残った「失敗」の写真を送り直せる', async () => {
      const { onResend } = renderCard(filledDraft('a', { status: 'failed' }), 'leftover')
      await userEvent.click(screen.getByRole('button', { name: '送り直す' }))
      expect(onResend).toHaveBeenCalledTimes(1)
    })

    it('カテゴリーが空のあいだは、押せない', () => {
      renderCard(filledDraft('a', { status: 'failed', category: null }), 'leftover')
      expect(screen.getByRole('button', { name: '送り直す' })).toBeDisabled()
    })

    it('ほかの写真を送っている最中は、押せない', () => {
      renderCard(filledDraft('a', { status: 'failed' }), 'sending', true)
      expect(screen.getByRole('button', { name: '送り直す' })).toBeDisabled()
    })

    it('「投稿できない」写真には出さず、項目を全部入れて投稿できるようになったら出す', () => {
      renderCard(filledDraft('a', { postBlock: 'analyze_quota' }), 'leftover')
      expect(queryButton('送り直す')).not.toBeInTheDocument()
      renderCard(filledDraft('b'), 'leftover')
      expect(queryButton('送り直す')).toBeInTheDocument()
    })
  })

  it('縮小画像は、トリミングした範囲だけを見せる', () => {
    // 400×300 の写真を2倍に拡大 → 一辺150の正方形。中心 (0.25, 0.5) → 左上は (25, 75)
    renderCard(filledDraft('a', { crop: { centerX: 0.25, centerY: 0.5, zoom: 2 } }))
    const image = screen.getByTestId('photo-thumbnail')
    expect(image).toHaveAttribute('src', 'blob:a')
    expect(parseFloat(image.style.width)).toBeCloseTo((400 / 150) * 100)
    expect(parseFloat(image.style.left)).toBeCloseTo((-25 / 150) * 100)
    expect(parseFloat(image.style.top)).toBeCloseTo((-75 / 150) * 100)
  })
})
