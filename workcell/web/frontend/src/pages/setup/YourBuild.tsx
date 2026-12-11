import { RotateCw } from 'lucide-react'
import { Suspense, useState } from 'react'

import type { RobotStatus } from '@/api/client'
import { familyLabel, OPENYAM_MOUNTS, robotName } from '@/api/workcell'
import { Button } from '@/components/ui/Button'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { lazy } from '@/lib/lazy'
import { cn } from '@/lib/utils'
import type { Chosen } from '@/pages/mode/RobotEditor'

import { MOUNT_STEPS } from './assembly'
import { MountDialog } from './MountDialog'
import { presetAs } from './presetAs'

const RobotPreview = lazy(() => import('./RobotPreview'))

// What tells a family's versions apart where the whole robot does not: its wrist, close up, and what each version's
// shows there.
const WRISTS: Record<string, Record<number, string>> = {
  openarm: {
    1: 'Wrist linkage unmarked',
    2: 'Wrist linkage marked 1.1',
  },
}

/**
 * The robot chosen, standing on its table, for the operator to hold theirs against: an OpenYAM with the base orientation
 * its motors say and a way to change it; a family whose versions look apart with each to compare, close up on the
 * wrist where that is what differs.
 */
export function YourBuild({
  chosen,
  robot,
  apply,
  onConverted,
}: {
  chosen: Chosen
  robot: RobotStatus | undefined
  apply: () => Promise<boolean>
  onConverted: () => void
}) {
  const [open, setOpen] = useState(false)
  const { mode } = chosen.preset
  const foundVersions = [
    ...new Set(chosen.found.filter((found) => found.family === mode.family).map((found) => found.version)),
  ]
  const detected = foundVersions.length === 1 ? (foundVersions[0] ?? null) : null
  const versions = [
    ...new Set(
      chosen.presets.filter((preset) => preset.mode.family === mode.family).map((preset) => preset.mode.version)
    ),
  ].sort()
  const mount = mode.family === 'openyam' ? OPENYAM_MOUNTS.find((found) => found.version === mode.version) : undefined
  const named = robotName(mode.family, mode.version)
  const wrists = WRISTS[mode.family]

  return (
    <section
      className="grid grid-cols-1 gap-4 rounded-lg border border-line p-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
      data-testid="your-build"
    >
      <Suspense fallback={<div className="h-56" />}>
        <RobotPreview
          name={chosen.preset.name}
          wire={chosen.preset.wire}
          above={mount !== undefined}
          className="h-56"
        />
      </Suspense>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold text-muted">What yours should look like</h3>
        <p className="text-lg leading-7 font-semibold">{mount ? MOUNT_STEPS[mount.id].title : named}</p>
        <p className="text-[15px] leading-6 text-ink-2">
          {mount
            ? detected === mode.version
              ? 'Mount the base plate whichever way suits your table, then set it here to match. Your arm’s motors say it is set up this way.'
              : 'Mount the base plate whichever way suits your table, then set it here to match. Your arm’s motors do not say which way it is set up.'
            : detected === mode.version
              ? 'Detected on CAN. Check that yours looks like this.'
              : 'Check that yours looks like this.'}
        </p>
        {mount ? (
          <Button variant="dark" className="mt-auto self-start" onClick={() => setOpen(true)}>
            <RotateCw className="size-4" />
            Change base orientation
          </Button>
        ) : (
          versions.length > 1 && (
            <Button variant="quiet" className="mt-auto self-start" onClick={() => setOpen(true)}>
              Compare versions
            </Button>
          )
        )}
      </div>
      {mount && open && (
        <MountDialog
          chosen={chosen}
          detected={detected}
          robot={robot}
          open
          apply={apply}
          onOpenChange={setOpen}
          onConverted={onConverted}
        />
      )}
      {!mount && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            title={`${familyLabel(mode.family)} versions`}
            description={
              wrists
                ? 'Both have a metal linkage at the wrist: 2.0’s is marked 1.1. Pick the one that looks like yours.'
                : 'Pick the one that looks like yours.'
            }
            className="max-w-4xl"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {versions.map((version) => {
                const preset = presetAs(
                  chosen.presets,
                  mode.family,
                  version,
                  mode.followers,
                  chosen.preset.shape.leaders
                )
                return (
                  <button
                    key={version}
                    type="button"
                    aria-pressed={version === mode.version}
                    onClick={() => {
                      chosen.pickVersion(version)
                      setOpen(false)
                    }}
                    className={cn(
                      'flex cursor-pointer flex-col gap-2 rounded-md border-2 p-2 text-left',
                      version === mode.version
                        ? 'border-ink bg-card'
                        : 'border-surface bg-surface hover:border-line-strong'
                    )}
                  >
                    <Suspense fallback={<div className="h-56" />}>
                      {preset && (
                        <RobotPreview
                          name={preset.name}
                          wire={preset.wire}
                          wrist={wrists !== undefined}
                          className="pointer-events-none h-56"
                        />
                      )}
                    </Suspense>
                    <span className="flex flex-col gap-0.5 px-2 pb-1">
                      <span className="flex items-center gap-2">
                        <span className="font-semibold">{robotName(mode.family, version)}</span>
                        {foundVersions.includes(version) && (
                          <span className="rounded-[5px] bg-ink px-1.5 py-0.5 text-[11px] font-semibold text-white">
                            Detected on CAN
                          </span>
                        )}
                      </span>
                      {wrists?.[version] && <span className="text-[13px] text-muted">{wrists[version]}</span>}
                    </span>
                  </button>
                )
              })}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}
