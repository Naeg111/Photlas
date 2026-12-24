import { afterEach, describe, expect, it } from 'vitest'
import { isFrontLayerTarget } from './isFrontLayerTarget'

describe('isFrontLayerTarget', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('Spec#161 - メッセージ（トースト）の中の要素なら true を返す', () => {
    document.body.innerHTML = '<ol data-sonner-toaster><li><span id="message">失敗しました</span></li></ol>'

    expect(isFrontLayerTarget(document.getElementById('message'))).toBe(true)
  })

  it('縦向きを促す案内の中の要素なら true を返す', () => {
    document.body.innerHTML = '<div data-rotate-to-portrait-overlay><p id="guide">画面を縦向きにしてください</p></div>'

    expect(isFrontLayerTarget(document.getElementById('guide'))).toBe(true)
  })

  it('Spec#163 - アプリのお知らせ（メンテナンス中など）の中の要素なら true を返す', () => {
    document.body.innerHTML = '<div data-app-notice><p id="notice">メンテナンス中です</p></div>'

    expect(isFrontLayerTarget(document.getElementById('notice'))).toBe(true)
  })

  it('どれでもない要素なら false を返す', () => {
    document.body.innerHTML =
      '<ol data-sonner-toaster></ol><div data-rotate-to-portrait-overlay></div><div id="overlay"></div>'

    expect(isFrontLayerTarget(document.getElementById('overlay'))).toBe(false)
  })

  it('要素でないもの（document・null）なら false を返す', () => {
    expect(isFrontLayerTarget(document)).toBe(false)
    expect(isFrontLayerTarget(null)).toBe(false)
  })
})
