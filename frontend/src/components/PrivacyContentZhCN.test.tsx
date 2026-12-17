import { render } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import { PrivacyContentZhCN } from './PrivacyContentZhCN'

/**
 * Spec#101: 中国語簡体字版プライバシーポリシーの基本構造テスト。
 */
describe('PrivacyContentZhCN - 基本構造', () => {
  it('第1条 (第1条 / 第一条) の見出しが表示される', () => {
    const { container } = render(<PrivacyContentZhCN />)
    expect(container.textContent).toMatch(/第1条|第一条/)
  })

  it('第6条 の見出しが表示される', () => {
    const { container } = render(<PrivacyContentZhCN />)
    expect(container.textContent).toMatch(/第6条|第六条/)
  })

  it('第18条 のお問い合わせが表示される', () => {
    const { container } = render(<PrivacyContentZhCN />)
    expect(container.textContent).toMatch(/第18条|第十八条/)
  })

  it('連絡先メールアドレス support@photlas.jp が表示される', () => {
    const { container } = render(<PrivacyContentZhCN />)
    expect(container.textContent).toContain('support@photlas.jp')
  })

  it('制定日が記載されている', () => {
    const { container } = render(<PrivacyContentZhCN />)
    expect(container.textContent).toMatch(/2026.*2.*16/)
  })

  it('Spec#105: 13歳 (13岁 / 13周岁) の利用制限が明記されている', () => {
    const { container } = render(<PrivacyContentZhCN />)
    expect(container.textContent).toMatch(/13[岁周年]/)
  })

  it('Spec#105: 第6条に「販売しません」相当の宣言がある', () => {
    const { container } = render(<PrivacyContentZhCN />)
    // 簡体字「出售」または「贩售」
    expect(container.textContent).toMatch(/出售|贩售|不会出售/)
  })

  it('Spec#161: EXIF の項目に撮影日時の UTC オフセットがあり、最終改定日が更新されている', () => {
    const { container } = render(<PrivacyContentZhCN />)
    const offsetItem = [...container.querySelectorAll('li')].find((li) => li.textContent?.includes('拍摄日期时间的 UTC 偏移量'))
    expect(offsetItem).toHaveTextContent('+09:00')
    expect(container.textContent).toContain('最近修订日: 2026年12月17日')
  })
})
