import { describe, it, expect, vi } from 'vitest'
import { extractExif } from './extractExif'

/**
 * Spec#161: 読み取り用の部品（exifr）を取れなかったときのテスト
 */
vi.mock('exifr', () => {
  throw new Error('Failed to fetch dynamically imported module')
})

describe('extractExif（exifr を取れない）', () => {
  it('Spec#161 - 撮影日時がない写真とは区別して、read_failed で弾く', async () => {
    const file = new File(['test'], 'test.jpg', { type: 'image/jpeg' })

    expect(await extractExif(file)).toEqual({ status: 'rejected', reason: 'read_failed' })
  })
})
