import { Plus, Trash2 } from 'lucide-react'
import { useCallback, type ReactNode } from 'react'

import { call, client } from '@/api/client'
import { ACTIONS, type ProtectionAction, type TemperatureLevel, type TorqueLevel } from '@/api/protection'
import { useEvents, type StreamEvent } from '@/api/stream'
import { ErrorNote } from '@/components/ErrorNote'
import { Button } from '@/components/ui/Button'
import { Card, CardLabel } from '@/components/ui/Card'
import { useAction } from '@/lib/useAction'

import { useLoaded } from '../robot-info/data'
import { NumberField } from './NumberField'

const loadProtection = () => call(client.GET('/api/v1/protection'))

const SELECT = 'h-11 rounded-sm border border-line-strong bg-card px-2 text-sm'
// What a level added starts as: a warning, well short of the limit.
const ADDED_TEMPERATURE: TemperatureLevel = { below_cutoff_c: 30, action: 'warn' }
const ADDED_TORQUE: TorqueLevel = { share: 0.8, for_s: 2, action: 'warn' }

/** A share of a full scale as the percent a field shows, without the float's tail. */
const percent = (share: number) => Math.round(share * 1000) / 10

/**
 * What happens as a motor nears what its drive lets go of the joint at, by heat and by load: for each, any number of
 * levels short of the limit and what reaching one does.
 */
export function MotorProtection() {
  const protection = useLoaded(loadProtection)
  const action = useAction()
  const { reload } = protection
  // Changed from another page or tab, the limits read here are read again.
  useEvents(
    useCallback(
      (event: StreamEvent) => {
        if (event.kind === 'settings') reload()
      },
      [reload]
    )
  )
  const limits = protection.value?.limits
  const shipped = protection.value?.shipped
  const patch = (body: Record<string, unknown>) =>
    action.run('protection', async () => {
      await call(client.PATCH('/api/v1/protection', { body }))
      reload()
    })
  const disabled = limits === undefined || action.pending !== null
  const temperature = limits?.temperature.levels ?? []
  const torque = limits?.torque.levels ?? []
  const setTemperature = (levels: TemperatureLevel[]) => void patch({ temperature: { levels } })
  const setTorque = (levels: TorqueLevel[]) => void patch({ torque: { levels } })

  return (
    <>
      <Card className="gap-3">
        <Heading
          label="Motor temperature"
          count={limits === undefined ? undefined : temperature.length}
          off="Off: nothing happens as a motor heats, until its drive lets go"
          short="short of each drive’s cutoff"
          resettable={!disabled && JSON.stringify(limits?.temperature) !== JSON.stringify(shipped?.temperature)}
          onReset={() => void patch({ temperature: null })}
        >
          A drive that overheats lets go of its joint, and the arm drops. Each drive states where that is, around 100 °C
          for the windings and 120 °C for its driver stage, and each level here trips a number of degrees short of it,
          on either sensor of any motor. Warnings are numbered as a motor reaches each one, so the shipped levels warn
          twice, then park the arms at rest before the drive would let go. The sim&rsquo;s motors do not heat.
        </Heading>
        <ul className="flex flex-col gap-2">
          {temperature.map((level, index) => (
            // Levels have no identity but their place: two may read alike while one is being edited.
            <Level
              key={index}
              index={index}
              action={level.action}
              disabled={disabled}
              onAction={(next) =>
                setTemperature(temperature.map((kept, at) => (at === index ? { ...kept, action: next } : kept)))
              }
              onRemove={() => setTemperature(temperature.filter((_, at) => at !== index))}
            >
              <NumberField
                label={`Temperature level ${index + 1}: degrees under the cutoff`}
                className="w-20"
                value={level.below_cutoff_c}
                disabled={disabled}
                onCommit={(below_cutoff_c) =>
                  setTemperature(temperature.map((kept, at) => (at === index ? { ...kept, below_cutoff_c } : kept)))
                }
              />
              <span className="text-muted">°C under the cutoff:</span>
            </Level>
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button size="sm" disabled={disabled} onClick={() => setTemperature([...temperature, ADDED_TEMPERATURE])}>
            <Plus className="size-4" />
            Add a level
          </Button>
          <label className="flex items-center gap-2 text-sm text-muted">
            A level clears once the motor is
            <NumberField
              label="Degrees under a temperature level before it clears"
              className="w-20"
              value={limits?.temperature.clear_c}
              disabled={disabled}
              onCommit={(clear_c) => void patch({ temperature: { clear_c } })}
            />
            °C under it
          </label>
        </div>
      </Card>
      <Card className="gap-3">
        <Heading
          label="Motor torque"
          count={limits === undefined ? undefined : torque.length}
          off="Off: nothing happens as a motor is overloaded, until its drive lets go"
          short="short of each motor’s full scale"
          resettable={!disabled && JSON.stringify(limits?.torque) !== JSON.stringify(shipped?.torque)}
          onReset={() => void patch({ torque: null })}
        >
          A motor near its peak torque for seconds is pushing on something or lifting more than it should, and a drive
          loaded for too long lets go of its joint. Each level here trips once a motor has pulled a share of its
          model&rsquo;s torque full scale, the 100% the 3D view tints by, for a time on end: a spike a motion asks for
          trips nothing. An arm&rsquo;s own weight is part of that share, most with the arm held straight out, so a
          level set under it trips on reach alone.
        </Heading>
        <ul className="flex flex-col gap-2">
          {torque.map((level, index) => (
            <Level
              key={index}
              index={index}
              action={level.action}
              disabled={disabled}
              onAction={(next) =>
                setTorque(torque.map((kept, at) => (at === index ? { ...kept, action: next } : kept)))
              }
              onRemove={() => setTorque(torque.filter((_, at) => at !== index))}
            >
              <NumberField
                label={`Torque level ${index + 1}: percent of the full scale`}
                className="w-20"
                value={percent(level.share)}
                disabled={disabled}
                onCommit={(shown) =>
                  setTorque(torque.map((kept, at) => (at === index ? { ...kept, share: shown / 100 } : kept)))
                }
              />
              <span className="text-muted">% of full scale for</span>
              <NumberField
                label={`Torque level ${index + 1}: seconds over it`}
                className="w-16"
                value={level.for_s}
                disabled={disabled}
                onCommit={(for_s) => setTorque(torque.map((kept, at) => (at === index ? { ...kept, for_s } : kept)))}
              />
              <span className="text-muted">s:</span>
            </Level>
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button size="sm" disabled={disabled} onClick={() => setTorque([...torque, ADDED_TORQUE])}>
            <Plus className="size-4" />
            Add a level
          </Button>
          <label className="flex items-center gap-2 text-sm text-muted">
            A level clears once the torque is
            <NumberField
              label="Percent of the full scale under a torque level before it clears"
              className="w-20"
              value={limits === undefined ? undefined : percent(limits.torque.clear_share)}
              disabled={disabled}
              onCommit={(shown) => void patch({ torque: { clear_share: shown / 100 } })}
            />
            % under it
          </label>
        </div>
        <ErrorNote error={protection.error ?? action.error} />
      </Card>
    </>
  )
}

/** A card's label, how many levels it has, what they are for, and the way back to the shipped ones. */
function Heading({
  label,
  count,
  off,
  short,
  resettable,
  onReset,
  children,
}: {
  label: string
  /** How many levels there are; not known until they are read. */
  count: number | undefined
  off: string
  short: string
  resettable: boolean
  onReset: () => void
  children: ReactNode
}) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div className="flex flex-col gap-1">
        <CardLabel>{label}</CardLabel>
        <span className="text-[17px] font-semibold">
          {count === undefined
            ? 'Not known: the levels have not been read'
            : count === 0
              ? off
              : `${count} ${count === 1 ? 'level' : 'levels'} ${short}`}
        </span>
        <p className="max-w-150 text-sm leading-5 text-muted">{children}</p>
      </div>
      <Button size="sm" disabled={!resettable} onClick={onReset}>
        Reset
      </Button>
    </div>
  )
}

/** One level: where it trips, as `children` edit it, then what it does and the way to remove it. */
function Level({
  index,
  action,
  disabled,
  onAction,
  onRemove,
  children,
}: {
  index: number
  action: ProtectionAction
  disabled: boolean
  onAction: (action: ProtectionAction) => void
  onRemove: () => void
  children: ReactNode
}) {
  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      {children}
      <select
        aria-label={`Level ${index + 1}: what it does`}
        className={SELECT}
        value={action}
        disabled={disabled}
        onChange={(event) => onAction(event.target.value as ProtectionAction)}
      >
        {ACTIONS.map((offered) => (
          <option key={offered.value} value={offered.value}>
            {offered.label}
          </option>
        ))}
      </select>
      <span className="min-w-0 flex-1 text-[13px] leading-5 text-muted">
        {ACTIONS.find((offered) => offered.value === action)?.help}
      </span>
      <button
        type="button"
        aria-label={`Remove level ${index + 1}`}
        title={`Remove level ${index + 1}`}
        disabled={disabled}
        className="flex size-11 cursor-pointer items-center justify-center rounded-sm text-muted hover:bg-surface hover:text-bad-ink disabled:cursor-not-allowed disabled:opacity-40"
        onClick={onRemove}
      >
        <Trash2 className="size-4" />
      </button>
    </li>
  )
}
