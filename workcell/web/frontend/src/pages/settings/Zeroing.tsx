import { Check, Crosshair, Hand, Pause, Play, RotateCcw, Square, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { call, client, errorText, type Schemas } from '@/api/client'
import { useHostLimits, useRobot } from '@/api/robot'
import type { WorkcellWire } from '@/api/workcell'
import { Clip, type ClipKind } from '@/components/Clip'
import { ErrorNote } from '@/components/ErrorNote'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Dialog, DialogClose, DialogContent } from '@/components/ui/Dialog'
import { Spinner } from '@/components/ui/Spinner'
import { Switch } from '@/components/ui/Switch'
import { useHealth } from '@/health/context'
import { useAction } from '@/lib/useAction'
import { cn, shortJoints } from '@/lib/utils'
import { jointLabel } from '@/pages/control/glance'
import { armLabel, useLoaded } from '@/pages/robot-info/data'

import { useZeroing } from './useZeroing'
import { afterSaved, outcomeOf, stoppedFor, turnOf, waitingIn, type Outcome, type Sequence } from './zeroingSequence'

type Status = Schemas['ZeroingStatus']
type Method = 'auto' | 'sweep' | 'pose'

const METHODS: { id: Method; clip: ClipKind; title: string; about: string; recommended?: boolean }[] = [
  {
    id: 'auto',
    clip: 'zero-auto',
    title: 'Automatic',
    about: 'The arm finds its own stops. About 4 minutes, hands off.',
    recommended: true,
  },
  { id: 'sweep', clip: 'zero-sweep', title: 'By hand', about: 'You move each joint to both its stops.' },
  { id: 'pose', clip: 'zero-pose', title: 'Pose it', about: 'Hold the arm straight, as shown, and save that as zero.' },
]

interface Readiness {
  coverage_percent: number
  error_deg: number
  blocker: { blocker: 'short_sweep' | 'over_sweep' | 'too_far'; value: number } | null
}

interface SweptJoint {
  joint: string
  reading: {
    ok?: { current_deg: number; min_deg: number | null; max_deg: number | null; readiness: Readiness | null }
    error?: string
  }
}

interface AutoProgress {
  phase: 'ready' | 'running' | 'finished' | 'held' | 'released'
  why?: string
  step: number
  steps: number
  parked: { joint: string; deg: number }[]
  found: { joint: string; end: string; stop_deg: number; zero_deg: number }[]
}

/** What still stands between a swept joint and its zero, in a few words. */
function sweepNote(readiness: Readiness | null): string {
  if (readiness === null) return 'Move it'
  const { blocker } = readiness
  if (blocker === null) return 'Ready'
  if (blocker.blocker === 'short_sweep') return 'Reach both stops'
  if (blocker.blocker === 'over_sweep') return 'Swept past its range: check its limits'
  return `${blocker.value.toFixed(0)}° from zero: bring it back`
}

/** `names` as a sentence lists them: "a", "a and b", "a, b and c". */
function listed(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * Zeroing an arm of the saved workcell, or every arm of it one after the other, in three steps: which arm, which way,
 * then the run itself, each way shown by a clip of the robot doing it. The runs are the library's and the backend holds
 * them, one arm at a time; this starts one, shows how it goes, and saves the zero or lets it go, and for every arm it
 * runs them in turn: an automatic run saves each arm's zero and starts the next by itself, so the one start the
 * operator confirmed covers them all, and a hand sweep makes the next arm limp as the one before is saved. Putting the
 * factory zero back, and the options a run rarely needs, sit under More.
 */
export function Zeroing() {
  const robot = useRobot()
  const noHardware = useHostLimits().hardware
  const { glance } = useHealth()
  const wire = glance.saved
  const { status, error, reload } = useZeroing()
  const action = useAction()
  const arms = wire?.robot.arms ?? []
  const [chosenArm, setArm] = useState<string | null>(null)
  // Every arm of the workcell, one after the other, rather than the one chosen.
  const [every, setEvery] = useState(false)
  const several = every && arms.length > 1
  const arm = chosenArm ?? arms[0]?.name ?? ''
  const targets = useMemo(
    () => (several ? (wire?.robot.arms ?? []).map((option) => option.name) : [arm]),
    [wire, several, arm]
  )
  const [chosenMethod, setMethod] = useState<Method | null>(null)
  // The automatic run is the library's for some arms only: offered where it has a plan for each arm to zero.
  const loadUnplanned = useCallback(
    () =>
      Promise.all(
        targets.map((name) => {
          const description = wire?.robot.arms.find((option) => option.name === name)?.description
          const variant = description ? `${description.family}/v${description.version}` : ''
          return call(client.GET('/api/v1/zeroing/plan', { params: { query: { variant } } })).then(
            () => [],
            () => [name]
          )
        })
      ).then((unplanned) => unplanned.flat()),
    [wire, targets]
  )
  const unplanned = useLoaded(wire ? loadUnplanned : null).value ?? []
  const autoRefused = unplanned.length > 0
  const method =
    chosenMethod === null || (chosenMethod === 'auto' && autoRefused) ? (autoRefused ? 'sweep' : 'auto') : chosenMethod
  const [joints, setJoints] = useState('')
  const [allowMissing, setAllowMissing] = useState(false)
  const [results, setResults] = useState<{ title: string; outcomes: Outcome[] } | null>(null)
  // Every arm being zeroed one after the other, and how far that got: none for one arm on its own.
  const [sequence, setSequence] = useState<Sequence | null>(null)
  const [confirming, setConfirming] = useState<'pose' | 'restore' | 'start' | null>(null)

  const run = status?.run ?? null
  const busy = action.pending !== null
  const down = robot?.phase === 'down'
  // The automatic run moves an arm as if it stood upright, and the backend refuses it for a unit that does not.
  const mounts = (wire?.robot.mounts ?? []) as { roll_rad: number; pitch_rad: number }[]
  const tilted = mounts.some((mount) => mount.roll_rad !== 0 || mount.pitch_rad !== 0)
  const first = targets[0] ?? arm
  const firstLabel = armLabel(wire, first)
  const labels = targets.map((name) => armLabel(wire, name))
  const everyLabel = arms.length === 2 ? 'Both arms' : `All ${arms.length} arms`
  const label = several ? everyLabel : firstLabel
  const whose = `${label.toLowerCase()}'${several ? '' : 's'}`
  const why =
    noHardware ??
    (!down
      ? 'Deactivate the robot first: zeroing needs the arm to itself.'
      : method === 'auto' && tilted
        ? 'This unit is mounted tilted, and the automatic run needs it upright: zero it by hand.'
        : null)
  const at = sequence === null ? null : turnOf(sequence)
  // The run under way is the sequence's, of the arm it is at, rather than one begun apart from it.
  const turn = sequence !== null && at !== null && run === sequence.way && status?.arm === at ? sequence : null
  const waiting = turn === null ? [] : waitingIn(turn).map((name) => armLabel(wire, name))
  const autoPhase = run === 'auto' ? ((status?.progress as AutoProgress | null)?.phase ?? 'ready') : null
  // An automatic run the operator started for every arm has finished one, whose zero is saved without a click.
  const finished = turn?.way === 'auto' && turn.started && autoPhase === 'finished'
  // One arm's zero being saved and the next got going, which the run card stays up through.
  const saving = sequence !== null && (finished || action.pending === 'commit')
  const halted = autoPhase === 'held' || autoPhase === 'released' || Boolean(status?.error)

  const post = (name: string, request: () => Promise<unknown>) =>
    action.run(name, async () => {
      setResults(null)
      await request()
      void reload()
    })
  const zeroInPlace = (kind: 'working' | 'restore') =>
    action.run(kind, async () => {
      setResults(null)
      setSequence(null)
      const zero = async (name: string) =>
        (await call(client.POST('/api/v1/zeroing/zero', { body: { arm: name, kind } }))) as Outcome[]
      if (!several) {
        const outcomes = await zero(first)
        setResults({ title: kind === 'restore' ? 'Factory zero put back' : 'Zero saved', outcomes })
        return
      }
      let zeroed: Sequence = { way: kind, arms: targets, saved: [], started: true, stopped: null }
      for (const name of targets) {
        try {
          zeroed = afterSaved(zeroed, await zero(name), null)
        } catch (refused) {
          zeroed = stoppedFor(zeroed, errorText(refused))
        }
        setSequence(zeroed)
        if (zeroed.stopped !== null) return
      }
    })
  const runOf = (name: string, which: 'sweep' | 'auto') => {
    const only = joints
      .split(',')
      .map((joint) => joint.trim())
      .filter(Boolean)
    return { arm: name, run: which, joints: only.length > 0 ? only : null, allow_missing: allowMissing }
  }
  const begin = (which: 'sweep' | 'auto') =>
    post(which, async () => {
      setSequence(null)
      await call(client.POST('/api/v1/zeroing', { body: runOf(first, which) }))
      if (several) setSequence({ way: which, arms: targets, saved: [], started: false, stopped: null })
    })
  const commit = (joint: string | null = null) =>
    post(joint ?? 'commit', async () => {
      await call(client.POST('/api/v1/zeroing/commit', { body: { joint } }))
      setSequence(null)
    })
  const abort = () =>
    post('abort', async () => {
      await call(client.DELETE('/api/v1/zeroing'))
      // Let go before anything was saved or moved, there is nothing left of it to say.
      setSequence((was) =>
        was === null || (was.saved.length === 0 && !was.started)
          ? null
          : stoppedFor(was, 'let go before its zero was saved')
      )
    })
  // One at a time, whatever asks: a second save of the same arm would be refused, and read as the sequence failing.
  const advancing = useRef(false)
  // Saves the zero of the arm `from` is at, then gets the next arm going: limp for a sweep, and moving for an
  // automatic run, which the operator started for every arm. Anything refused stops the sequence there.
  const advance = (from: Sequence, note: string | null) =>
    action.run('commit', async () => {
      if (advancing.current || (from.way !== 'auto' && from.way !== 'sweep')) return
      advancing.current = true
      setResults(null)
      let next = from
      try {
        const saved = await call(client.POST('/api/v1/zeroing/commit', { body: { joint: null } }))
        next = afterSaved(from, Array.isArray(saved.result) ? (saved.result as Outcome[]) : [], note)
        setSequence(next)
        const following = turnOf(next)
        if (following === null) return
        await call(client.POST('/api/v1/zeroing', { body: runOf(following, from.way) }))
        if (from.way === 'auto') await call(client.POST('/api/v1/zeroing/start'))
      } catch (refused) {
        setSequence(stoppedFor(next, errorText(refused)))
      } finally {
        // Read before this is done, so the run card never gives way to the steps between two arms.
        await reload()
        advancing.current = false
      }
    })
  const gripperLeftOut = status?.gripper_left_out ?? null
  useEffect(() => {
    if (finished && !busy && turn !== null) void advance(turn, gripperLeftOut)
  })

  return (
    <div className="flex flex-col gap-4" data-testid="zeroing">
      <Card className="gap-1">
        <h2 className="text-xl font-semibold">Zeroing</h2>
        <p className="max-w-[90ch] text-sm leading-5 text-muted">
          Teaches each joint where its zero is, saved in its motor. Zero an arm after a motor is swapped, or when the
          arm drawn in the app no longer matches the real one.
        </p>
      </Card>

      {run === null && !saving ? (
        <>
          <Card className="gap-4">
            <StepTitle n={1} title="Which arm?" />
            <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Arm">
              {arms.map((option) => (
                <ArmChoice
                  key={option.name}
                  checked={!several && option.name === arm}
                  onChoose={() => {
                    setArm(option.name)
                    setEvery(false)
                  }}
                >
                  {armLabel(wire, option.name)}
                </ArmChoice>
              ))}
              {arms.length > 1 && (
                <ArmChoice checked={several} onChoose={() => setEvery(true)}>
                  {everyLabel}
                </ArmChoice>
              )}
              {several && (
                <span className="pl-1 text-sm text-muted">One after the other: {labels.join(', then ')}.</span>
              )}
            </div>

            <StepTitle n={2} title="How?" />
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3" role="radiogroup" aria-label="How to zero">
              {METHODS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={option.id === method}
                  disabled={option.id === 'auto' && autoRefused}
                  onClick={() => setMethod(option.id)}
                  className={cn(
                    'flex cursor-pointer flex-col gap-2.5 rounded-md border-2 p-2.5 text-left disabled:cursor-not-allowed disabled:opacity-50',
                    option.id === method ? 'border-ink bg-card' : 'border-surface bg-surface hover:border-line-strong'
                  )}
                >
                  <Clip wire={wire} kind={option.clip} label={`${option.title}: ${option.about}`} />
                  <span className="flex flex-col gap-0.5 px-1.5 pb-1">
                    <span className="flex items-center gap-2 text-[15px] font-semibold">
                      {option.title}
                      {option.recommended && !autoRefused && (
                        <span className="rounded-[5px] bg-accent px-1.5 py-0.5 text-[11px] font-semibold">
                          Recommended
                        </span>
                      )}
                    </span>
                    <span className="text-[13px] leading-[18px] text-muted">
                      {option.id !== 'auto' || !autoRefused
                        ? option.about
                        : !several
                          ? 'Not available for this arm yet: zero it by hand.'
                          : unplanned.length === targets.length
                            ? 'Not available for these arms yet: zero them by hand.'
                            : `Not available for ${listed(unplanned.map((name) => armLabel(wire, name).toLowerCase()))} yet: choose By hand, or zero the other arms on their own.`}
                    </span>
                  </span>
                </button>
              ))}
            </div>

            <StepTitle n={3} title="Go" />
            <div className="flex flex-wrap items-center gap-3">
              {method === 'auto' && (
                <Button variant="dark" disabled={why !== null || busy} onClick={() => void begin('auto')}>
                  {action.pending === 'auto' ? <Spinner /> : <Crosshair />}
                  Get {label.toLowerCase()} ready
                </Button>
              )}
              {method === 'sweep' && (
                <Button variant="dark" disabled={why !== null || busy} onClick={() => void begin('sweep')}>
                  {action.pending === 'sweep' ? <Spinner /> : <Hand />}
                  Make {firstLabel.toLowerCase()} limp
                </Button>
              )}
              {method === 'pose' && (
                <Button variant="dark" disabled={why !== null || busy} onClick={() => setConfirming('pose')}>
                  {action.pending === 'working' ? <Spinner /> : <Crosshair />}
                  Save zero where {several ? 'they stand' : 'it stands'}
                </Button>
              )}
              <span className={cn('text-sm', why === null ? 'text-muted' : 'text-warn')}>
                {why ??
                  (method === 'auto'
                    ? several
                      ? `Nothing moves yet: next you check every arm is parked, then start them, ${firstLabel.toLowerCase()} first.`
                      : 'Nothing moves yet: next you check the arm is parked, then start it.'
                    : method === 'sweep'
                      ? several
                        ? `One arm at a time, ${firstLabel.toLowerCase()} first. Support it: its joints go limp so you can move them.`
                        : 'Support the arm: its joints go limp so you can move them.'
                      : several
                        ? 'Nothing moves. Pose each arm as the clip ends first.'
                        : 'Nothing moves. Pose the arm as the clip ends first.')}
              </span>
            </div>
          </Card>

          <details className="group rounded-lg bg-card px-5 py-3.5">
            <summary className="cursor-pointer text-sm font-semibold text-muted hover:text-ink">More</summary>
            <div className="flex flex-col gap-4 pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="quiet"
                  size="sm"
                  disabled={!down || busy || noHardware !== null}
                  onClick={() => setConfirming('restore')}
                >
                  <RotateCcw className="size-4" />
                  Put back the factory zero
                </Button>
                <span className="text-sm text-muted">
                  Undoes every zero set since Anvil shipped {several ? 'the arms' : 'the arm'}.
                </span>
              </div>
              <label className="flex flex-wrap items-center gap-3 text-sm">
                Only these joints
                <input
                  className="h-11 w-48 rounded-sm border border-line-strong bg-card px-3 outline-none focus:border-ink"
                  placeholder="all, or joint_1, joint_2"
                  value={joints}
                  onChange={(event) => setJoints(event.target.value)}
                />
                <span className="text-muted">for Automatic and By hand</span>
              </label>
              <label className="flex items-center gap-3 text-sm">
                <Switch checked={allowMissing} onCheckedChange={setAllowMissing} />
                Go on without a joint that does not answer
              </label>
            </div>
          </details>
        </>
      ) : (
        <Card className="gap-4">
          {sequence !== null && (turn !== null || saving) && <Turns sequence={sequence} wire={wire} halted={halted} />}
          {sequence !== null && (finished || action.pending === 'commit') && (
            <HandingOver
              way={sequence.way}
              saved={turn !== null && at !== null ? armLabel(wire, at) : null}
              next={turn === null && at !== null ? armLabel(wire, at) : (waiting[0] ?? null)}
            />
          )}
          {run === 'auto' && status && !saving && (
            <Auto
              status={status}
              label={armLabel(wire, status.arm ?? '')}
              after={waiting}
              wire={wire}
              busy={busy}
              onStart={() => setConfirming('start')}
              onHold={() => void post('hold', () => call(client.POST('/api/v1/zeroing/hold')))}
              onCommit={() => void commit()}
              onAbort={() => void abort()}
            />
          )}
          {run === 'sweep' && status && !saving && (
            <Sweep
              status={status}
              label={armLabel(wire, status.arm ?? '')}
              then={waiting[0]}
              busy={busy}
              pending={action.pending}
              onCommit={turn === null ? commit : () => void advance(turn, null)}
              onAbort={abort}
            />
          )}
        </Card>
      )}

      {sequence !== null && <SequenceReport sequence={sequence} wire={wire} />}
      {results !== null && run === null && <Outcomes title={results.title} outcomes={results.outcomes} />}
      {Array.isArray(status?.result) && run === null && results === null && sequence === null && (
        <Outcomes title="Zero saved" outcomes={status.result as Outcome[]} />
      )}
      {status?.error && <ErrorNote error={new Error(`Reading the run stopped: ${status.error}`)} />}
      <ErrorNote error={action.error ?? error} />

      <Dialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        {confirming === 'pose' && (
          <Confirm
            title={`Save ${whose} zero where ${several ? 'they stand' : 'it stands'}?`}
            description={`${several ? `${labels.join(', then ')}: every` : 'Every'} joint that answers takes the angle it is at now as its zero.${several ? ' An arm that is refused stops there, the arms after it left as they are.' : ''} The factory zero is kept, under More, to go back to.`}
            action="Save zero"
            onConfirm={() => {
              setConfirming(null)
              void zeroInPlace('working')
            }}
          />
        )}
        {confirming === 'restore' && (
          <Confirm
            title={`Put back ${whose} factory zero?`}
            description={`${several ? `${labels.join(', then ')}: every` : 'Every'} joint that answers goes back to the zero Anvil set when it shipped the arm. Nothing moves.${several ? ' An arm that is refused stops there, the arms after it left as they are.' : ''}`}
            action="Put it back"
            onConfirm={() => {
              setConfirming(null)
              void zeroInPlace('restore')
            }}
          />
        )}
        {confirming === 'start' && waiting.length === 0 && (
          <Confirm
            title="Start the automatic run?"
            description="The arm drives itself into each of its stops, under power, for about four minutes. Keep clear of it and stay close."
            action="Start: the arm moves"
            danger
            onConfirm={() => {
              setConfirming(null)
              void post('start', () => call(client.POST('/api/v1/zeroing/start')))
            }}
          />
        )}
        {confirming === 'start' && waiting.length > 0 && (
          <Confirm
            title={`Start the automatic run on ${waiting.length === 1 ? 'both arms' : `all ${waiting.length + 1} arms`}?`}
            description={`${armLabel(wire, status?.arm ?? '')} drives itself into each of its stops, under power, for about four minutes. Its zero is then saved, its motors switch off with it at rest, and ${listed(waiting.map((name) => name.toLowerCase()))} ${waiting.length === 1 ? 'does' : 'do'} the same, each starting by itself with no click between. Keep clear of every arm and stay close, with this page left open. An arm that is held, or not fully zeroed, stops the arms after it from starting.`}
            action="Start: the arms move, one after the other"
            danger
            onConfirm={() => {
              setConfirming(null)
              void post('start', async () => {
                await call(client.POST('/api/v1/zeroing/start'))
                setSequence((was) => (was === null ? null : { ...was, started: true }))
              })
            }}
          />
        )}
      </Dialog>
    </div>
  )
}

function ArmChoice({ checked, onChoose, children }: { checked: boolean; onChoose: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onChoose}
      className={cn(
        'flex h-12 cursor-pointer items-center rounded-sm px-5 text-[15px] font-semibold',
        checked ? 'bg-ink text-white' : 'bg-surface text-ink hover:bg-surface-2'
      )}
    >
      {children}
    </button>
  )
}

/**
 * A sequence between two arms: `saved`'s zero being written, `null` once it is, and `next` got going after it, limp
 * for a sweep and moving for an automatic run, `null` after the last.
 */
function HandingOver({ way, saved, next }: { way: Sequence['way']; saved: string | null; next: string | null }) {
  const following =
    next === null
      ? ''
      : way === 'auto'
        ? `${next} starts by itself: keep clear of it.`
        : `${next} goes limp: support it.`
  return (
    <div className="flex items-start gap-3">
      <Spinner className="mt-1" />
      <RunHead
        title={
          saved !== null
            ? `Saving ${saved.toLowerCase()}'s zero…`
            : next !== null
              ? 'On to the next arm…'
              : 'Saving the zero…'
        }
      >
        {saved !== null && way === 'auto' && 'Its motors switch off with it at rest. '}
        {following}
      </RunHead>
    </div>
  )
}

/**
 * Where a zeroing of several arms stands, over the run of the arm it is at: each arm saved, the one being zeroed now,
 * and those to come, or not coming, once the run under way is held.
 */
function Turns({ sequence, wire, halted }: { sequence: Sequence; wire?: WorkcellWire | null; halted: boolean }) {
  const now = turnOf(sequence)
  const waiting = waitingIn(sequence)
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="zeroing-turns">
      <span className="font-semibold">One after the other</span>
      {sequence.arms.map((name) => {
        const saved = sequence.saved.some((arm) => arm.arm === name)
        return (
          <span
            key={name}
            className={cn(
              'flex items-center gap-1 rounded-[6px] px-2 py-1 text-[13px] font-semibold',
              saved ? 'bg-ok-bg text-ok-ink' : name === now ? 'bg-ink text-white' : 'bg-surface text-muted'
            )}
          >
            {saved && <Check className="size-3.5" />}
            {armLabel(wire, name)}:{' '}
            {saved
              ? 'saved'
              : name === now
                ? 'now'
                : halted
                  ? 'will not start'
                  : name === waiting[0]
                    ? 'next'
                    : 'later'}
          </span>
        )
      })}
      {sequence.way === 'auto' && waiting.length > 0 && !halted && (
        <span className="text-muted">Keep this page open: it starts the next arm.</span>
      )}
    </div>
  )
}

/**
 * What a zeroing of several arms came to: each arm saved, with its joints, and where it stopped short of the last, the
 * arm it stopped at, why, and the arms it never got to.
 */
function SequenceReport({ sequence, wire }: { sequence: Sequence; wire?: WorkcellWire | null }) {
  const { stopped } = sequence
  const unstarted = stopped === null ? [] : waitingIn(sequence).map((name) => armLabel(wire, name))
  return (
    <>
      {sequence.saved.map(({ arm, outcomes, note }) => (
        <Outcomes
          key={arm}
          title={`${armLabel(wire, arm)}: ${sequence.way === 'restore' ? 'factory zero put back' : 'zero saved'}`}
          outcomes={outcomes}
          note={note === null ? undefined : `${note}; the arm was zeroed without it.`}
        />
      ))}
      {stopped !== null && (
        <Card className="gap-1.5 border-2 border-warn/40" role="alert" data-testid="zeroing-stopped">
          <span className="text-[15px] font-semibold">
            Stopped at {armLabel(wire, stopped.arm).toLowerCase()}: {shortJoints(stopped.why)}
          </span>
          {unstarted.length > 0 && (
            <span className="text-sm text-muted">
              {listed(unstarted)} {unstarted.length === 1 ? 'was' : 'were'} not started, and{' '}
              {unstarted.length === 1 ? 'keeps the zero it' : 'keep the zero they'} had.
            </span>
          )}
        </Card>
      )}
    </>
  )
}

function StepTitle({ n, title }: { n: number; title: string }) {
  return (
    <h3 className="flex items-center gap-2.5 text-[17px] font-semibold">
      <span className="flex size-7 items-center justify-center rounded-full bg-ink text-sm text-white">{n}</span>
      {title}
    </h3>
  )
}

function Confirm({
  title,
  description,
  action,
  danger,
  onConfirm,
}: {
  title: string
  description: string
  action: string
  danger?: boolean
  onConfirm: () => void
}) {
  return (
    <DialogContent title={title} description={description} className="max-w-120">
      <div className="flex justify-end gap-2.5">
        <DialogClose asChild>
          <Button variant="quiet">Cancel</Button>
        </DialogClose>
        <Button variant={danger ? 'danger' : 'dark'} onClick={onConfirm}>
          {action}
        </Button>
      </div>
    </DialogContent>
  )
}

/** A run's headline: what to do now, and what the arm is doing. */
function RunHead({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="text-[15px] leading-6 text-ink-2">{children}</p>
    </div>
  )
}

/**
 * A hand sweep under way: a bar per joint filling as it is swept, and Save once any is ready. `then` is the arm that
 * goes limp as this one is saved, where several are swept one after the other, which Save says.
 */
export function Sweep({
  status,
  label,
  then,
  busy,
  pending,
  onCommit,
  onAbort,
}: {
  status: Status
  label: string
  then?: string
  busy: boolean
  pending: string | null
  onCommit: (joint?: string | null) => void
  onAbort: () => void
}) {
  const joints = (status.progress ?? []) as SweptJoint[]
  const unarmed = (status.armed ?? []).filter((joint) => (joint.armed as { error?: string } | null)?.error)
  const ready = joints.filter((joint) => joint.reading.ok?.readiness?.blocker === null)
  return (
    <div className="flex flex-col gap-4">
      <RunHead title={`${label} is limp: move each joint to both its stops`}>
        Push each joint gently until it stops, one way and then the other. Its bar fills as it goes, and turns green
        once it can be zeroed.
      </RunHead>
      {unarmed.map((joint) => (
        <p key={String(joint.joint)} className="text-sm text-bad-ink">
          {jointLabel(String(joint.joint))} did not go limp:{' '}
          {shortJoints(String((joint.armed as { error: string }).error))}
        </p>
      ))}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {joints.map((joint) => {
          const read = joint.reading.ok
          const readiness = read?.readiness ?? null
          const isReady = readiness?.blocker === null
          const share = Math.min(100, readiness?.coverage_percent ?? 0)
          return (
            <div key={joint.joint} className="flex flex-col gap-1.5 rounded-md bg-surface px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-semibold">{jointLabel(joint.joint)}</span>
                <span className="font-mono text-muted">
                  {read ? `${read.current_deg >= 0 ? '+' : ''}${read.current_deg.toFixed(0)}°` : '—'}
                </span>
                <span className={cn('ml-auto', isReady ? 'font-semibold text-ok-ink' : 'text-muted')}>
                  {read ? sweepNote(readiness) : 'Not answering'}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-card">
                <div
                  className={cn('h-full transition-[width]', isReady ? 'bg-ok' : 'bg-ink')}
                  style={{ width: `${isReady ? 100 : share}%` }}
                />
              </div>
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap justify-end gap-2.5">
        <Button variant="quiet" disabled={busy} onClick={onAbort}>
          <Square className="size-4" />
          Cancel
        </Button>
        <Button variant="dark" disabled={ready.length === 0 || busy} onClick={() => onCommit(null)}>
          {pending === 'commit' ? <Spinner /> : <Check />}
          {ready.length === joints.length ? 'Save zero' : `Save zero for ${ready.length} of ${joints.length} joints`}
          {then !== undefined && `, then make ${then.toLowerCase()} limp`}
        </Button>
      </div>
    </div>
  )
}

/**
 * The automatic run, from parked and ready to start, through its steps, to saving its zero. `after` is the arms that
 * start by themselves once this one is saved, where several are zeroed one after the other: parked with it before the
 * one start.
 */
export function Auto({
  status,
  label,
  after = [],
  wire,
  busy,
  onStart,
  onHold,
  onCommit,
  onAbort,
}: {
  status: Status
  label: string
  after?: string[]
  wire?: WorkcellWire | null
  busy: boolean
  onStart: () => void
  onHold: () => void
  onCommit: () => void
  onAbort: () => void
}) {
  const progress = status.progress as AutoProgress | null
  const phase = progress?.phase ?? 'ready'
  const share = progress && progress.steps > 0 ? (100 * progress.step) / progress.steps : 0
  return (
    <div className="flex flex-col gap-4">
      {phase === 'ready' && (
        <div className="grid grid-cols-1 items-center gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Clip wire={wire} kind="zero-auto" label="The automatic run, from parked at rest" />
          <RunHead title={`Park ${listed([label, ...after]).toLowerCase()} at rest, then start`}>
            {after.length === 0
              ? 'Rest the arm as the clip starts, and clear everything around it.'
              : `Rest each arm as the clip starts, and clear everything around them: ${label.toLowerCase()} runs first, and ${listed(after).toLowerCase()} after it with no click between.`}
            {status.gripper_left_out && ` ${status.gripper_left_out}; the arm is zeroed without it.`}
          </RunHead>
        </div>
      )}
      {phase !== 'ready' && (
        <RunHead
          title={
            phase === 'running'
              ? `Zeroing ${label.toLowerCase()}…`
              : phase === 'finished'
                ? 'Done: save the zero it found'
                : phase === 'held'
                  ? 'Held where it stopped'
                  : 'Let go'
          }
        >
          {phase === 'running' && 'Keep clear. Hold stops it where it is, torque on.'}
          {phase === 'finished' && 'The arm is back at rest. Save to write its new zero.'}
          {phase === 'held' && shortJoints(progress?.why ?? 'Support the arm before letting go.')}
        </RunHead>
      )}
      {progress && phase !== 'ready' && (
        <div className="flex flex-col gap-1.5">
          <div className="h-3 overflow-hidden rounded-full bg-surface">
            <div
              className={cn('h-full transition-[width]', phase === 'finished' ? 'bg-ok' : 'bg-ink')}
              style={{ width: `${phase === 'finished' ? 100 : share}%` }}
            />
          </div>
          <span className="text-[13px] text-muted">
            Step {progress.step} of {progress.steps} · {progress.found.length} stops found
          </span>
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2.5">
        {phase === 'ready' && !status.polling && (
          <>
            <Button variant="quiet" disabled={busy} onClick={onAbort}>
              Cancel
            </Button>
            <Button variant="danger" disabled={busy} onClick={onStart}>
              <Play className="size-4" />
              Start
            </Button>
          </>
        )}
        {phase === 'running' && (
          <Button variant="dark" disabled={busy} onClick={onHold}>
            <Pause className="size-4" />
            Hold
          </Button>
        )}
        {/* Stopping a run under way is Hold: letting go of an arm the run carries drops it. */}
        {(phase === 'held' || phase === 'finished' || status.error) && (
          <Button variant="quiet" disabled={busy} onClick={onAbort} title="The arm falls under gravity: support it">
            <Square className="size-4" />
            Let go (support the arm first)
          </Button>
        )}
        {phase === 'finished' && (
          <Button variant="dark" disabled={busy} onClick={onCommit}>
            <Check className="size-4" />
            Save zero
          </Button>
        )}
      </div>
    </div>
  )
}

/** What a zeroing came to: a chip per joint, green where it was zeroed, red with why where not, and `note` under them. */
export function Outcomes({ title, outcomes, note }: { title: string; outcomes: Outcome[]; note?: string }) {
  const read = outcomes.map((outcome, index) => ({ joint: outcome.joint ?? `#${index + 1}`, ...outcomeOf(outcome) }))
  const failed = read.filter((joint) => !joint.ok)
  return (
    <Card className={cn('gap-3 border-2', failed.length === 0 ? 'border-ok-line' : 'border-warn/40')}>
      <span className="text-[15px] font-semibold">
        {failed.length === 0 ? title : `${title}, but ${failed.length} of ${read.length} joints were not zeroed`}
      </span>
      <div className="flex flex-wrap gap-1.5">
        {read.map((joint) => (
          <span
            key={joint.joint}
            title={shortJoints(joint.why) || undefined}
            className={cn(
              'flex items-center gap-1 rounded-[6px] px-2 py-1 text-[13px] font-semibold',
              joint.ok ? 'bg-ok-bg text-ok-ink' : 'bg-warn-bg text-warn'
            )}
          >
            {joint.ok ? <Check className="size-3.5" /> : <X className="size-3.5" />}
            {jointLabel(joint.joint)}
          </span>
        ))}
      </div>
      {failed.map((joint) => (
        <span key={joint.joint} className="text-sm text-muted">
          {jointLabel(joint.joint)}: {shortJoints(joint.why) || 'not zeroed'}
        </span>
      ))}
      {note !== undefined && <span className="text-sm text-muted">{note}</span>}
    </Card>
  )
}
