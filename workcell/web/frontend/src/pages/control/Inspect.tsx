import { Pause, Play } from 'lucide-react'
import { Suspense, useMemo, useState } from 'react'

import type { Schemas } from '@/api/client'
import { motorsOf, type UrdfJoint } from '@/api/motors'
import type { Sessions } from '@/api/sessions'
import { episodeMcapPath, savedEpisodes } from '@/api/teleop'
import type { WorkcellWire } from '@/api/workcell'
import { ErrorNote } from '@/components/ErrorNote'
import { Loading } from '@/components/Loading'
import { Button } from '@/components/ui/Button'
import { Spinner } from '@/components/ui/Spinner'
import { useHealth } from '@/health/context'
import { lazy } from '@/lib/lazy'
import { cn } from '@/lib/utils'

import { armLabel } from '../robot-info/data'
import { Annotations } from './Annotations'
import { episodeKey } from './archive'
import { CompressEpisode } from './CompressEpisode'
import { DeleteEpisode } from './DeleteEpisode'
import { OutcomeBanner } from './EpisodeOutcome'
import { annotationTime, useAnnotations } from './episodeAnnotations'
import { ExportLeRobot } from './ExportLeRobot'
import { jointShort } from './glance'
import { episodeLine, leadCamera, type Playback, sampleAt, STEP_S, useInspection, usePlayback } from './inspection'
import { RobotReplay } from './RobotReplay'
import { clockText } from './time'

// three.js and the URDF loader are most of the page's weight; only the 3D view needs them.
const ReplayScene = lazy(() => import('./ReplayScene'))

const DEGREES = 180 / Math.PI
const PLOT_WIDTH = 360
const PLOT_HEIGHT = 110
// The joints' grays, darkest first, and the one highlighted.
const GRAYS = ['#0a0a0a', '#3a3a38', '#5e5e5b', '#7f7f7b', '#a3a39f', '#c4c4c0', '#d6d6d2']
const HIGHLIGHT = '#ff5b1a'

/**
 * One arm's plotted joints: each actuator's index into the inspection's samples, and its name; the gripper is left out.
 */
interface ArmSeries {
  arm: string
  joints: { actuator: number; joint: string }[]
}

function seriesOf(actuators: Schemas['InspectionActuator'][]): ArmSeries[] {
  const byArm = new Map<string, ArmSeries>()
  actuators.forEach(({ arm, joint, gripper }, actuator) => {
    if (gripper) return
    const series = byArm.get(arm) ?? { arm, joints: [] }
    series.joints.push({ actuator, joint })
    byArm.set(arm, series)
  })
  return [...byArm.values()]
}

/** Whether the workcell's URDF poses the episode's samples: its actuators are the arms and joints it recorded. */
function drawsEpisode(joints: UrdfJoint[], actuators: Schemas['InspectionActuator'][]): boolean {
  const motors = motorsOf(joints)
  return (
    motors.length === actuators.length &&
    motors.every(
      (motor, actuator) =>
        motor.actuator === actuator &&
        motor.arm === actuators[actuator]?.arm &&
        motor.joint === actuators[actuator]?.joint
    )
  )
}

/**
 * Inspect, one episode on a page of its own: how it went, its cameras and its recorded pose at the time on the
 * scrubber, its arms' joints plotted under the same playhead, what is said about it, and what can be done with it:
 * replay it on the robot, export, download, compress or delete it.
 */
export function Inspect({
  episode,
  saved,
  sessions,
  recording,
  onDeleted,
}: {
  episode: Schemas['Episode']
  saved: WorkcellWire | null | undefined
  sessions: Sessions
  recording: Schemas['RecordingStatus'] | undefined
  onDeleted: () => void
}) {
  const path = { session: episode.session, index: episode.index }
  const inspection = useInspection(path)
  const annotations = useAnnotations(path)
  const duration = inspection.value?.duration_s ?? 0
  const playback = usePlayback(duration)
  const { t_s } = playback
  const [highlighted, setHighlighted] = useState<number | null>(null)
  const [chosenCamera, setChosenCamera] = useState<string | null>(null)

  const recorded = inspection.value?.cameras ?? []
  const big = recorded.find((name) => name === chosenCamera) ?? leadCamera(saved, recorded)
  const small = recorded.filter((name) => name !== big)
  const series = useMemo(() => seriesOf(inspection.value?.actuators ?? []), [inspection.value])
  const { urdf, joints, preferences } = useHealth()
  const replay3d = preferences?.view_episode_replay_3d !== false
  const labels = useMemo(
    () =>
      series.map((arm) => ({
        text: armLabel(saved, arm.arm).replace(/ arm$/, '').toUpperCase(),
        actuator: arm.joints[0]?.actuator ?? 0,
      })),
    [series, saved]
  )
  const sample =
    inspection.value === undefined ? undefined : inspection.value.q_rad[sampleAt(inspection.value.t_s, t_s)]
  const frameTime = Math.round(t_s / STEP_S) * STEP_S
  const marks = (annotations.value ?? []).flatMap((annotation) => {
    const time = annotationTime(annotation)
    return time === null ? [] : [time]
  })
  const interventions = inspection.value?.interventions ?? []

  return (
    <div className="flex flex-col gap-3">
      <OutcomeBanner episode={episode} onChanged={sessions.reload} />
      <span className="text-[15px] text-muted" data-testid="episode-line">
        {episodeLine(episode, duration, interventions.length)}
      </span>
      {inspection.error !== null && <ErrorNote error={inspection.error} />}
      {inspection.value === undefined && inspection.error === null && (
        <p className="flex items-center gap-2 text-muted">
          <Spinner className="size-4" />
          Reading the episode…
        </p>
      )}
      {inspection.value !== undefined && (
        <>
          <div className="flex h-[46vh] min-h-64 gap-2">
            <div className="relative min-w-0 flex-[3] overflow-hidden rounded-lg bg-ink">
              {big ? (
                <EpisodeFrame path={path} camera={big} t_s={frameTime} className="size-full object-contain" />
              ) : (
                <span className="flex size-full items-center justify-center text-sm text-subtle">
                  No camera was recorded in this episode
                </span>
              )}
              {big && (
                <span className="absolute top-2.5 left-2.5 rounded-sm bg-ink/60 px-2 py-0.5 font-mono text-xs text-white">
                  {big.toUpperCase()} · {clockText(t_s)}
                </span>
              )}
            </div>
            {replay3d && (
              <div className="relative min-w-0 flex-[2] overflow-hidden rounded-lg bg-[#f7f7f5]">
                {urdf.error !== null && <ErrorNote error={urdf.error} className="m-4" />}
                {urdf.value !== undefined &&
                  joints !== undefined &&
                  (drawsEpisode(joints, inspection.value.actuators) ? (
                    <Suspense fallback={<Loading label="Loading the 3D view…" className="absolute inset-0" />}>
                      <ReplayScene urdf={urdf.value} joints={joints} labels={labels} q={sample} />
                    </Suspense>
                  ) : (
                    <span className="flex size-full items-center justify-center p-4 text-center text-sm text-muted">
                      Recorded on other arms than the workcell has now, so its 3D view would draw the wrong robot
                    </span>
                  ))}
                <span className="absolute top-2.5 left-2.5 font-mono text-[11px] tracking-[0.06em] text-muted">
                  RECORDED POSE
                </span>
              </div>
            )}
          </div>
          {small.length > 0 && (
            <div className="flex gap-2">
              {small.map((camera) => (
                <button
                  key={camera}
                  type="button"
                  onClick={() => setChosenCamera(camera)}
                  aria-label={`Show ${camera} large`}
                  className="relative h-[14vh] min-h-20 flex-1 cursor-pointer overflow-hidden rounded-md bg-ink"
                >
                  <EpisodeFrame path={path} camera={camera} t_s={frameTime} className="size-full object-contain" />
                  <span className="absolute bottom-1 left-1.5 text-[11px] text-white">{camera}</span>
                </button>
              ))}
            </div>
          )}
          <Scrubber playback={playback} duration_s={duration} marks={marks} interventions={interventions} />
          <div className="flex flex-col gap-4 lg:flex-row">
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <span className="text-sm font-semibold">Joint angles</span>
              <div className="grid gap-4 md:grid-cols-[repeat(auto-fit,minmax(320px,1fr))]">
                {series.map((arm) => (
                  <JointPlot
                    key={arm.arm}
                    arm={arm}
                    label={armLabel(saved, arm.arm).replace(/ arm$/, '').toUpperCase()}
                    inspection={inspection.value as Schemas['EpisodeInspection']}
                    t_s={t_s}
                    interventions={interventions}
                    highlighted={highlighted}
                    onHighlight={(actuator) => setHighlighted(highlighted === actuator ? null : actuator)}
                  />
                ))}
              </div>
              <span className="text-xs text-muted">
                Tap a joint to highlight it. The gripper is in the recording but not plotted.
                {interventions.length > 0 && ' Shaded spans are interventions, where teleop took over from the policy.'}
              </span>
            </div>
            <div className="flex w-full shrink-0 flex-col gap-3 lg:w-96">
              <ErrorNote error={annotations.error} />
              {annotations.value !== undefined && (
                <Annotations
                  path={path}
                  annotations={annotations.value}
                  onSaved={annotations.reload}
                  ticked={(inspection.value?.t_s.length ?? 0) > 0}
                  t_s={t_s}
                  onSeek={playback.seek}
                />
              )}
            </div>
          </div>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2.5 border-t border-line pt-4">
        <RobotReplay episode={episode} />
        <span className="flex-1" />
        <ExportLeRobot
          sessions={sessions.sessions ?? []}
          episodes={savedEpisodes(sessions.episodes, recording)}
          initial={[episodeKey(episode)]}
        />
        <a
          href={episodeMcapPath(episode.session, episode.index)}
          className="px-2 text-sm font-medium text-muted hover:text-ink"
          download
        >
          Download
        </a>
        {!episode.compressed && <CompressEpisode episode={episode} />}
        <DeleteEpisode episode={episode} onDeleted={onDeleted}>
          Delete
        </DeleteEpisode>
      </div>
    </div>
  )
}

/**
 * Play or pause, the scrubber with each annotation marked where it is pinned and each intervention under the time it
 * spans, and where it stands of how long.
 */
function Scrubber({
  playback,
  duration_s,
  marks,
  interventions,
}: {
  playback: Playback
  duration_s: number
  marks: number[]
  interventions: Schemas['Intervention'][]
}) {
  const { t_s, playing } = playback
  const along = (time: number) => `${(Math.min(Math.max(time, 0), duration_s) / duration_s) * 100}%`
  return (
    <div className="flex items-center gap-3">
      <Button variant="dark" size="icon" aria-label={playing ? 'Pause' : 'Play'} onClick={playback.toggle}>
        {playing ? <Pause /> : <Play />}
      </Button>
      <div className="relative flex flex-1">
        <input
          type="range"
          min={0}
          max={duration_s}
          step={STEP_S}
          value={t_s}
          onChange={(event) => playback.scrub(Number(event.target.value))}
          aria-label="Scrub the episode"
          className="flex-1 accent-accent"
        />
        {duration_s > 0 &&
          marks.map((time, at) => (
            <span
              key={at}
              aria-hidden
              className="pointer-events-none absolute -top-2 h-2 w-0.5 -translate-x-1/2 rounded-full bg-ink"
              style={{ left: along(time) }}
            />
          ))}
        {duration_s > 0 &&
          interventions.map(({ start_s, end_s }) => (
            <span
              key={start_s}
              aria-hidden
              className="pointer-events-none absolute -bottom-2 h-1.5 min-w-1 rounded-full bg-hold"
              style={{ left: along(start_s), right: `calc(100% - ${along(end_s)})` }}
            />
          ))}
      </div>
      <span className="w-24 text-right font-mono text-sm">
        {clockText(t_s)} / {clockText(duration_s)}
      </span>
    </div>
  )
}

/**
 * A camera's frame at `t_s`, asked for once the one before it has arrived, so playing faster than the box reads frames
 * skips some rather than queueing them.
 */
function EpisodeFrame({
  path,
  camera,
  t_s,
  className,
}: {
  path: { session: string; index: number }
  camera: string
  t_s: number
  className?: string
}) {
  const wanted = `/api/v1/episodes/${encodeURIComponent(path.session)}/${path.index}/inspect/frame?camera=${encodeURIComponent(camera)}&t_s=${t_s.toFixed(1)}`
  const [shown, setShown] = useState(wanted)
  const [loading, setLoading] = useState(true)
  if (!loading && wanted !== shown) {
    setLoading(true)
    setShown(wanted)
  }
  return (
    <img
      src={shown}
      alt={`${camera} at ${t_s.toFixed(1)} s`}
      className={className}
      onLoad={() => setLoading(false)}
      onError={() => setLoading(false)}
    />
  )
}

function JointPlot({
  arm,
  label,
  inspection,
  t_s,
  interventions,
  highlighted,
  onHighlight,
}: {
  arm: ArmSeries
  label: string
  inspection: Schemas['EpisodeInspection']
  t_s: number
  interventions: Schemas['Intervention'][]
  highlighted: number | null
  onHighlight: (actuator: number) => void
}) {
  const { t_s: times, q_rad } = inspection
  const duration = inspection.duration_s || 1
  const values = arm.joints.flatMap(({ actuator }) => q_rad.map((sample) => (sample[actuator] ?? 0) * DEGREES))
  const low = Math.min(...values)
  const high = Math.max(...values)
  const span = high - low || 1
  const x = (time: number) => (time / duration) * PLOT_WIDTH
  const y = (degrees: number) => PLOT_HEIGHT - ((degrees - low) / span) * (PLOT_HEIGHT - 8) - 4
  const at = sampleAt(times, t_s)

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold tracking-[0.06em] text-muted">{label}</span>
      <div className="relative rounded-md bg-surface">
        <svg
          viewBox={`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`}
          preserveAspectRatio="none"
          className="block h-24 w-full"
          role="img"
          aria-label={`${arm.arm} joint angles over the episode`}
        >
          {interventions.map(({ start_s, end_s }) => (
            <rect
              key={start_s}
              x={x(start_s)}
              width={x(end_s) - x(start_s)}
              y={0}
              height={PLOT_HEIGHT}
              className="fill-hold"
              fillOpacity={0.25}
            />
          ))}
          {arm.joints.map(({ actuator }, index) => (
            <polyline
              key={actuator}
              fill="none"
              stroke={highlighted === actuator ? HIGHLIGHT : (GRAYS[index] ?? GRAYS.at(-1))}
              strokeWidth={highlighted === actuator ? 3 : 1.6}
              vectorEffect="non-scaling-stroke"
              points={times
                .map((time, sample) => `${x(time)},${y((q_rad[sample]?.[actuator] ?? 0) * DEGREES)}`)
                .join(' ')}
            />
          ))}
          <line
            x1={x(t_s)}
            x2={x(t_s)}
            y1={0}
            y2={PLOT_HEIGHT}
            stroke={HIGHLIGHT}
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(46px,1fr))] gap-1">
        {arm.joints.map(({ actuator, joint }) => (
          <button
            key={actuator}
            type="button"
            onClick={() => onHighlight(actuator)}
            aria-label={`Highlight ${joint}`}
            aria-pressed={highlighted === actuator}
            className={cn(
              'flex cursor-pointer flex-col items-start rounded-[8px] px-1.5 py-1',
              highlighted === actuator ? 'bg-[#fff1ea]' : 'bg-surface'
            )}
          >
            <span className="text-[11px] font-semibold text-muted">{jointShort(joint)}</span>
            <span className="font-mono text-xs">{((q_rad[at]?.[actuator] ?? 0) * DEGREES).toFixed(1)}°</span>
          </button>
        ))}
      </div>
    </div>
  )
}
