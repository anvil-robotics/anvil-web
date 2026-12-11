import { Check, CircleAlert } from 'lucide-react'
import { Suspense } from 'react'
import { Link } from 'react-router'

import { isProblem, summarize } from '@/api/findings'
import { ErrorNote } from '@/components/ErrorNote'
import { Button } from '@/components/ui/Button'
import { lazy } from '@/lib/lazy'
import { cn } from '@/lib/utils'

import { CanReading } from './CanReading'
import { armsAlive, lifeLine } from './armsAlive'
import type { ModeChoice } from './useModeChoice'

const SilentScene = lazy(() => import('./SilentScene'))

/**
 * Each arm of the chosen mode alive or not, by its hardware check, said gently: which motors did not answer, drawn red on
 * the robot, and any other problem, gathered into a few lines. `perArm` says each arm's line too, where nothing beside
 * the arms says it already. `guideLink` offers the setup guide when something is missing.
 */
export function ProofOfLife({
  choice,
  robotDown,
  guideLink,
  perArm,
}: {
  choice: ModeChoice
  robotDown: boolean
  guideLink: boolean
  perArm: boolean
}) {
  const { preset, held, checking, result, recheck, sim } = choice
  if (sim) return null
  // An active robot holds its buses: the editor says so, with the way to deactivate it.
  if (!robotDown || held || !preset) return null
  if (checking || result === undefined) return perArm ? <CanReading /> : null
  if ('refused' in result) {
    return (
      <div className="flex flex-col gap-2">
        <ErrorNote error={result.refused} />
        <Button variant="quiet" size="sm" className="self-start" onClick={recheck}>
          Check again
        </Button>
      </div>
    )
  }
  const wire = preset.wire
  const lives = armsAlive(wire, result.report.findings)
  const silent = lives.flatMap((life) => life.silent.map((joint) => ({ arm: life.arm, joint })))
  // A problem the lines above say already, a motor or a whole arm that did not answer, is not said twice.
  const said = (arm: string | null, joint: string | null) =>
    lives.some(
      (life) =>
        life.arm === arm && (joint === null ? life.silent.length === life.motors.length : life.silent.includes(joint))
    )
  const problems = summarize(
    result.report.findings.filter((finding) => isProblem(finding.severity) && !said(finding.arm, finding.joint))
  )
  const wrong = silent.length > 0 || problems.length > 0
  if (!wrong && !perArm) return null
  const lines = [
    ...(perArm ? lives.map((life) => ({ ok: life.silent.length === 0, text: lifeLine(wire, life) })) : []),
    ...problems.map((text) => ({ ok: false, text })),
  ]
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-muted">{wrong ? 'Missing on the robot' : 'Arms'}</h3>
        {wrong && (
          <Button variant="ghost" size="sm" onClick={recheck}>
            Check again
          </Button>
        )}
      </div>
      {lines.length > 0 && (
        <div className="flex flex-col divide-y divide-line rounded-md border border-line">
          {lines.map((line) => (
            <Line key={line.text} ok={line.ok} text={line.text} />
          ))}
        </div>
      )}
      {silent.length > 0 && (
        <Suspense fallback={<div className="h-72 rounded-md border border-line" />}>
          <SilentScene name={preset.name} wire={wire} silent={silent} />
        </Suspense>
      )}
      {wrong && (
        <p className="text-[13px] text-muted">
          Red on the robot didn&apos;t answer. You can carry on without it and plug it in later.
        </p>
      )}
      {wrong && guideLink && (
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-sm">The setup guide walks through connecting what this robot needs.</span>
          <Button variant="quiet" size="sm" asChild>
            <Link to="/setup">Open setup guide</Link>
          </Button>
        </div>
      )}
    </section>
  )
}

/** One line, green, or amber for something to look at. */
function Line({ ok, text }: { ok: boolean; text: string }) {
  return (
    <div className="flex items-start gap-2.5 px-4 py-2.5 text-[15px]">
      <span
        className={cn(
          'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-white',
          ok ? 'bg-ok' : 'bg-warn'
        )}
      >
        {ok ? <Check className="size-3.5" /> : <CircleAlert className="size-3.5" />}
      </span>
      <span>{text}</span>
    </div>
  )
}
