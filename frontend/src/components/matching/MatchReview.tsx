import { useId } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isSureMatch, type PhotoMatching } from '../../hooks/usePhotoMatching'
import type { PhotoDraft } from '../../utils/photoDraft'
import { Button } from '../ui/button'
import { MatchCard } from './MatchCard'

interface MatchReviewProps {
  matching: PhotoMatching
  onEdit: (id: string) => void
  onReselectClock: () => void
}

/** Spec#165（3.6）: 推定した撮影場所を確かめる一覧。あまり確かでない写真を先に出す */
export function MatchReview({ matching, onEdit, onReselectClock }: Readonly<MatchReviewProps>) {
  const { t } = useTranslation()
  const sure = matching.pending.filter(isSureMatch)
  const unsure = matching.pending.filter((draft) => !isSureMatch(draft))

  const renderCard = (draft: PhotoDraft) => (
    <MatchCard
      key={draft.id}
      draft={draft}
      onEdit={() => onEdit(draft.id)}
      onRemove={() => matching.removeOne(draft.id)}
      onConfirm={isSureMatch(draft) ? undefined : () => matching.confirmOne(draft.id)}
    />
  )
  return (
    <div className="space-y-6">
      {unsure.length > 0 && (
        <Section title={t('photoMatch.review.needsCheck', { count: unsure.length })}>{unsure.map(renderCard)}</Section>
      )}
      {sure.length > 0 && (
        <Section title={t('photoMatch.review.estimated', { count: sure.length })}>{sure.map(renderCard)}</Section>
      )}
      {matching.clockChoices.length > 0 && (
        <Button variant="outline" className="w-full" onClick={onReselectClock}>
          {t('photoMatch.review.reselectClock')}
        </Button>
      )}
    </div>
  )
}

function Section({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="space-y-3">
      <h3 id={titleId} className="font-medium">{title}</h3>
      <ul className="space-y-3">{children}</ul>
    </section>
  )
}
