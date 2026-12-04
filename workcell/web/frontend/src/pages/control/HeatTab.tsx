import { Thermometer } from 'lucide-react'
import { useCallback } from 'react'
import { Link } from 'react-router'

import { call, client } from '@/api/client'
import { armsOf } from '@/api/motors'
import { ACTIONS, stops, type TemperatureLevel } from '@/api/protection'
import { useEvents, type StreamEvent } from '@/api/stream'
import { ErrorNote } from '@/components/ErrorNote'
import { Card, CardLabel } from '@/components/ui/Card'
import { cn } from '@/lib/utils'

import { armLabel, useLoaded } from '../robot-info/data'
import { jointLabel, type Glance } from './glance'
import { heatRows, nearestCutoff, ROOM_C, stateLabel, type HeatReading, type HeatTone } from './heat'

const loadProtection = () => call(client.GET('/api/v1/protection'))

const FILL: Record<HeatTone, string> = {
  good: 'bg-ok',
  warn: 'bg-warn-dot',
  bad: 'bg-bad',
  neutral: 'bg-off',
}
const CHIP: Record<HeatTone, string> = {
  good: 'bg-ok-bg text-ok-ink',
  warn: 'bg-warn-bg text-warn',
  bad: 'bg-bad text-white',
  neutral: 'bg-surface text-muted',
}
const FRAME: Record<HeatTone, string> = {
  good: 'border-ok-line bg-ok-bg',
  warn: 'border-warn bg-warn-bg',
  bad: 'border-bad bg-bad-bg',
  neutral: 'border-line bg-surface',
}
const SENSORS = { winding: 'windings', driver: 'driver stage' } as const

/**
 * Heat: every motor's two temperatures, its windings and its driver stage, live, each on a bar from room temperature to
 * where its drive lets go of the joint, marked where each motor protection level trips; and above them what motor
 * protection makes of the motors now, the warnings it has given and whether it stopped the arms.
 */
export function HeatTab({ glance }: { glance: Glance }) {
  const { robot, state, motors, saved, sim } = glance
  const protection = useLoaded(loadProtection)
  const { reload } = protection
  useEvents(
    useCallback(
      (event: StreamEvent) => {
        if (event.kind === 'settings') reload()
      },
      [reload]
    )
  )
  const levels: TemperatureLevel[] = protection.value?.limits.temperature.levels ?? []
  const warnings = levels.filter((level) => level.action === 'warn').length
  const rows = heatRows(motors, robot?.phase === 'down' ? undefined : state, levels, sim === true)
  const unwatched = new Map((robot?.protection.unwatched ?? []).map((motor) => [motor.actuator, motor]))

  return (
    <div className="flex flex-col gap-3">
      <Summary glance={glance} rows={rows} warnings={warnings} />
      <Levels levels={levels} />
      {armsOf(motors).map((arm) => (
        <Card key={arm} className="gap-2 p-4">
          <CardLabel>{armLabel(saved, arm)}</CardLabel>
          {/* A table from a tablet's width up; narrower, each motor stacks, its sensors one bar to a line. */}
          <div className="flex flex-col text-sm md:grid md:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)_5.5rem_9rem] md:items-center md:gap-x-4 md:gap-y-2">
            <span className="hidden text-[12px] font-semibold text-muted md:block">Joint</span>
            <span className="hidden text-[12px] font-semibold text-muted md:block">Windings</span>
            <span className="hidden text-[12px] font-semibold text-muted md:block">Driver stage</span>
            <span className="hidden text-right text-[12px] font-semibold text-muted md:block">Headroom</span>
            <span className="hidden text-[12px] font-semibold text-muted md:block">State</span>
            {rows
              .filter((row) => row.motor.arm === arm)
              .map((row) => {
                const blind = unwatched.get(row.motor.actuator)
                const worst = row.winding.tone === row.tone ? row.winding : row.driver
                const chip = (
                  <span
                    title={blind === undefined ? undefined : 'No level protects this motor: see the notice'}
                    className={cn(
                      'justify-self-start rounded-full px-2.5 py-0.5 text-[12px] font-semibold whitespace-nowrap',
                      CHIP[blind === undefined ? row.tone : 'bad']
                    )}
                  >
                    {blind === undefined ? stateLabel(worst, warnings) : 'Not watched'}
                  </span>
                )
                const headroom = row.headroom_c === null ? '—' : `${Math.round(row.headroom_c)} °C`
                return (
                  <div
                    key={row.motor.actuator}
                    className="flex flex-col gap-1.5 border-t border-line py-2.5 first-of-type:border-t-0 md:contents"
                  >
                    <div className="flex items-center justify-between gap-2 md:contents">
                      <span className="font-semibold">{jointLabel(row.motor.joint)}</span>
                      <span className="flex items-center gap-2 md:hidden">
                        <span className="font-mono text-[13px] text-muted">{headroom} left</span>
                        {chip}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 md:contents">
                      <span className="w-24 shrink-0 text-[12px] text-muted md:hidden">Windings</span>
                      <Bar
                        reading={row.winding}
                        label={`${armLabel(saved, arm)} ${jointLabel(row.motor.joint)} windings`}
                      />
                    </div>
                    <div className="flex items-center gap-2 md:contents">
                      <span className="w-24 shrink-0 text-[12px] text-muted md:hidden">Driver stage</span>
                      <Bar
                        reading={row.driver}
                        label={`${armLabel(saved, arm)} ${jointLabel(row.motor.joint)} driver stage`}
                      />
                    </div>
                    <span className="hidden text-right font-mono text-[13px] md:block">{headroom}</span>
                    <span className="hidden md:block">{chip}</span>
                  </div>
                )
              })}
          </div>
        </Card>
      ))}
      <ErrorNote error={protection.error} />
    </div>
  )
}

/** What motor protection makes of the motors now, in a line, and the motor nearest its cutoff. */
function Summary({ glance, rows, warnings }: { glance: Glance; rows: ReturnType<typeof heatRows>; warnings: number }) {
  const { robot, saved, sim } = glance
  const held = robot?.protection
  const action = held?.action ?? null
  const warning = held?.warning ?? null
  const nearest = nearestCutoff(rows)
  let tone: HeatTone
  let headline: string
  let detail: string | null = null
  if (robot === undefined || robot.phase === 'down') {
    tone = 'neutral'
    headline = 'Not reading: Activate the robot to watch its motors heat'
  } else if (action !== null && stops(action)) {
    tone = 'bad'
    headline = `Stopped by motor protection, ${ACTIONS.find((offered) => offered.value === action)?.label.toLowerCase()}`
    detail = `${held?.why ?? 'a motor is over a level'}. Nothing new can drive the arms until it cools under the level.`
  } else if (action === 'warn' && warning !== null) {
    const of = Math.max(held?.warnings ?? 0, warning)
    tone = warning >= of && of > 1 ? 'bad' : 'warn'
    headline = `Heat warning ${warning} of ${of}`
    detail = `${held?.why ?? 'a motor is heating'}${held?.then ? `. If it heats on: ${held.then}` : ''}.`
  } else if (action === 'warn') {
    tone = 'warn'
    headline = 'Motor protection warns'
    detail = held?.why ?? null
  } else if (sim === true) {
    tone = 'neutral'
    headline = 'The sim’s motors report no temperature'
    detail = 'On the real arms every motor reads here live; the warnings and the park work the same.'
  } else if (nearest === null) {
    tone = 'neutral'
    headline = 'No motor reports a temperature yet'
  } else {
    const reading = nearest.row[nearest.sensor]
    tone = 'good'
    headline = 'Every motor is under every level'
    detail =
      `Nearest its cutoff: ${armLabel(saved, nearest.row.motor.arm)} ${jointLabel(nearest.row.motor.joint)}’s ` +
      `${SENSORS[nearest.sensor]} at ${reading.temp_c} °C, ${Math.round(reading.headroom_c ?? 0)} °C under ` +
      `${reading.cutoff_c} °C.`
  }
  return (
    <div className={cn('flex items-start gap-3 rounded-lg border p-4', FRAME[tone])}>
      <Thermometer className={cn('mt-0.5 size-5 shrink-0', tone === 'bad' ? 'text-bad-ink' : 'text-muted')} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span
          className={cn('text-[17px] font-semibold', tone === 'bad' && 'text-bad-ink', tone === 'warn' && 'text-warn')}
        >
          {headline}
        </span>
        {detail && <span className="text-sm text-muted">{detail}</span>}
        {warnings > 0 && action === null && robot?.phase !== 'down' && sim !== true && (
          <span className="text-sm text-muted">
            {warnings === 1 ? 'One warning' : `${warnings} warnings`} come before the arms stop.
          </span>
        )}
      </div>
    </div>
  )
}

/** The temperature levels in force, coolest first, each as a mark on the bars, and the way to change them. */
function Levels({ levels }: { levels: TemperatureLevel[] }) {
  const ordered = [...levels].sort((a, b) => b.below_cutoff_c - a.below_cutoff_c)
  const names = ordered.map((level, index) =>
    level.action === 'warn'
      ? `Warning ${ordered.slice(0, index + 1).filter((before) => before.action === 'warn').length}`
      : ACTIONS.find((offered) => offered.value === level.action)?.label
  )
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 text-[13px] text-muted">
      <span>Levels, under each drive’s own cutoff:</span>
      {ordered.length === 0 && <span className="font-semibold text-bad-ink">none: nothing watches the heat</span>}
      {ordered.map((level, index) => (
        <span
          key={index}
          className={cn('rounded-full px-2.5 py-0.5 font-semibold', CHIP[level.action === 'warn' ? 'warn' : 'bad'])}
        >
          {names[index]} · {level.below_cutoff_c} °C under
        </span>
      ))}
      <Link to="/settings?tab=safety" className="ml-auto font-semibold text-ink underline underline-offset-2">
        Change the levels
      </Link>
    </div>
  )
}

/** One sensor's bar from room temperature to its cutoff, ticked where each level trips, with what it reads. */
function Bar({ reading, label }: { reading: HeatReading; label: string }) {
  const span = reading.cutoff_c === null ? null : reading.cutoff_c - ROOM_C
  const said =
    reading.temp_c === null
      ? 'no reading'
      : `${reading.temp_c} °C${reading.cutoff_c === null ? ', cutoff not stated' : ` of ${reading.cutoff_c} °C`}`
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2" aria-label={`${label}: ${said}`}>
      <div className="relative h-2.5 min-w-12 flex-1 rounded-full bg-surface">
        <div
          className={cn('absolute inset-y-0 left-0 rounded-full', FILL[reading.tone])}
          style={{ width: `${reading.fill * 100}%` }}
        />
        {span !== null &&
          span > 0 &&
          reading.marks.map((mark) => (
            <span
              key={`${mark.action}-${mark.at_c}`}
              title={`${ACTIONS.find((offered) => offered.value === mark.action)?.label} at ${mark.at_c} °C`}
              className={cn(
                'absolute -top-1 h-4.5 w-0.5 rounded-full',
                mark.action === 'warn' ? 'bg-warn' : 'bg-bad-ink'
              )}
              style={{ left: `${Math.min(100, Math.max(0, ((mark.at_c - ROOM_C) / span) * 100))}%` }}
            />
          ))}
      </div>
      <span className="w-14 shrink-0 text-right font-mono text-[13px]">
        {reading.temp_c === null ? '—' : `${reading.temp_c} °C`}
      </span>
    </div>
  )
}
