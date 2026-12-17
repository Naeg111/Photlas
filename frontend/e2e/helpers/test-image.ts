import * as fs from 'fs'
import * as path from 'path'
import * as zlib from 'zlib'
import { fileURLToPath } from 'url'
import { buildExif, type ExifOptions } from '../../src/test/exifImage'

/**
 * テスト用画像ヘルパー
 * 事前に生成されたフィクスチャ画像を使用
 *
 * Spec#161: 撮影日時のない写真は投稿できないため、small（PNG）と exif（JPEG）には撮影日時を入れてある
 * （2025-11-11 14:30:00、+09:00、GPS なし）。large はどのテストからも使っていない。
 */

// ES Module環境での__dirname相当を取得
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// フィクスチャディレクトリ
const FIXTURES_DIR = path.join(__dirname, '..', 'fixtures')

/**
 * テスト用画像のパスを取得
 */
export function getTestImagePath(
  type: 'small' | 'large' | 'invalid' | 'exif' = 'small'
): string {
  switch (type) {
    case 'small':
      return path.join(FIXTURES_DIR, 'test-image-small.png')
    case 'large':
      return path.join(FIXTURES_DIR, 'test-image-large.png')
    case 'invalid':
      return path.join(FIXTURES_DIR, 'test-image-invalid.gif')
    case 'exif':
      return path.join(FIXTURES_DIR, 'test-image-exif.jpg')
    default:
      return path.join(FIXTURES_DIR, 'test-image-small.png')
  }
}

/**
 * フィクスチャが存在することを確認
 */
export function ensureFixtures(): void {
  const smallPath = getTestImagePath('small')
  const largePath = getTestImagePath('large')
  const invalidPath = getTestImagePath('invalid')

  if (!fs.existsSync(smallPath)) {
    console.warn(`Warning: ${smallPath} does not exist. Run the fixture generation script first.`)
  }
  if (!fs.existsSync(largePath)) {
    console.warn(`Warning: ${largePath} does not exist. Run the fixture generation script first.`)
  }
  if (!fs.existsSync(invalidPath)) {
    console.warn(`Warning: ${invalidPath} does not exist. Run the fixture generation script first.`)
  }
}

/** PNG の誤り検出符号（CRC32） */
function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (const byte of buf) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

interface PngOptions {
  width?: number
  height?: number
  color?: [number, number, number]
  exif?: Uint8Array
}

/** createImageBitmap で読み込める単色の PNG を作る。exif を渡すと eXIf チャンクに入れる。 */
function buildPng({ width = 10, height = 10, color = [0, 128, 255], exif }: PngOptions): Buffer {
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: width }, () => Buffer.from(color))])
  const pixels = Buffer.concat(Array.from({ length: height }, () => row))

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type: RGB

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...(exif ? [pngChunk('eXIf', Buffer.from(exif))] : []),
    pngChunk('IDAT', zlib.deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/**
 * Spec#161: 撮影日時・オフセットを指定した写真を作る（setInputFiles にそのまま渡せる）。
 * 何も渡さなければ、EXIF のない画像（スクリーンショットなど）になる。
 */
export function createPhotoFile(exif?: ExifOptions): { name: string; mimeType: string; buffer: Buffer } {
  return {
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: buildPng({ exif: exif && buildExif(exif) }),
  }
}

/**
 * テスト用画像を保存（ユーティリティ関数）
 */
export function saveTestImage(
  filePath: string,
  width: number = 10,
  height: number = 10,
  color: [number, number, number] = [0, 128, 255]
): void {
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  fs.writeFileSync(filePath, buildPng({ width, height, color }))
}
