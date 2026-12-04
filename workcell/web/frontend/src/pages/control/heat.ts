import type { Motor } from '@/api/motors'
import { stops, type ProtectionAction, type TemperatureLevel } from '@/api/protection'
import type { StateData } from '@/api/stream'

/** Where a heat bar starts, about room temperature, so a cool motor reads as an all but empty bar. */
export const ROOM_C = 20

export type HeatTone = 'good' | 'warn' | 'bad' | 'neutral'

/** A level as it falls on one sensor: the temperature it trips at there, and what it does. */
export interface HeatMark {
  at_c: number
  action: ProtectionAction
}

/** One of a motor's two temperatures, judged against the cutoff its drive states and the levels short of it. */
export interface HeatReading {
  /** What it reads, °C; `null` with no reading, as in the sim. */
  temp_c: number | null
  /** Where its drive lets go of the joint, °C; `null` where the drive has not said. */
  cutoff_c: number | null
  /** How far under the cutoff it reads; `null` without both. */
  headroom_c: number | null
  /** Each level where it trips on this sensor, the coolest first. */
  marks: HeatMark[]
  /** How many of the warnings it is at or past. */
  warnings: number
  /** The most severe action of the levels it is at or past; `null` under every one. */
  past: ProtectionAction | null
  /** How full its bar is, 0 to 1, from `ROOM_C` to the cutoff. */
  fill: number
  tone: HeatTone
}

/** One motor's row: both its temperatures, the less headroom of the two, and the worse tone. */
export interface HeatRow {
  motor: Motor
  winding: HeatReading
  driver: HeatReading
  headroom_c: number | null
  tone: HeatTone
}

const SEVERITY: ProtectionAction[] = ['warn', 'hold', 'park', 'disable']
const TONES: HeatTone[] = ['neutral', 'good', 'warn', 'bad']

function worse(a: HeatTone, b: HeatTone): HeatTone {
  return TONES.indexOf(a) >= TONES.indexOf(b) ? a : b
}

/**
 * One sensor judged as the page shows it: where each level trips on it, how many warnings it is past, and its tone,
 * red past a level that stops the arms or past the last of two or more warnings. The backend's own watch decides what
 * happens; this only draws it, so a motor cooling back through a level's clearing band reads under it here.
 */
export function heatReading(
  temp_c: number | null | undefined,
  cutoff_c: number | null | undefined,
  levels: TemperatureLevel[]
): HeatReading {
  const temp = temp_c ?? null
  const cutoff = cutoff_c ?? null
  const marks =
    cutoff === null
      ? []
      : levels
          .map((level) => ({ at_c: cutoff - level.below_cutoff_c, action: level.action }))
          .sort((a, b) => a.at_c - b.at_c)
  const reached = temp === null ? [] : marks.filter((mark) => temp >= mark.at_c)
  const warnings = reached.filter((mark) => mark.action === 'warn').length
  const total = marks.filter((mark) => mark.action === 'warn').length
  const past = reached.reduce<ProtectionAction | null>(
    (worst, mark) => (worst === null || SEVERITY.indexOf(mark.action) > SEVERITY.indexOf(worst) ? mark.action : worst),
    null
  )
  const tone: HeatTone =
    temp === null ? 'neutral' : stops(past) || (total > 1 && warnings >= total) ? 'bad' : warnings > 0 ? 'warn' : 'good'
  const fill =
    temp === null || cutoff === null || cutoff <= ROOM_C
      ? 0
      : Math.min(1, Math.max(0, (temp - ROOM_C) / (cutoff - ROOM_C)))
  return {
    temp_c: temp,
    cutoff_c: cutoff,
    headroom_c: temp === null || cutoff === null ? null : cutoff - temp,
    marks,
    warnings,
    past,
    fill,
    tone,
  }
}

/** Every motor's row, in actuator order; with no live reading, or in the sim, whose motors do not heat, each reads
 * nothing. */
export function heatRows(
  motors: Motor[],
  state: StateData | undefined,
  levels: TemperatureLevel[],
  sim: boolean
): HeatRow[] {
  const live = state !== undefined && !sim
  return motors.map((motor) => {
    const at = motor.actuator
    const winding = heatReading(
      live ? state.temp_rotor_c[at] : null,
      live ? state.temp_rotor_cutoff_c[at] : null,
      levels
    )
    const driver = heatReading(live ? state.temp_mos_c[at] : null, live ? state.temp_mos_cutoff_c?.[at] : null, levels)
    const headrooms = [winding.headroom_c, driver.headroom_c].filter((left): left is number => left !== null)
    return {
      motor,
      winding,
      driver,
      headroom_c: headrooms.length === 0 ? null : Math.min(...headrooms),
      tone: worse(winding.tone, driver.tone),
    }
  })
}

/** The row and sensor with the least headroom, the motor nearest letting go; `null` with nothing read. */
export function nearestCutoff(rows: HeatRow[]): { row: HeatRow; sensor: 'winding' | 'driver' } | null {
  let nearest: { row: HeatRow; sensor: 'winding' | 'driver'; left: number } | null = null
  for (const row of rows) {
    for (const sensor of ['winding', 'driver'] as const) {
      const left = row[sensor].headroom_c
      if (left !== null && (nearest === null || left < nearest.left)) nearest = { row, sensor, left }
    }
  }
  return nearest === null ? null : { row: nearest.row, sensor: nearest.sensor }
}

/** What a reading's chip says: the warning it is past, the action it is past, or OK. */
export function stateLabel(reading: HeatReading, warnings: number): string {
  if (reading.temp_c === null) return '—'
  if (reading.past !== null && reading.past !== 'warn') {
    return { hold: 'Freeze', park: 'Park', disable: 'Park and deactivate' }[reading.past]
  }
  if (reading.warnings > 0) return `Warning ${reading.warnings} of ${Math.max(warnings, reading.warnings)}`
  return 'OK'
}
