import { type ComponentType, lazy as reactLazy } from 'react'

// A part that fails to load is fetched again only by a reload, as a page keeps the failure of each import it asks for.
// It may be gone from the box, an update having replaced the build, or the connection to the box dropped. Once only: a
// part that fails again soon after is said on the page rather than reloaded for ever.
const RELOADED_AT = 'anvil.preload-reload-at'
const RELOAD_AGAIN_AFTER_MS = 60_000

/** React's `lazy`, for a part of the page that loads on demand, reloading the page when it fails to. */
export function lazy<P>(load: () => Promise<{ default: ComponentType<P> }>) {
  return reactLazy(async () => {
    try {
      return await load()
    } catch (error) {
      if (Date.now() - Number(sessionStorage.getItem(RELOADED_AT) ?? 0) < RELOAD_AGAIN_AFTER_MS) throw error
      sessionStorage.setItem(RELOADED_AT, String(Date.now()))
      window.location.reload()
      // Waiting, as the page goes: a part drawn or an error said now would be gone with it, and reported for nothing.
      return new Promise<never>(() => undefined)
    }
  })
}
