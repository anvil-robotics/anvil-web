import { describe, expect, it } from 'vitest'

import type { TemperatureLevel } from '@/api/protection'
import type { StateData } from '@/api/stream'

import { heatReading, heatRows, nearestCutoff, stateLabel } from './heat'

// The shipped levels: two warnings, then the arms parked.
const LEVELS: TemperatureLevel[] = [
  { below_cutoff_c: 20, action: 'park' },
  { below_cutoff_c: 30, action: 'warn' },
  { below_cutoff_c: 25, action: 'warn' },
]

const state = (fields: Partial<StateData>) => ({ ...fields }) as unknown as StateData

describe('heat', () => {
  it('marks where each level trips on a sensor, coolest first, and counts the warnings it is past', () => {
    const cool = heatReading(60, 100, LEVELS)
    expect(cool.marks).toEqual([
      { at_c: 70, action: 'warn' },
      { at_c: 75, action: 'warn' },
      { at_c: 80, action: 'park' },
    ])
    expect([cool.warnings, cool.past, cool.tone, cool.headroom_c, cool.fill]).toEqual([0, null, 'good', 40, 0.5])
    expect(stateLabel(cool, 2)).toBe('OK')

    const first = heatReading(71, 100, LEVELS)
    expect([first.warnings, first.past, first.tone, stateLabel(first, 2)]).toEqual([
      1,
      'warn',
      'warn',
      'Warning 1 of 2',
    ])
    const second = heatReading(76, 100, LEVELS)
    expect([second.warnings, second.tone, stateLabel(second, 2)]).toEqual([2, 'bad', 'Warning 2 of 2'])
    const parked = heatReading(81, 100, LEVELS)
    expect([parked.past, parked.tone, stateLabel(parked, 2)]).toEqual(['park', 'bad', 'Park'])
  })

  it('reads nothing without a temperature, and draws no marks against a cutoff the drive has not stated', () => {
    const none = heatReading(null, 100, LEVELS)
    expect([none.tone, none.headroom_c, none.fill, stateLabel(none, 2)]).toEqual(['neutral', null, 0, '—'])
    const unstated = heatReading(50, null, LEVELS)
    expect([unstated.marks, unstated.headroom_c, unstated.tone]).toEqual([[], null, 'good'])
  })

  it('judges each motor by both sensors, the worse one and the least headroom, and reads nothing in the sim', () => {
    const motors = [
      { actuator: 0, arm: 'left', joint: 'joint_1' },
      { actuator: 1, arm: 'leader_left', joint: 'joint_1' },
    ]
    const live = state({
      temp_rotor_c: [72, 40],
      temp_rotor_cutoff_c: [100, 100],
      temp_mos_c: [60, 105],
      temp_mos_cutoff_c: [120, 120],
    })
    const [follower, leader] = heatRows(motors, live, LEVELS, false)
    expect([follower?.tone, follower?.headroom_c]).toEqual(['warn', 28])
    // The leader's windings are cool, its driver stage past the park level, 20 under its 120 C cutoff.
    expect([leader?.tone, leader?.headroom_c, leader?.driver.past]).toEqual(['bad', 15, 'park'])
    expect(nearestCutoff([follower!, leader!])).toEqual({ row: leader, sensor: 'driver' })

    const inSim = heatRows(motors, live, LEVELS, true)
    expect(inSim.map((row) => [row.tone, row.headroom_c])).toEqual([
      ['neutral', null],
      ['neutral', null],
    ])
    expect(nearestCutoff(inSim)).toBeNull()
  })
})
