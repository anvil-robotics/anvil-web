import { call, client, errorText } from '@/api/client'
import { Button } from '@/components/ui/Button'
import { useAction } from '@/lib/useAction'

/**
 * Restart, for an arm's CAN link that stopped passing frames: holds the arms where they are, then restarts each link
 * the robot names, saying why when that did not bring its drives back.
 */
export function RestartCanLinks() {
  const action = useAction()
  return (
    <span className="flex flex-col items-start gap-1">
      <Button
        variant="danger"
        size="sm"
        disabled={action.pending !== null}
        onClick={() => void action.run('restart', () => call(client.POST('/api/v1/robot/restart-links')))}
      >
        {action.pending === null ? 'Restart' : 'Restarting…'}
      </Button>
      {action.error !== null && <span className="max-w-64 text-xs">{errorText(action.error)}</span>}
    </span>
  )
}
