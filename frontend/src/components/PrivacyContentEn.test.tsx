import { render } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import { PrivacyContentEn } from './PrivacyContentEn'

/**
 * Spec#94 §4: Privacy policy revision to disclose WAF log collection.
 * Replaces the prior "IP address temporarily collected; not stored permanently"
 * wording with explicit WAF-log retention (up to 90 days, auto-deleted after).
 */
describe('PrivacyContentEn - Spec#94 WAF log disclosure', () => {
  it('Article 2 (7) Technical Information mentions "WAF logs"', () => {
    const { container } = render(<PrivacyContentEn />)
    expect(container.textContent).toContain('WAF logs')
  })

  it('enumerates WAF log fields: IP address, request URL, User-Agent, access time', () => {
    const { container } = render(<PrivacyContentEn />)
    const text = container.textContent ?? ''
    expect(text).toContain('IP address')
    expect(text).toContain('request URL')
    expect(text).toContain('User-Agent')
    expect(text).toContain('access time')
  })

  it('states the purpose: rate limiting, detection and investigation of unauthorized access', () => {
    const { container } = render(<PrivacyContentEn />)
    const text = container.textContent ?? ''
    expect(text).toContain('Rate limiting')
    expect(text).toContain('detection and investigation of unauthorized access')
  })

  it('states the retention period: up to 90 days', () => {
    const { container } = render(<PrivacyContentEn />)
    expect(container.textContent).toContain('Up to 90 days')
  })

  it('states auto-deletion after retention period', () => {
    const { container } = render(<PrivacyContentEn />)
    expect(container.textContent).toContain('automatically deleted')
  })

  it('no longer contains the legacy "not stored permanently" phrasing', () => {
    const { container } = render(<PrivacyContentEn />)
    expect(container.textContent).not.toContain('not stored permanently')
  })
})

/**
 * Spec#99: With Google OAuth scope reduced to email only,
 * the privacy policy must remove "name" from the Google data list.
 * The profile scope is no longer requested, so name is not actually obtained.
 */
describe('PrivacyContentEn - Spec#99 Google scope minimization', () => {
  it('Article 2(8) Google data is "email address, Google user ID" only', () => {
    const { container } = render(<PrivacyContentEn />)
    const text = container.textContent ?? ''
    expect(text).toContain('Google: email address, Google user ID')
  })

  it('Article 2(8) Google data does not include "name"', () => {
    const { container } = render(<PrivacyContentEn />)
    const text = container.textContent ?? ''
    expect(text).not.toContain('email address, name')
  })

  it('Article 2(8) LINE data is unchanged (display name is still collected)', () => {
    const { container } = render(<PrivacyContentEn />)
    const text = container.textContent ?? ''
    expect(text).toContain('LINE: email address, display name, LINE user ID')
  })
})

/**
 * Spec#105: International upgrade.
 * Add provisions following industry best practices for international users.
 */
describe('PrivacyContentEn - Spec#105 International upgrade', () => {
  // A. Article 12 - 13 years minimum age
  it('Article 12 states the 13 years of age requirement', () => {
    const { container } = render(<PrivacyContentEn />)
    const text = container.textContent ?? ''
    expect(text).toContain('13 years')
  })

  // B. Article 11 - 180-day retention for moderated photos
  it('Article 11 discloses 180-day retention for moderated photos', () => {
    const { container } = render(<PrivacyContentEn />)
    const text = container.textContent ?? ''
    expect(text).toContain('180 days')
    expect(text).toMatch(/moderation[\s\S]*?180 days|180 days[\s\S]*?moderation/i)
  })

  // C. Article 16 - Spec#108 Data portability self-service via Account Settings
  it('Article 16 clarifies data portability is exercised via self-service ZIP download from Account Settings', () => {
    const { container } = render(<PrivacyContentEn />)
    const text = container.textContent ?? ''
    expect(text).toContain('data portability')
    // Spec#108: Self-service download path mentioned
    expect(text).toMatch(/data portability[\s\S]*?ZIP[\s\S]*?Export Data[\s\S]*?Account Settings/i)
  })

  // D. Article 6 - Do Not Sell declaration
  it('Article 6 contains Do Not Sell declaration', () => {
    const { container } = render(<PrivacyContentEn />)
    const text = container.textContent ?? ''
    expect(text).toMatch(/do not sell[\s\S]*?personal information|personal information[\s\S]*?not sell/i)
  })

  // E. Article 17 - International user notice
  it('Article 17 contains international user notice', () => {
    const { container } = render(<PrivacyContentEn />)
    const text = container.textContent ?? ''
    // Operator is based in Japan
    expect(text).toMatch(/based in Japan|Japanese (?:entity|operator)/i)
    // Respect user's country-of-residence rights
    expect(text).toMatch(/country of residence|country where you reside/i)
  })

  it('Spec#161: EXIF の項目に撮影日時の UTC オフセットがあり、最終改定日が更新されている', () => {
    const { container } = render(<PrivacyContentEn />)
    const offsetItem = [...container.querySelectorAll('li')].find((li) => li.textContent?.includes('UTC offset of the date and time of capture'))
    expect(offsetItem).toHaveTextContent('+09:00')
    expect(container.textContent).toContain('Last revised: December 17, 2026')
  })
})
