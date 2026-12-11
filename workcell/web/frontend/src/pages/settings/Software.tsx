import { CircleArrowUp, CircleCheck, CloudOff, Download, RefreshCw, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'

import { call, client, orAskPassword, type Schemas } from '@/api/client'
import { checkSoftware, loadNewestBeta, loadPort, loadSoftware, newerRelease } from '@/api/software'
import { CopyLine } from '@/components/CopyLine'
import { ErrorNote } from '@/components/ErrorNote'
import { PasswordDialog } from '@/components/PasswordDialog'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Spinner } from '@/components/ui/Spinner'
import { useAction } from '@/lib/useAction'
import { usePoll } from '@/lib/usePoll'
import { cn } from '@/lib/utils'

import { useLoaded } from '../robot-info/data'

import { Port } from './Port'
import { Restart } from './Restart'

type Status = Schemas['SoftwareStatus']

// How often the page asks how an update is going; the backend restarts at its end, so some asks go unanswered.
const UPDATE_POLL_MS = 2000

/**
 * The releases this machine runs, checked against PyPI as the page opens, the update where that found a newer one, and
 * the newest beta for whoever asks; then the web app's port and restart, and the file for support.
 */
export function Software() {
  const [status, setStatus] = useState<Status | undefined>(undefined)
  const [loadError, setLoadError] = useState<unknown>(null)
  // PyPI is asked as the page opens, so what it offers is never older than the visit.
  const [checking, setChecking] = useState(true)
  const port = useLoaded(loadPort)
  const action = useAction()
  // What the password is asked for: the update, to the newest beta or not.
  const [asking, setAsking] = useState<{ betas: boolean } | null>(null)
  // The newest release, betas among them, once asked for: PyPI is asked only then.
  const [beta, setBeta] = useState<Schemas['BetaRelease'] | null>(null)
  // The release the machine ran when the update started: the page reloads into the new one once the backend reports it.
  const [updatingFrom, setUpdatingFrom] = useState<string | null>(null)
  // What the update this page started installs: the newest final release, or the newest beta, which the status omits.
  const [updatingTo, setUpdatingTo] = useState<string | null>(null)
  // Until the backend says it is done: unanswered while it restarts, it keeps the last answer, which said running.
  const updating = status?.updating === true

  const load = useCallback(
    () =>
      loadSoftware().then((loaded) => {
        setStatus(loaded)
        setLoadError(null)
      }, setLoadError),
    []
  )
  const check = useCallback(async () => {
    setChecking(true)
    try {
      setStatus(await checkSoftware())
    } catch {
      // PyPI did not answer, which the status then says, beside what is installed.
      await load()
    } finally {
      setChecking(false)
    }
  }, [load])
  // What is installed first, which the backend knows at once, then PyPI's answer.
  useEffect(() => void load().then(check), [load, check])
  usePoll(load, updating ? UPDATE_POLL_MS : null)
  // Done and on the old release is a failed update, which the log below says the why of.
  useEffect(() => {
    if (updatingFrom !== null && status !== undefined && status.installed !== updatingFrom) window.location.reload()
  }, [updatingFrom, status])

  const update = useCallback(
    async (password: string | null, betas: boolean) => {
      const started = await call(client.POST('/api/v1/system/software/update', { body: { password, betas } }))
      setUpdatingFrom(started.installed)
      setUpdatingTo(newerRelease(betas && beta !== null ? beta : started, started.installed))
      setStatus(started)
    },
    [beta]
  )

  const startUpdate = (betas: boolean) =>
    void action
      .run('update', () =>
        orAskPassword(
          () => update(null, betas),
          () => setAsking({ betas })
        )
      )
      // Refused as up to date, say, by a backend that asked PyPI again: the page then shows what it found.
      .then((started) => {
        if (!started) void load()
      })

  const busy = checking || updating || action.pending !== null
  const canUpdate = status?.command === null
  const state = status === undefined ? null : summarize(status, checking, updatingTo)

  return (
    <div className="flex flex-col gap-4">
      <Card className="gap-0 divide-y divide-line p-0">
        <div className="flex flex-col gap-4 p-5">
          {/* As tall while the first answer comes as once it has, so nothing below moves. */}
          <div className="flex min-h-16 items-center gap-4">
            {state !== null && (
              <>
                <span className={cn('flex size-12 shrink-0 items-center justify-center rounded-md', state.tile)}>
                  {state.icon === null ? <Spinner className="size-6" /> : <state.icon className="size-6" />}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5" role="status">
                  <span className="text-[19px] leading-6 font-semibold">{state.title}</span>
                  <p className="max-w-150 text-sm leading-5 text-muted">{state.detail}</p>
                </div>
                {/* Update only where the check found a release to update to; otherwise the check again. */}
                {updating ? null : status?.update_available && !checking && canUpdate ? (
                  <Button variant="primary" size="md" disabled={busy} onClick={() => startUpdate(false)}>
                    <CircleArrowUp />
                    Update
                  </Button>
                ) : (
                  <Button variant="quiet" size="md" disabled={busy} onClick={() => void check()}>
                    <RefreshCw className={cn('size-4', checking && 'animate-spin')} />
                    {checking ? 'Checking…' : 'Check again'}
                  </Button>
                )}
              </>
            )}
          </div>
          {status?.update_available && !checking && !updating && status.command !== null && (
            <CopyLine text={status.command} label="the update command" />
          )}
          <ErrorNote error={loadError ?? action.error} />
        </div>
        {status !== undefined && (
          <dl className="grid grid-cols-2 divide-x divide-line">
            <Release name="anvil-web" about="This web app" installed={status.installed} latest={status.latest} />
            <Release name="anvil-robotics" about="The SDK under it" installed={status.sdk} latest={status.sdk_latest} />
          </dl>
        )}
        {status !== undefined && (
          <Row
            title="Beta releases"
            detail={
              status.betas
                ? 'This computer runs a beta, so the check above takes betas in, until one carries it to the next final release.'
                : betaSummary(beta, status.installed)
            }
          >
            {!status.betas && (
              <Button
                variant="quiet"
                size="md"
                disabled={busy}
                onClick={() => void action.run('beta', async () => setBeta(await loadNewestBeta()))}
              >
                {action.pending === 'beta' ? 'Checking…' : 'Check for a beta'}
              </Button>
            )}
            {beta?.update_available === true && canUpdate && !status.betas && (
              <Button variant="primary" size="md" disabled={busy} onClick={() => startUpdate(true)}>
                Update to the beta
              </Button>
            )}
          </Row>
        )}
        {(status?.log.length ?? 0) > 0 && (
          <details open={updating} className="px-5 py-4">
            <summary className="cursor-pointer text-sm font-medium text-muted">The last update&rsquo;s log</summary>
            <pre className="mt-3 max-h-60 overflow-auto rounded-sm bg-surface p-3 font-mono text-xs leading-5">
              {status?.log.join('\n')}
            </pre>
          </details>
        )}
      </Card>
      {/* Together once the port has answered, so the rows under it do not move as it loads. */}
      {(port.value !== undefined || port.error !== null) && (
        <>
          <Card className="gap-0 divide-y divide-line p-0">
            {port.value !== undefined && <Port status={port.value} />}
            <Restart />
          </Card>
          <Card className="gap-0 p-0">
            <Row
              title="Diagnostics for Anvil support"
              detail="The web app’s logs, its versions, the CAN links, the cameras and the saved settings, in one file to send when something goes wrong. Gathering it takes a few seconds."
            >
              <Button asChild variant="quiet" size="md">
                <a href="/api/v1/system/diagnostics" download>
                  <Download className="size-4" />
                  Download
                </a>
              </Button>
            </Row>
          </Card>
          <ErrorNote error={port.error} />
        </>
      )}
      <PasswordDialog
        open={asking !== null}
        title={asking?.betas ? 'Update to the beta' : 'Update'}
        description="This runs as root, so it takes your password on the robot’s computer. It is handed to sudo and kept nowhere."
        confirm="Update"
        onSubmit={(password) => update(password, asking?.betas ?? false)}
        onClose={() => setAsking(null)}
      />
    </div>
  )
}

/** Where the software stands, in a line and the sentence under it, with the icon and its colors; no icon is the spinner. */
function summarize(
  status: Status,
  checking: boolean,
  updatingTo: string | null
): { title: string; detail: string; icon: LucideIcon | null; tile: string } {
  if (status.updating) {
    return {
      title: updatingTo === null ? 'Updating…' : `Updating to ${updatingTo}…`,
      detail: 'The web app restarts into the new release, and this page reloads once it is back.',
      icon: null,
      tile: 'bg-surface text-ink',
    }
  }
  if (checking) {
    return {
      title: 'Checking for updates…',
      detail: 'Asking PyPI for the newest release.',
      icon: null,
      tile: 'bg-surface text-ink',
    }
  }
  if (status.update_available) {
    return {
      title: `${newerRelease(status, status.installed)} is available`,
      detail:
        status.command === null
          ? 'Updating restarts the web app, so the robot must be deactivated.'
          : 'Installed some other way than uv tool, so the page cannot update it. This does:',
      icon: CircleArrowUp,
      tile: 'bg-accent/10 text-accent',
    }
  }
  if (status.latest === null) {
    return {
      title: 'Could not check for updates',
      detail: 'PyPI did not answer. Check the internet connection of the robot’s computer, then check again.',
      icon: CloudOff,
      tile: 'bg-warn-bg text-warn',
    }
  }
  return {
    title: 'Up to date',
    detail: `anvil-web ${status.installed} is the newest release${status.betas ? ', betas included' : ''}.`,
    icon: CircleCheck,
    tile: 'bg-ok-bg text-ok',
  }
}

/** One package: the release installed, and the newer one PyPI has where it has one. */
function Release({
  name,
  about,
  installed,
  latest,
}: {
  name: string
  about: string
  installed: string
  latest: string | null
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-4">
      <dt className="flex min-w-0 flex-col">
        <span className="font-mono text-sm font-medium">{name}</span>
        <span className="text-xs text-muted">{about}</span>
      </dt>
      <dd className="flex items-center gap-2 font-mono text-sm">
        {installed}
        {latest !== null && latest !== installed && (
          <span className="rounded-full bg-accent/10 px-2.5 py-1 font-semibold text-ink">→ {latest}</span>
        )}
      </dd>
    </div>
  )
}

/** A setting on a line of a card: what it is, a sentence about it, and its controls at the end. */
function Row({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-5">
      <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
        <span className="font-semibold">{title}</span>
        <p className="max-w-150 text-sm leading-5 text-muted">{detail}</p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">{children}</div>
    </div>
  )
}

/** What checking for a beta found, in a line; before it, what a beta is. */
function betaSummary(beta: Schemas['BetaRelease'] | null, installed: string): string {
  if (beta === null) return 'Releases ahead of the final ones, to try what is coming.'
  if (!beta.update_available) return `Nothing newer than anvil-web ${installed}, betas included.`
  return `${newerRelease(beta, installed)} is the newest, betas included.`
}
