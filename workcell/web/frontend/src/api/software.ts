import { call, client, type Schemas } from './client'

// The last `updating` the backend could tell, which stands in for an answer it could not.
let lastUpdating: boolean | null = null

/**
 * `status`, its `updating` the last known where systemd left it unanswered: it can while the update keeps systemd busy,
 * which would otherwise read as the update over.
 */
function withKnownUpdating(status: Schemas['SoftwareStatus']): Schemas['SoftwareStatus'] {
  if (status.updating === null) return { ...status, updating: lastUpdating }
  lastUpdating = status.updating
  return status
}

export const loadSoftware = async () => withKnownUpdating(await call(client.GET('/api/v1/system/software')))
/** Has the backend ask PyPI for the newest releases now, rather than answer from the last of its own checks. */
export const checkSoftware = async () => withKnownUpdating(await call(client.POST('/api/v1/system/software/check')))
export const loadNewestBeta = () => call(client.GET('/api/v1/system/software/beta'))
export const loadPort = () => call(client.GET('/api/v1/system/port'))

/** What an update to `release` installs, as the page names it: the newer anvil-web, else the anvil-robotics under it. */
export function newerRelease(release: Pick<Schemas['BetaRelease'], 'latest' | 'sdk_latest'>, installed: string) {
  return release.latest !== null && release.latest !== installed
    ? `anvil-web ${release.latest}`
    : `anvil-robotics ${release.sdk_latest}`
}
