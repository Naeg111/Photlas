import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { MapPin, X } from 'lucide-react'
import type { BatchPhase } from '../hooks/usePhotoBatch'
import { categoryNameI18nKey, DEVICE_TYPE_I18N_KEYS, WEATHER_I18N_KEYS } from '../utils/codeConstants'
import { formatTagDisplayName } from '../utils/formatTagDisplayName'
import {
  getMissingFields,
  isLockedDraft,
  isReadyToSend,
  isSendTarget,
  isTooFarFromGps,
  type PhotoDraft,
} from '../utils/photoDraft'
import { AiMark } from './AiMark'
import type { KeywordTag } from './KeywordSection'
import { Button } from './ui/button'

/** カテゴリーが空だと送れない段階 */
const CATEGORY_REQUIRED_PHASES: readonly BatchPhase[] = ['confirm', 'leftover']

interface PhotoDraftCardProps {
  draft: PhotoDraft
  phase: BatchPhase
  /** 解析中・送信中など、写真を操作できないか */
  isLocked: boolean
  allTags: KeywordTag[]
  onEdit: () => void
  onOpenMap: () => void
  onRemove: () => void
  onResend: () => void
}

/**
 * Spec#162 3.2: 一覧の写真1枚分のカード。
 * 左に小さな写真、右に状態・注意・入っている値を出す。カードのどこを押しても編集画面を開く。
 */
export function PhotoDraftCard({
  draft,
  phase,
  isLocked,
  allTags,
  onEdit,
  onOpenMap,
  onRemove,
  onResend,
}: Readonly<PhotoDraftCardProps>) {
  const { t } = useTranslation()
  const isEditable = !isLocked && !isLockedDraft(draft)
  const isRemovable = !isLocked && draft.status !== 'completed'
  const needsLocation = getMissingFields(draft).location || isTooFarFromGps(draft)
  const isResendShown = draft.status === 'failed' || (phase === 'leftover' && isSendTarget(draft))

  return (
    <li className="relative flex gap-3 rounded-lg border border-gray-200 p-3" data-testid="photo-card">
      <PhotoDraftThumbnail draft={draft} />
      <div className="min-w-0 flex-1 space-y-2 pr-8">
        <StatusLabel draft={draft} />
        <Notices draft={draft} isCategoryRequired={CATEGORY_REQUIRED_PHASES.includes(phase)} />
        <Values draft={draft} allTags={allTags} />
        <div className="relative z-10 flex flex-wrap gap-2 empty:hidden">
          {isEditable && needsLocation && (
            <Button variant="outline" size="sm" onClick={onOpenMap}>
              <MapPin className="h-4 w-4" />
              {t('photoBatch.setLocationOnMap')}
            </Button>
          )}
          {isResendShown && (
            <Button size="sm" onClick={onResend} disabled={phase !== 'leftover' || !isReadyToSend(draft)}>
              {t('photoBatch.resend')}
            </Button>
          )}
        </div>
      </div>
      {isEditable && (
        // カード全体を覆うボタン。中のほかのボタンは、これより手前（z-10）に出す
        <button
          type="button"
          className="absolute inset-0 cursor-pointer rounded-lg hover:bg-black/5 focus-visible:outline-2"
          aria-label={t('photoBatch.editTitle')}
          onClick={onEdit}
        />
      )}
      {isRemovable && (
        <Button
          variant="ghost"
          size="icon"
          className="absolute right-1 top-1 z-10"
          aria-label={t('photoBatch.removePhoto')}
          onClick={onRemove}
        >
          <X className="h-4 w-4" />
        </Button>
      )}
    </li>
  )
}

/** トリミングした範囲（短い辺 ÷ 拡大 を一辺とする正方形）だけを見せる */
function PhotoDraftThumbnail({ draft: { thumbnail, crop } }: Readonly<{ draft: PhotoDraft }>) {
  const side = Math.min(thumbnail.width, thumbnail.height) / crop.zoom
  const toPercent = (length: number) => `${(length / side) * 100}%`
  return (
    <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded bg-gray-100">
      <img
        data-testid="photo-thumbnail"
        src={thumbnail.url}
        alt=""
        className="absolute max-w-none"
        style={{
          width: toPercent(thumbnail.width),
          height: toPercent(thumbnail.height),
          left: toPercent(side / 2 - crop.centerX * thumbnail.width),
          top: toPercent(side / 2 - crop.centerY * thumbnail.height),
        }}
      />
    </div>
  )
}

function StatusLabel({ draft }: Readonly<{ draft: PhotoDraft }>) {
  const { t } = useTranslation()
  const status = draft.postBlock ? 'blocked' : draft.status
  if (status === 'idle') return null

  const isError = status === 'blocked' || status === 'failed'
  return (
    <p className={`text-sm font-semibold ${isError ? 'text-red-600' : 'text-gray-700'}`}>
      {t(`photoBatch.status.${status}`)}
    </p>
  )
}

/** 足りない項目と注意。投稿済みの写真には出さない */
function Notices({ draft, isCategoryRequired }: Readonly<{ draft: PhotoDraft; isCategoryRequired: boolean }>) {
  const { t } = useTranslation()
  if (isLockedDraft(draft)) return null

  const missing = getMissingFields(draft)
  const notices = [
    missing.location && t('photoBatch.notice.location'),
    isTooFarFromGps(draft) && t('photo.gpsTooFarError'),
    missing.deviceType && t('photoBatch.notice.deviceType'),
    missing.category && isCategoryRequired && t('photoBatch.notice.category'),
    draft.hasKeywordOverflow && t('photoBatch.notice.keywordOverflow'),
  ].filter((notice) => notice !== false)
  if (notices.length === 0) return null

  return (
    <ul className="space-y-1 text-sm text-red-600">
      {notices.map((notice) => (
        <li key={notice}>{notice}</li>
      ))}
    </ul>
  )
}

function Values({ draft, allTags }: Readonly<{ draft: PhotoDraft; allTags: KeywordTag[] }>) {
  const { t } = useTranslation()
  const { category, weather, deviceType, aiFilled } = draft
  return (
    <div className="flex flex-wrap gap-1 empty:hidden">
      {category !== null && <Value isAi={aiFilled.category}>{t(categoryNameI18nKey(category))}</Value>}
      {weather !== null && <Value isAi={aiFilled.weather}>{t(WEATHER_I18N_KEYS[weather])}</Value>}
      {deviceType !== null && <Value isAi={false}>{t(DEVICE_TYPE_I18N_KEYS[deviceType])}</Value>}
      {getKeywordNames(draft, allTags).map(({ name, isAi }) => (
        <Value key={name} isAi={isAi}>
          {name}
        </Value>
      ))}
    </div>
  )
}

function Value({ isAi, children }: Readonly<{ isAi: boolean; children: ReactNode }>) {
  const colors = isAi ? 'border-violet-500 bg-violet-50' : 'border-gray-200 bg-gray-50'
  return (
    <span
      data-testid="photo-value"
      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs ${colors}`}
    >
      {isAi && <AiMark />}
      {children}
    </span>
  )
}

/** 詳細カテゴリーの表示名。同じ名前のもの（牧場の Farm と Ranch など）は1つにまとめる（Spec#159） */
function getKeywordNames({ keywords, aiFilled }: PhotoDraft, allTags: KeywordTag[]) {
  const nameById = new Map(allTags.map((tag) => [tag.tagId, tag.displayName]))
  const isAiByName = new Map<string, boolean>()
  for (const { tagId, source, displayName } of keywords) {
    const name = nameById.get(tagId) ?? displayName
    if (name && !isAiByName.has(name)) isAiByName.set(name, aiFilled.keywords && source === 'ai')
  }
  return [...isAiByName].map(([name, isAi]) => ({ name: formatTagDisplayName(name), isAi }))
}
