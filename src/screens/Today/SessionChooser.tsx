import { useData } from '../../app/data.tsx'
import { useT } from '../../app/i18n.tsx'
import { startOfWeek } from '../../core/model/dates.ts'
import {
  choosableDays,
  dayAt,
  isOptional,
  isSessionSet,
  nextDay,
  programsUnderWay,
  requiredBlocks,
} from '../../core/model/program.ts'
import type { Program, ProgramRef } from '../../core/model/schemas.ts'
import { latestFirst } from '../../core/presets/presets.ts'
import { DisciplineDot } from '../../ui/components/Discipline.tsx'
import { ListGroup, ListRow } from '../../ui/components/List.tsx'

/** Every session that can be started now, program by program: those under way first, then the latest edited. */
export function useChoosableSessions() {
  const data = useData()
  const underWay = programsUnderWay(data.programs, data.sessions, startOfWeek(data.today, data.settings.weekStart)).map(
    (t) => t.program,
  )
  const others = data.programs.filter((p) => !underWay.includes(p)).sort(latestFirst)
  return [...underWay, ...others]
    .map((program) => ({
      program,
      refs: choosableDays(program, data.sessions, startOfWeek(data.today, data.settings.weekStart)),
      // The next day only means something once a program is under way.
      next: underWay.includes(program) ? nextDay(program, data.sessions) : undefined,
    }))
    .filter((g) => g.refs.length > 0)
}

export const sameRef = (a: ProgramRef | undefined, b: ProgramRef) =>
  a !== undefined && a.programId === b.programId && a.week === b.week && a.day === b.day

/** The sessions of every program, to start any of them (or come back to one in progress). */
export function SessionList({
  isRunning,
  onPick,
}: {
  isRunning: (ref: ProgramRef) => boolean
  onPick: (program: Program, ref: ProgramRef) => void
}) {
  const groups = useChoosableSessions()
  const t = useT()
  return groups.map(({ program, refs, next }) => (
    <ListGroup key={program.id} title={program.name}>
      {refs.map((ref) => {
        const day = dayAt(program, ref)
        if (!day) return null
        return (
          <ListRow
            key={day.id}
            leading={<DisciplineDot disciplineId={day.disciplineId} />}
            title={day.name}
            subtitle={[
              isSessionSet(program) ? '' : (program.weeks[ref.week]?.name ?? t.today.week(ref.week + 1)),
              t.today.exercises(requiredBlocks(day).length),
              day.blocks.some(isOptional) ? t.today.optional(day.blocks.filter(isOptional).length) : '',
              isRunning(ref) ? t.today.inProgressLower : sameRef(next, ref) ? t.today.nextUp : '',
            ]
              .filter(Boolean)
              .join(' · ')}
            onClick={() => onPick(program, ref)}
            chevron
          />
        )
      })}
    </ListGroup>
  ))
}
