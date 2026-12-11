import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Plus, Trash2, X } from 'lucide-react'
import type { ReactNode } from 'react'

import type { Schemas } from '@/api/client'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/Select'
import { cn } from '@/lib/utils'

export type Feature = Schemas['ExportFeature']
type Vector = Schemas['VectorFeature']
type Source = Vector['sources'][number]
type Fields = Schemas['FieldsSource']
type Channel = Schemas['ExportChannel']

const JOINTS: { kind: Schemas['JointsSource']['kind']; label: string; description: string }[] = [
  { kind: 'measured_joints', label: 'Measured joints', description: 'Where the robot measured each joint.' },
  { kind: 'commanded_joints', label: 'Commanded joints', description: 'Where each joint was told to go.' },
]
const PLACEHOLDERS: Record<Feature['kind'], string> = {
  vector: 'observation.wrench',
  intervention: 'intervention',
  video: 'observation.images.wrist',
}
const NS_PER_MS = 1e6
const FIELD =
  'h-11 min-w-0 rounded-sm border border-line-strong bg-card px-3 font-mono text-sm outline-none placeholder:text-subtle focus:border-ink'

/**
 * The columns of the dataset an export writes, each the operator's to rename, refill or remove, and more to add: a
 * column of numbers, filled from the joints and from the fields of any channel the episodes hold, who drove each frame,
 * or a camera's video. `choices` is what the episodes picked offer, `null` until it is known.
 */
export function ExportFeatures({
  features,
  choices,
  onChange,
}: {
  features: Feature[]
  choices: Schemas['ExportChoices'] | null
  onChange: (next: Feature[]) => void
}) {
  const channels = choices?.channels ?? []
  const cameras = choices?.cameras ?? []
  const replace = (at: number, next: Feature) =>
    onChange(features.map((feature, index) => (index === at ? next : feature)))
  const remove = (at: number) => onChange(features.filter((_feature, index) => index !== at))

  return (
    <div className="flex flex-col gap-2" data-testid="lerobot-features">
      <ul className="flex flex-col gap-1.5">
        {features.map((feature, at) => (
          // By place: a column has no name of its own until the operator gives it one, and two may share one meanwhile.
          <li key={at} className="flex flex-col gap-2 rounded-[10px] bg-[#f7f7f5] p-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={cn(FIELD, 'w-80')}
                value={feature.key}
                onChange={(event) => replace(at, { ...feature, key: event.target.value })}
                placeholder={PLACEHOLDERS[feature.kind]}
                aria-label="The column’s name in the dataset"
                autoComplete="off"
                spellCheck={false}
              />
              {feature.kind === 'video' ? (
                <Select
                  value={feature.camera}
                  options={[...new Set([...cameras, feature.camera])].map((camera) => ({
                    value: camera,
                    label: camera,
                  }))}
                  onChange={(camera) => replace(at, { ...feature, camera })}
                  label="Camera"
                  prefix="Video of"
                  className="w-auto min-w-52 flex-1"
                />
              ) : feature.kind === 'intervention' ? (
                <span className="min-w-52 flex-1 text-sm text-muted">
                  Whether teleop drove each frame, rather than the policy.
                </span>
              ) : (
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  {feature.sources.map((source, index) => (
                    <SourceChip
                      key={index}
                      source={source}
                      onRemove={() =>
                        replace(at, { ...feature, sources: feature.sources.filter((_source, i) => i !== index) })
                      }
                    />
                  ))}
                  <AddSource
                    channels={channels}
                    onAdd={(source) => replace(at, { ...feature, sources: [...feature.sources, source] })}
                  />
                </span>
              )}
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Leave ${feature.key || 'this column'} out of the dataset`}
                title="Leave out"
                onClick={() => remove(at)}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
            {feature.kind === 'vector' &&
              feature.sources.map(
                (source, index) =>
                  source.kind === 'fields' && (
                    <FieldsPick
                      key={index}
                      source={source}
                      channel={channels.find((channel) => channel.topic === source.topic)}
                      onChange={(next) =>
                        replace(at, {
                          ...feature,
                          sources: feature.sources.map((was, i) => (i === index ? next : was)),
                        })
                      }
                    />
                  )
              )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="quiet"
          size="sm"
          onClick={() => onChange([...features, { kind: 'vector', key: '', sources: [] }])}
        >
          <Plus className="size-4" />
          Numbers
        </Button>
        <Button
          variant="quiet"
          size="sm"
          disabled={features.some((feature) => feature.kind === 'intervention')}
          onClick={() => onChange([...features, { kind: 'intervention', key: 'intervention' }])}
        >
          <Plus className="size-4" />
          Intervention
        </Button>
        <Menu
          trigger={
            <Button variant="quiet" size="sm" disabled={cameras.length === 0}>
              <Plus className="size-4" />
              Camera
            </Button>
          }
        >
          {cameras.map((camera) => (
            <MenuItem
              key={camera}
              label={camera}
              onSelect={() => onChange([...features, { kind: 'video', key: `observation.images.${camera}`, camera }])}
            />
          ))}
        </Menu>
      </div>
    </div>
  )
}

/** One thing a column of numbers is filled from, and its way out. */
function SourceChip({ source, onRemove }: { source: Source; onRemove: () => void }) {
  const label = source.kind === 'fields' ? source.topic : JOINTS.find((joints) => joints.kind === source.kind)?.label
  return (
    <span className="flex h-11 items-center gap-1 rounded-sm border border-line-strong bg-card pr-1 pl-3 text-sm font-semibold">
      <span className={cn(source.kind === 'fields' && 'font-mono')}>{label}</span>
      <button
        type="button"
        aria-label={`Take ${label} out of the column`}
        onClick={onRemove}
        className="flex size-9 cursor-pointer items-center justify-center rounded-sm hover:bg-surface"
      >
        <X className="size-4" />
      </button>
    </span>
  )
}

/**
 * Which numbers of a channel's messages a column takes, each pressed in or out, in the order pressed, and how old its
 * newest message may be before a frame is left out; a field named that the episodes' channel does not hold stays shown,
 * to press out.
 */
function FieldsPick({
  source,
  channel,
  onChange,
}: {
  source: Fields
  channel: Channel | undefined
  onChange: (next: Fields) => void
}) {
  const offered = [...new Set([...(channel?.fields ?? []), ...source.paths])]
  const toggle = (path: string) =>
    onChange({
      ...source,
      paths: source.paths.includes(path) ? source.paths.filter((had) => had !== path) : [...source.paths, path],
    })
  return (
    <div className="flex flex-wrap items-center gap-1.5 pl-1 text-sm">
      <span className="font-mono text-muted">{source.topic}</span>
      {offered.map((path) => (
        <button
          key={path}
          type="button"
          aria-pressed={source.paths.includes(path)}
          onClick={() => toggle(path)}
          className={cn(
            'h-9 cursor-pointer rounded-sm px-2.5 font-mono text-[13px]',
            source.paths.includes(path) ? 'bg-ink text-white' : 'border border-line-strong bg-card hover:bg-surface'
          )}
        >
          {path}
        </button>
      ))}
      <label className="ml-auto flex items-center gap-2 text-muted">
        Stale after
        <input
          type="number"
          min={0}
          className={cn(FIELD, 'h-9 w-24')}
          value={source.max_age_ns == null ? '' : source.max_age_ns / NS_PER_MS}
          onChange={(event) =>
            onChange({
              ...source,
              max_age_ns: event.target.value === '' ? null : Math.round(Number(event.target.value) * NS_PER_MS),
            })
          }
          placeholder="auto"
          aria-label={`How old the newest message on ${source.topic} may be, in milliseconds`}
        />
        ms
      </label>
    </div>
  )
}

/** What a column of numbers can be filled from: the joints, then each channel, the operator's own ahead of the robot's. */
function AddSource({ channels, onAdd }: { channels: Channel[]; onAdd: (source: Source) => void }) {
  const topics = (logged: boolean) =>
    channels
      .filter((channel) => channel.logged === logged)
      .map((channel) => (
        <MenuItem
          key={channel.topic}
          label={channel.topic}
          mono
          description={channel.refused ?? (channel.fields.length === 0 ? 'No numbers in it.' : undefined)}
          disabled={channel.refused !== null || channel.fields.length === 0}
          // A channel a program logged is there to be exported, so all of it is taken; the robot's own hold far more
          // than a dataset wants, so each number is picked.
          onSelect={() => onAdd({ kind: 'fields', topic: channel.topic, paths: logged ? channel.fields : [] })}
        />
      ))
  const [own, robots] = [topics(true), topics(false)]
  return (
    <Menu
      trigger={
        <Button variant="quiet" size="sm" aria-label="Add what fills the column">
          <Plus className="size-4" />
          Add
        </Button>
      }
    >
      {JOINTS.map((joints) => (
        <MenuItem
          key={joints.kind}
          label={joints.label}
          description={joints.description}
          onSelect={() => onAdd({ kind: joints.kind })}
        />
      ))}
      {own.length > 0 && <DropdownMenu.Label className="px-3 pt-2 text-xs text-muted">Your data</DropdownMenu.Label>}
      {own}
      {robots.length > 0 && (
        <DropdownMenu.Label className="px-3 pt-2 text-xs text-muted">Recorded by the robot</DropdownMenu.Label>
      )}
      {robots}
    </Menu>
  )
}

function Menu({ trigger, children }: { trigger: ReactNode; children: ReactNode }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          className="z-50 flex max-h-[min(420px,var(--radix-dropdown-menu-content-available-height))] min-w-52 flex-col overflow-y-auto rounded-lg border border-line bg-card p-1.5 shadow-xl"
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function MenuItem({
  label,
  description,
  mono = false,
  disabled = false,
  onSelect,
}: {
  label: string
  description?: string
  mono?: boolean
  disabled?: boolean
  onSelect: () => void
}) {
  return (
    <DropdownMenu.Item
      disabled={disabled}
      onSelect={onSelect}
      className="flex cursor-pointer flex-col gap-0.5 rounded-sm px-3 py-2 outline-none data-disabled:cursor-not-allowed data-highlighted:bg-surface"
    >
      <span className={cn('text-sm font-semibold', mono && 'font-mono', disabled && 'text-muted')}>{label}</span>
      {description !== undefined && <span className="max-w-80 text-[13px] text-muted">{description}</span>}
    </DropdownMenu.Item>
  )
}
