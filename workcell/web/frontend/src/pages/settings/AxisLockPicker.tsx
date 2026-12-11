import { Suspense } from 'react'

import { type AxisLock, type LockAxis, LOCK_AXES, type LockFrame } from '@/api/teleop'
import { Loading } from '@/components/Loading'
import { useHealth } from '@/health/context'
import { AXIS_COLORS } from '@/lib/axes'
import { lazy } from '@/lib/lazy'
import { cn } from '@/lib/utils'

// three.js and the URDF loader are most of the page's weight; only the 3D view needs them.
const AxisLockView = lazy(() => import('./AxisLockView'))

// What an operator calls each axis, in each frame: the gripper's own, z along its fingers and y the way its jaws open,
// or the robot's world, x forward and z up.
const AXIS_WORDS: Record<LockFrame, Record<LockAxis, string>> = {
  gripper: {
    x: 'Front / back',
    y: 'Jaw to jaw',
    z: 'In / out',
    rx: 'Roll',
    ry: 'Pitch',
    rz: 'Yaw',
  },
  world: { x: 'Forward / back', y: 'Left / right', z: 'Up / down', rx: 'Roll', ry: 'Pitch', rz: 'Yaw' },
}

const LOCK_FRAMES: { id: LockFrame; label: string }[] = [
  { id: 'gripper', label: 'Gripper' },
  { id: 'world', label: 'World' },
]

/** What an axis lock lets through, as an operator reads it: its frame, then its axes in that frame's words. */
export function LockSummary({ lock }: { lock: AxisLock }) {
  const frame = LOCK_FRAMES.find((known) => known.id === lock.frame)?.label ?? lock.frame
  const axes = LOCK_AXES.filter((axis) => lock.axes.includes(axis)).map((axis) => AXIS_WORDS[lock.frame][axis])
  return `${frame}: ${axes.join(', ')}`
}

/**
 * An axis lock to pick: the robot in 3D at `q`, the arm's tool frame `tcpLink` marked with an arrow along and a ring
 * about each axis, and under it the frame and the same six axes as switches. The lit axes are the ones the arm keeps;
 * the last cannot be dropped, since a lock that lets nothing through pins the arm.
 */
export function AxisLockPicker({
  lock,
  tcpLink,
  q,
  disabled,
  onChange,
}: {
  lock: AxisLock
  tcpLink: string | null
  q: number[] | null
  disabled: boolean
  onChange: (lock: AxisLock) => void
}) {
  const { urdf, joints } = useHealth()
  const toggle = (axis: LockAxis) => {
    if (disabled) return
    const axes = lock.axes.includes(axis) ? lock.axes.filter((kept) => kept !== axis) : [...lock.axes, axis]
    if (axes.length > 0) onChange({ ...lock, axes })
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-md bg-[#f7f7f5]">
        {urdf.value !== undefined && joints !== undefined && tcpLink !== null ? (
          <Suspense fallback={<Loading label="Loading the 3D view…" className="h-72" />}>
            <AxisLockView
              urdf={urdf.value}
              joints={joints}
              q={q}
              tcpLink={tcpLink}
              frame={lock.frame}
              kept={lock.axes}
              onToggle={toggle}
            />
          </Suspense>
        ) : (
          <Loading label="Loading the 3D view…" className="h-72" />
        )}
      </div>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Axis lock frame">
        {LOCK_FRAMES.map((frame) => (
          <button
            key={frame.id}
            type="button"
            role="radio"
            aria-checked={lock.frame === frame.id}
            disabled={disabled}
            onClick={() => lock.frame !== frame.id && onChange({ ...lock, frame: frame.id })}
            className={cn(
              'h-9 cursor-pointer rounded-sm text-sm font-semibold disabled:cursor-not-allowed',
              lock.frame === frame.id ? 'bg-ink text-white' : 'bg-surface hover:bg-surface-2'
            )}
          >
            {frame.label}
          </button>
        ))}
      </div>
      {(['Move', 'Turn'] as const).map((kind, row) => (
        <div key={kind} className="flex flex-wrap items-center gap-1.5">
          <span className="w-10 text-[13px] text-muted">{kind}</span>
          {LOCK_AXES.slice(row * 3, row * 3 + 3).map((axis, index) => {
            const on = lock.axes.includes(axis)
            return (
              <button
                key={axis}
                type="button"
                role="checkbox"
                aria-checked={on}
                disabled={disabled}
                onClick={() => toggle(axis)}
                className={cn(
                  'flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[13px] disabled:cursor-not-allowed',
                  on ? 'border-line-strong bg-card font-semibold text-ink' : 'border-transparent bg-surface text-muted'
                )}
              >
                <span
                  className="size-2 rounded-full"
                  style={{ backgroundColor: on ? AXIS_COLORS[index] : 'var(--color-line-strong)' }}
                />
                {AXIS_WORDS[lock.frame][axis]}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}
