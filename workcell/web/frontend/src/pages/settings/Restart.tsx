import { call, client } from '@/api/client'
import { ErrorNote } from '@/components/ErrorNote'
import { Button } from '@/components/ui/Button'
import { useAction } from '@/lib/useAction'

// How long the restarted web app gets to answer again before the page stops waiting for it.
const RESTART_TIMEOUT_MS = 60_000
const POLL_MS = 500

/** A row that restarts the web app, then loads this page afresh from the one that comes back. */
export function Restart() {
  const action = useAction()

  const restart = () =>
    action.run('restart', async () => {
      await call(client.POST('/api/v1/system/restart'))
      await reloadOnceBack()
    })

  return (
    <div className="flex flex-col gap-3 p-5">
      <div className="flex items-start justify-between gap-6">
        <div className="flex flex-col gap-1">
          <span className="font-semibold">Restart the web app</span>
          <p className="max-w-150 text-sm leading-5 text-muted">
            Stops anvil-web and starts it again, which takes a few seconds, so the robot must be deactivated.
          </p>
        </div>
        <Button variant="quiet" size="md" disabled={action.pending !== null} onClick={() => void restart()}>
          {action.pending === 'restart' ? 'Restarting…' : 'Restart'}
        </Button>
      </div>
      <ErrorNote error={action.error} />
    </div>
  )
}

/** Waits for the web app to stop answering and then answer again, and reloads the page from it. */
async function reloadOnceBack() {
  const answers = () =>
    client.GET('/api/v1/system').then(
      ({ response }) => response.ok,
      () => false
    )
  const deadline = Date.now() + RESTART_TIMEOUT_MS
  let stopped = false
  while (Date.now() < deadline) {
    const answered = await answers()
    if (answered && stopped) {
      window.location.reload()
      return
    }
    stopped ||= !answered
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  throw new Error('the web app did not come back within a minute; its log, or journalctl --unit anvil-web, says why')
}
