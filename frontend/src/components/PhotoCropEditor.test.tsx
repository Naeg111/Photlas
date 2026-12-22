import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { CropperProps } from 'react-easy-crop'
import { DEFAULT_CROP } from '../utils/photoDraft'
import { PhotoCropEditor } from './PhotoCropEditor'

/** Spec#131・Spec#162: トリミングの欄 */

let cropper: CropperProps
vi.mock('react-easy-crop', () => ({
  default: (props: CropperProps) => {
    cropper = props
    return <div data-testid="cropper" />
  },
}))

const file = new File(['x'], 'x.jpg', { type: 'image/jpeg' })
const pixels = { x: 0, y: 0, width: 1, height: 1 }
/** 画像の表示の大きさ（横 400・縦 300.5） */
const mediaSize = { width: 400, height: 300.5, naturalWidth: 4000, naturalHeight: 3005 }

describe('PhotoCropEditor', () => {
  const onChange = vi.fn()
  const revokeObjectURL = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:original', revokeObjectURL }))
  })

  it('元の画像を表示し、閉じたら解放する', () => {
    const { unmount } = render(<PhotoCropEditor file={file} crop={DEFAULT_CROP} onChange={onChange} />)
    expect(cropper.image).toBe('blob:original')
    unmount()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:original')
  })

  it('前に決めた範囲を開き直す', () => {
    render(<PhotoCropEditor file={file} crop={{ centerX: 0.25, centerY: 0.6, zoom: 2 }} onChange={onChange} />)
    act(() => cropper.onMediaLoaded?.(mediaSize))
    expect(cropper.zoom).toBe(2)
    // 中心からのずれ × 表示の大きさ × 拡大
    expect(cropper.crop.x).toBeCloseTo((0.5 - 0.25) * 400 * 2)
    expect(cropper.crop.y).toBeCloseTo((0.5 - 0.6) * 300.5 * 2)
  })

  it('開いただけでは、範囲を変えない', () => {
    render(<PhotoCropEditor file={file} crop={DEFAULT_CROP} onChange={onChange} />)
    act(() => cropper.onCropComplete?.({ x: 12.4, y: 0, width: 75.1, height: 100 }, pixels))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('動かしたら、範囲の中心（割合）と拡大を渡す', () => {
    render(<PhotoCropEditor file={file} crop={DEFAULT_CROP} onChange={onChange} />)
    fireEvent.pointerDown(screen.getByTestId('cropper'))
    act(() => cropper.onCropComplete?.({ x: 10, y: 20, width: 60, height: 60 }, pixels))
    expect(onChange).toHaveBeenCalledWith({ centerX: 0.4, centerY: 0.5, zoom: 1 })
  })

  it('スライダーで拡大できる', () => {
    render(<PhotoCropEditor file={file} crop={DEFAULT_CROP} onChange={onChange} />)
    fireEvent.change(screen.getByRole('slider', { name: 'ズーム' }), { target: { value: '2.5' } })
    expect(cropper.zoom).toBe(2.5)
    act(() => cropper.onCropComplete?.({ x: 30, y: 30, width: 40, height: 40 }, pixels))
    expect(onChange).toHaveBeenCalledWith({ centerX: 0.5, centerY: 0.5, zoom: 2.5 })
  })

  describe('枠が見えなくなる不具合の対策（Spec#131）', () => {
    it('枠の大きさは、短い辺の端数を切り捨てた整数にする。読み込む前は自動に任せる', () => {
      render(<PhotoCropEditor file={file} crop={DEFAULT_CROP} onChange={onChange} />)
      expect(cropper.cropSize).toBeUndefined()
      act(() => cropper.onMediaLoaded?.(mediaSize))
      expect(cropper.cropSize).toEqual({ width: 300, height: 300 })
    })

    it('枠を画像より手前に固定する', () => {
      render(<PhotoCropEditor file={file} crop={DEFAULT_CROP} onChange={onChange} />)
      expect(cropper.style?.cropAreaStyle?.zIndex).toBe(1)
      expect(cropper.style?.mediaStyle?.willChange).toBe('auto')
      expect(cropper.objectFit).toBeUndefined()
    })
  })
})
