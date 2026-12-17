/**
 * Spec#161: EXIF の入った画像を組み立てるテスト用の補助関数。
 *
 * exifr をモックにすると、exifr 自身の読み方（日付の変換など）が原因の不具合に気づけないため、
 * 本物の exifr に読ませるテストで使う。E2E テストの画像（e2e/helpers/test-image.ts）でも使う。
 */

const ASCII = 2
const SHORT = 3
const LONG = 4
const RATIONAL = 5

const IFD0_OFFSET = 8
const ENTRY_SIZE = 12

interface IfdEntry {
  tag: number
  type: number
  count: number
  data: Uint8Array
}

export interface ExifOptions {
  dateTimeOriginal?: string
  offsetTimeOriginal?: string
  /** GPS（北緯35度40分30秒・東経139度45分・標高120m）を入れるか。既定は true */
  hasGps?: boolean
}

function ascii(tag: number, value: string): IfdEntry {
  const data = new TextEncoder().encode(`${value}\0`)
  return { tag, type: ASCII, count: data.length, data }
}

function short(tag: number, value: number): IfdEntry {
  return { tag, type: SHORT, count: 1, data: new Uint8Array(new Uint16Array([value]).buffer) }
}

function long(tag: number, value: number): IfdEntry {
  return { tag, type: LONG, count: 1, data: new Uint8Array(new Uint32Array([value]).buffer) }
}

function rational(tag: number, pairs: [number, number][]): IfdEntry {
  return { tag, type: RATIONAL, count: pairs.length, data: new Uint8Array(new Uint32Array(pairs.flat()).buffer) }
}

/** IFD（EXIF の項目の一覧）を1つ組み立てる。4バイトを超える値は、一覧のうしろに置く。 */
function buildIfd(entries: IfdEntry[], start: number): Uint8Array {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag)
  const headSize = 2 + ENTRY_SIZE * sorted.length + 4
  const tail: number[] = []
  const head = new Uint8Array(headSize)
  const view = new DataView(head.buffer)
  view.setUint16(0, sorted.length, true)
  sorted.forEach((entry, i) => {
    const pos = 2 + ENTRY_SIZE * i
    view.setUint16(pos, entry.tag, true)
    view.setUint16(pos + 2, entry.type, true)
    view.setUint32(pos + 4, entry.count, true)
    if (entry.data.length <= 4) {
      head.set(entry.data, pos + 8)
      return
    }
    view.setUint32(pos + 8, start + headSize + tail.length, true)
    tail.push(...entry.data)
    if (tail.length % 2 === 1) tail.push(0)
  })
  return new Uint8Array([...head, ...tail])
}

/** EXIF の本体（TIFF 形式）を組み立てる。 */
export function buildExif({ dateTimeOriginal, offsetTimeOriginal, hasGps = true }: ExifOptions): Uint8Array {
  const exifEntries = [
    rational(0x829a, [[1, 250]]), // ExposureTime
    rational(0x829d, [[28, 10]]), // FNumber
    short(0x8827, 400), // ISO
    short(0xa405, 50), // FocalLengthIn35mmFilm
    ascii(0xa434, 'RF24-70mm F2.8'), // LensModel
  ]
  if (dateTimeOriginal !== undefined) exifEntries.push(ascii(0x9003, dateTimeOriginal))
  if (offsetTimeOriginal !== undefined) exifEntries.push(ascii(0x9011, offsetTimeOriginal))
  const gpsEntries = [
    ascii(0x0001, 'N'),
    rational(0x0002, [[35, 1], [40, 1], [30, 1]]),
    ascii(0x0003, 'E'),
    rational(0x0004, [[139, 1], [45, 1], [0, 1]]),
    rational(0x0006, [[120, 1]]), // GPSAltitude
  ]
  const buildIfd0 = (exifOffset: number, gpsOffset: number) =>
    buildIfd(
      [
        ascii(0x010f, 'Canon'),
        ascii(0x0110, 'EOS R5'),
        long(0x8769, exifOffset),
        ...(hasGps ? [long(0x8825, gpsOffset)] : []),
      ],
      IFD0_OFFSET,
    )

  const exifOffset = IFD0_OFFSET + buildIfd0(0, 0).length
  const exif = buildIfd(exifEntries, exifOffset)
  const gpsOffset = exifOffset + exif.length
  const gps = hasGps ? buildIfd(gpsEntries, gpsOffset) : []
  const header = [0x49, 0x49, 0x2a, 0x00, IFD0_OFFSET, 0, 0, 0]
  return new Uint8Array([...header, ...buildIfd0(exifOffset, gpsOffset), ...exif, ...gps])
}

/** EXIF（カメラの設定・GPS と、指定した撮影日時・オフセット）だけの JPEG のバイト列を作る。画像としては表示できない。 */
export function buildExifJpeg(options: ExifOptions): Uint8Array {
  const payload = [...new TextEncoder().encode('Exif\0\0'), ...buildExif(options)]
  const size = payload.length + 2
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, size >> 8, size & 0xff, ...payload, 0xff, 0xd9])
}

/** EXIF のない JPEG のバイト列を作る。 */
export function buildPlainJpeg(): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9])
}
