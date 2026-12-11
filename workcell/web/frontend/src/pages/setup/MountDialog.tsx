import { Check, Crosshair, Hand, TriangleAlert } from 'lucide-react'
import { Suspense, useState } from 'react'

import { call, client, type RobotStatus, type Schemas } from '@/api/client'
import { useHostLimits } from '@/api/robot'
import { OPENYAM_MOUNTS } from '@/api/workcell'
import { ErrorNote } from '@/components/ErrorNote'
import { Button } from '@/components/ui/Button'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { Spinner } from '@/components/ui/Spinner'
import { lazy } from '@/lib/lazy'
import { useAction } from '@/lib/useAction'
import { cn, shortJoints } from '@/lib/utils'
import { useZeroing } from '@/pages/settings/useZeroing'
import { Auto, Outcomes, Sweep } from '@/pages/settings/Zeroing'
import type { Outcome } from '@/pages/settings/zeroingSequence'
import type { Chosen } from '@/pages/mode/RobotEditor'
import { armLabel } from '@/pages/robot-info/data'

import { MOUNT_STEPS } from './assembly'
import { presetAs } from './presetAs'

const RobotPreview = lazy(() => import('./RobotPreview'))

type Mount = (typeof OPENYAM_MOUNTS)[number]
type Stage = 'pick' | 'prepare' | 'run' | 'done'
type Method = 'auto' | 'hand'

const METHODS: { id: Method; label: string; description: string }[] = [
  {
    id: 'auto',
    label: 'Automatic',
    description: 'Recommended. The arm stands up and turns its base into both stops by itself, about two minutes.',
  },
  {
    id: 'hand',
    label: 'By hand',
    description: 'Joint 1 goes limp: turn the base by hand to both of its stops.',
  },
]

/**
 * An OpenYAM's base orientation, as the robot `chosen` is built: both shown standing on the table, the one its motors
 * say marked, and either chosen. Choosing the other converts the arms to it: each arm's joint 1 zeroed again for that
 * build by the run that stands it up and turns its base, its motors' records stamped in the same commit, then the
 * workcell saved as it. Turning the plate is the operator's to do, before or after; the end says how it should stand.
 */
export function MountDialog({
  chosen,
  detected,
  robot,
  open,
  apply,
  onOpenChange,
  onConverted,
}: {
  chosen: Chosen
  detected: number | null
  robot: RobotStatus | undefined
  open: boolean
  apply: () => Promise<boolean>
  onOpenChange: (open: boolean) => void
  onConverted: () => void
}) {
  const current = OPENYAM_MOUNTS.find((mount) => mount.version === chosen.preset.mode.version)
  const [picked, setPicked] = useState<Mount | undefined>(current)
  const [stage, setStage] = useState<Stage>('pick')
  const [method, setMethod] = useState<Method>('auto')
  const [converted, setConverted] = useState<string[]>([])
  const [last, setLast] = useState<{ arm: string; result: Outcome[] } | null>(null)
  const { status, error, reload } = useZeroing()
  const action = useAction()
  const down = robot?.phase === 'down'
  const noHardware = useHostLimits().hardware
  const busy = action.pending !== null
  const run = status?.run ?? null
  const { mode, shape } = chosen.preset
  // Every arm the conversion moves, and one arm alone where only how it stands matters, drawn larger.
  const target = picked && presetAs(chosen.presets, mode.family, picked.version, mode.followers, shape.leaders)
  const oneArm = (version: number) => presetAs(chosen.presets, mode.family, version, 1, false)
  const shown = picked && oneArm(picked.version)
  const arms = chosen.preset.wire.robot.arms.map((arm) => arm.name)
  const next = arms.find((arm) => !converted.includes(arm))

  const close = (wanted: boolean) => {
    // A run holds an arm: it is ended from its own controls, never by closing over it.
    if (!wanted && run !== null) return
    onOpenChange(wanted)
    if (!wanted && stage === 'done') onConverted()
    if (!wanted) {
      setStage('pick')
      setConverted([])
      setLast(null)
    }
  }
  const post = (name: string, request: () => Promise<unknown>) =>
    action.run(name, async () => {
      await request()
      reload()
    })
  const begin = (arm: string) =>
    action.run(arm, async () => {
      // The arms are zeroed as the workcell has them, so the robot chosen is saved first.
      if (!(await apply())) throw new Error('your robot did not save, so its arms cannot be zeroed: see above')
      await call(
        client.POST('/api/v1/zeroing', {
          body: {
            arm,
            run: method === 'auto' ? 'auto' : 'sweep',
            joints: ['joint_1'],
            allow_missing: false,
            version: picked?.version ?? null,
          },
        })
      )
      reload()
    })
  const commit = () =>
    action.run('commit', async () => {
      const arm = status?.arm ?? ''
      const after: Schemas['ZeroingStatus'] = await call(
        client.POST('/api/v1/zeroing/commit', { body: { joint: null } })
      )
      setLast({ arm, result: after.result as Outcome[] })
      reload()
      // Stamped only where joint 1 was zeroed: anything else is this arm to run again.
      if (after.stamped == null) return
      const done = [...converted, arm]
      setConverted(done)
      if (picked && arms.every((name) => done.includes(name))) {
        await call(client.PUT('/api/v1/workcell/version', { body: { version: picked.version } }))
        setStage('done')
      }
    })

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={stage === 'pick' ? 'Base orientation' : `Convert to ${picked?.label.toLowerCase() ?? ''}`}
        description={
          stage === 'pick'
            ? 'Your choice: mount the base plate whichever way suits your table, then pick the one that matches it. The dark line is the table edge.'
            : undefined
        }
        className={stage === 'pick' ? 'max-w-4xl' : 'max-w-3xl'}
      >
        {stage === 'pick' && (
          <>
            <div role="radiogroup" aria-label="Base orientation" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {OPENYAM_MOUNTS.map((mount) => {
                const preset = oneArm(mount.version)
                return (
                  <button
                    key={mount.id}
                    type="button"
                    role="radio"
                    aria-checked={picked === mount}
                    onClick={() => setPicked(mount)}
                    className={cn(
                      'flex cursor-pointer flex-col gap-2 rounded-md border-2 p-2 text-left',
                      picked === mount ? 'border-ink bg-card' : 'border-surface bg-surface hover:border-line-strong'
                    )}
                  >
                    <Suspense fallback={<div className="h-56" />}>
                      {preset && (
                        <RobotPreview
                          name={preset.name}
                          wire={preset.wire}
                          above
                          className="pointer-events-none h-56"
                        />
                      )}
                    </Suspense>
                    <span className="flex flex-wrap items-center gap-2 px-2 pb-1">
                      <span className="font-semibold">{mount.label}</span>
                      {mount.version === detected && (
                        <span className="rounded-[5px] bg-ink px-1.5 py-0.5 text-[11px] font-semibold text-white">
                          Your motors say
                        </span>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
            {picked && (
              <p className="text-[15px] text-ink-2">
                {picked === current
                  ? `Your robot is set up ${picked.label.toLowerCase()}. ${MOUNT_STEPS[picked.id].body}`
                  : detected === null
                    ? 'Your arm’s motors do not record which way it was built. If it already stands this way and moves right, just use it. If not, convert it: joint 1 is zeroed again for this orientation, which moves the arm.'
                    : `Converting zeroes joint 1 of ${arms.length === 1 ? 'the arm' : 'each arm'} again for this orientation and records it in its motors, which moves the arm. Nothing else changes.`}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2.5">
              {picked === current ? (
                <Button variant="dark" onClick={() => close(false)}>
                  Done
                </Button>
              ) : (
                <>
                  {detected === null && picked && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        chosen.pickVersion(picked.version)
                        close(false)
                      }}
                    >
                      Mine already stands this way
                    </Button>
                  )}
                  <Button variant="dark" disabled={!picked} onClick={() => setStage('prepare')}>
                    Convert to this
                  </Button>
                </>
              )}
            </div>
          </>
        )}

        {stage === 'prepare' && target && picked && (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[3fr_2fr]">
              <Suspense fallback={<div className="h-80" />}>
                <RobotPreview name={target.name} wire={target.wire} motion className="h-80" />
              </Suspense>
              <div className="flex flex-col gap-3 text-[15px] leading-6">
                <p className="flex items-start gap-2 font-semibold">
                  <TriangleAlert className="mt-1 size-4 shrink-0 text-accent" />
                  The arm moves under power. Clear the shaded space before you start.
                </p>
                <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-ink-2">
                  <li>
                    Park {arms.length === 1 ? 'the arm' : 'each arm'} at rest, folded down as it sits switched off.
                  </li>
                  <li>
                    Clear the shaded column around its base, all the way up: it stands straight up, then turns its base
                    to both ends and back. Leave room beyond it too.
                  </li>
                  <li>Stay by it, and be careful while it moves.</li>
                  {arms.length > 1 && (
                    <li>The arms go one at a time; clear {arms.length === 2 ? 'both' : 'them all'} before starting.</li>
                  )}
                </ol>
              </div>
            </div>
            <div role="radiogroup" aria-label="How to zero joint 1" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {METHODS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={method === option.id}
                  onClick={() => setMethod(option.id)}
                  className={cn(
                    'flex cursor-pointer flex-col gap-1 rounded-md border-2 px-4 py-3 text-left',
                    method === option.id ? 'border-ink bg-card' : 'border-surface bg-surface hover:border-line-strong'
                  )}
                >
                  <span className="font-semibold">{option.label}</span>
                  <span className="text-[13px] text-muted">{option.description}</span>
                </button>
              ))}
            </div>
            {(noHardware !== null || !down) && (
              <p className="flex items-center gap-2 text-sm text-warn">
                <TriangleAlert className="size-4 shrink-0" />
                {noHardware ?? 'Deactivate the robot first: converting needs the arms’ buses.'}
              </p>
            )}
            <div className="flex justify-end gap-2.5">
              <Button variant="quiet" onClick={() => setStage('pick')}>
                Back
              </Button>
              <Button variant="dark" disabled={!down || noHardware !== null} onClick={() => setStage('run')}>
                The space is clear
              </Button>
            </div>
          </>
        )}

        {stage === 'run' && picked && (
          <>
            <ol className="flex flex-col divide-y divide-line rounded-md border border-line">
              {arms.map((arm) => (
                <li key={arm} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="flex-1 font-semibold">{armLabel(chosen.preset.wire, arm)}</span>
                  {converted.includes(arm) ? (
                    <span className="flex items-center gap-1.5 text-sm text-ok-ink">
                      <Check className="size-4" /> Converted
                    </span>
                  ) : arm === next && run === null ? (
                    <Button
                      variant="dark"
                      size="sm"
                      disabled={!down || busy || noHardware !== null}
                      onClick={() => void begin(arm)}
                    >
                      {action.pending === arm ? (
                        <Spinner className="size-4" />
                      ) : method === 'auto' ? (
                        <Crosshair className="size-4" />
                      ) : (
                        <Hand className="size-4" />
                      )}
                      {last?.arm === arm ? 'Try again' : method === 'auto' ? 'Connect' : 'Make joint 1 limp'}
                    </Button>
                  ) : (
                    <span className="text-sm text-muted">{arm === status?.arm ? 'Under way' : 'Waiting'}</span>
                  )}
                </li>
              ))}
            </ol>
            {run === 'auto' && status && (
              <Auto
                status={status}
                label={armLabel(chosen.preset.wire, status.arm ?? '')}
                wire={chosen.preset.wire}
                busy={busy}
                onStart={() => void post('start', () => call(client.POST('/api/v1/zeroing/start')))}
                onHold={() => void post('hold', () => call(client.POST('/api/v1/zeroing/hold')))}
                onCommit={() => void commit()}
                onAbort={() => void post('abort', () => call(client.DELETE('/api/v1/zeroing')))}
              />
            )}
            {run === 'sweep' && status && (
              <Sweep
                status={status}
                label={armLabel(chosen.preset.wire, status.arm ?? '')}
                busy={busy}
                pending={action.pending}
                onCommit={() => void commit()}
                onAbort={() => void post('abort', () => call(client.DELETE('/api/v1/zeroing')))}
              />
            )}
            {last && !converted.includes(last.arm) && run === null && (
              <Outcomes
                title={`Joint 1 of the ${armLabel(chosen.preset.wire, last.arm).toLowerCase()} was not zeroed: nothing was recorded`}
                outcomes={last.result}
              />
            )}
            {status?.error && (
              <p className="text-sm text-bad-ink">Reading the run stopped: {shortJoints(status.error)}</p>
            )}
          </>
        )}

        {stage === 'done' && picked && (
          <>
            <Suspense fallback={<div className="h-72" />}>
              {shown && <RobotPreview name={shown.name} wire={shown.wire} above className="h-72" />}
            </Suspense>
            <p className="text-[15px] leading-6">
              Joint 1 is zeroed for {picked.label.toLowerCase()} and your motors record it. Now make sure{' '}
              {arms.length === 1 ? 'the base plate stands' : 'each base plate stands'} as shown:{' '}
              {MOUNT_STEPS[picked.id].body}
            </p>
            <div className="flex justify-end">
              <Button variant="dark" onClick={() => close(false)}>
                Done
              </Button>
            </div>
          </>
        )}

        <ErrorNote error={action.error ?? error} />
      </DialogContent>
    </Dialog>
  )
}
