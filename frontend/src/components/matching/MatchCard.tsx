import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { isTooFarFromOrigin, type PhotoDraft } from '../../utils/photoDraft'
import { PhotoDraftThumbnail } from '../PhotoDraftThumbnail'
import { Button } from '../ui/button'
import { EstimatedPlaceMap } from './EstimatedPlaceMap'

interface MatchCardProps {
  draft: PhotoDraft
  onEdit: () => void
  onRemove: () => void
  /** 1枚ずつ確定する写真だけに渡す */
  onConfirm?: () => void
}

/** Spec#165（3.6）: 推定した撮影場所を確かめる、写真1枚分のカード */
export function MatchCard({ draft, onEdit, onRemove, onConfirm }: Readonly<MatchCardProps>) {
  const { t } = useTranslation()
  const isTooFar = isTooFarFromOrigin(draft)
  return (
    <li className="space-y-3 rounded-lg border border-gray-200 p-3" data-testid="match-card">
      <div className="flex gap-3">
        <PhotoDraftThumbnail draft={draft} />
        <div className="min-w-0 flex-1">{draft.position && <EstimatedPlaceMap position={draft.position} />}</div>
        <Button
          variant="ghost"
          size="icon"
          className="-mr-2 -mt-2 shrink-0"
          aria-label={t('photoBatch.removePhoto')}
          onClick={onRemove}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      {isTooFar && <p className="text-sm text-red-600">{t('photoMatch.tooFar')}</p>}
      <div className="flex gap-2">
        <Button variant="outline" size="sm" className="flex-1" onClick={onEdit}>
          {t('photoMatch.review.edit')}
        </Button>
        {onConfirm && (
          <Button size="sm" className="flex-1" onClick={onConfirm} disabled={isTooFar}>
            {t('photoMatch.review.confirm')}
          </Button>
        )}
      </div>
    </li>
  )
}
