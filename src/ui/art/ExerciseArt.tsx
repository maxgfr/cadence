import { lazy, Suspense } from 'react'
import { useT } from '../../app/i18n.tsx'
import { presetSlugOf } from '../../core/library/search.ts'
import type { Exercise } from '../../core/model/schemas.ts'
import type { PresetSlug } from '../../core/presets/catalog.ts'
import styles from './ExerciseArt.module.css'

const Drawing = lazy(() => import('./Drawing.tsx'))

export interface ExerciseArtProps {
  /** An exercise of the library, or a preset not added yet. */
  exercise: Pick<Exercise, 'id' | 'name' | 'photo'> | { slug: PresetSlug; name: string }
  /** A thumbnail beside the name (decoration), or the large illustration (named). */
  size: 'thumb' | 'large'
}

/** Whether an exercise is a preset, or has a preset's name. */
export const hasArt = (exercise: Pick<Exercise, 'id' | 'name'>): boolean => presetSlugOf(exercise) !== undefined

/** The athlete's photo takes priority over the preset's illustration. Nothing for an unknown exercise without one. */
export function ExerciseArt({ exercise, size }: ExerciseArtProps) {
  const t = useT()
  const className = size === 'thumb' ? styles.thumb : styles.large
  if ('photo' in exercise && exercise.photo) {
    return (
      <img
        className={`${className} ${styles.photo}`}
        src={exercise.photo}
        alt={size === 'large' ? t.forms.exercise.photoOf(exercise.name) : ''}
        loading="lazy"
        decoding="async"
      />
    )
  }
  const slug = 'slug' in exercise ? exercise.slug : presetSlugOf(exercise)
  if (!slug) return null
  return (
    <Suspense fallback={<span className={className} />}>
      <Drawing
        slug={slug}
        className={className}
        label={size === 'large' ? t.forms.exercise.illustrationOf(exercise.name) : undefined}
      />
    </Suspense>
  )
}
