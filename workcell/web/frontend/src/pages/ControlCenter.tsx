import { useCallback, useMemo, useState } from 'react'
import { useLocation } from 'react-router'

import { FullscreenBar } from '@/components/Fullscreen'
import { FullscreenContext } from '@/components/fullscreenContext'
import { RunNotes } from '@/components/RobotRun'
import { Banner } from '@/health/Banner'
import { useHealth } from '@/health/context'
import { useFullscreen } from '@/lib/useFullscreen'
import { cn } from '@/lib/utils'

import { CamerasTab } from './control/CamerasTab'
import { ControlHeader, ControlTabs, type Tab } from './control/ControlHeader'
import { DataTab } from './control/DataTab'
import { HeatTab } from './control/HeatTab'
import { InfoTab } from './control/InfoTab'
import { PolicyTab } from './control/PolicyTab'
import { SimTab } from './control/SimTab'
import { TeleopTab } from './control/TeleopTab'

/**
 * The Command Center, the one screen: the header with the robot's controls and the health tiles, the one banner for
 * what stopped the robot, then Control, the way
 * the mode drives the robot with the recording beside it, Cameras, at `/cameras`, Robot, at `/info`, or Data, the
 * sessions and episodes on the machine, at `/data`, or Heat, every motor's temperature against its levels, at `/heat`.
 * Control follows the mode: with a policy, its console under the
 * cameras, or under the sim's world in the sim; else the sim's world in the sim, and on the hardware the cameras or the
 * keyboard's own view. What each reads is the page's health, read once for every page. Any tab fills the screen alone, nothing
 * else on it but the way back, where the way in was: Control and Cameras as the view they show, edge to edge.
 */
export function ControlCenter() {
  const { pathname } = useLocation()
  const tab: Tab = pathname.startsWith('/info')
    ? 'info'
    : pathname.startsWith('/data')
      ? 'data'
      : pathname.startsWith('/cameras')
        ? 'cameras'
        : pathname.startsWith('/heat')
          ? 'heat'
          : 'control'
  const { glance, joints, reloadWorkcell } = useHealth()
  const { robot } = glance

  const [fullscreen, setFullscreen] = useState(false)
  const leaveFullscreen = useCallback(() => setFullscreen(false), [])
  const idle = useFullscreen(fullscreen, leaveFullscreen)
  const toggle = useMemo(() => ({ on: fullscreen, toggle: () => setFullscreen((was) => !was) }), [fullscreen])

  return (
    <FullscreenContext.Provider value={toggle}>
      <div className={cn('flex h-full min-h-0 flex-col', idle && 'cursor-none')}>
        {fullscreen ? (
          <FullscreenBar idle={idle} />
        ) : (
          <>
            <ControlHeader glance={glance} onWorkcellChanged={reloadWorkcell} />
            <ControlTabs tab={tab} glance={glance} />
          </>
        )}
        <main
          className={cn(
            'flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto',
            !fullscreen ? 'px-3 pt-3 pb-3' : tab !== 'control' && tab !== 'cameras' && 'px-3 pt-16 pb-3'
          )}
        >
          {!fullscreen && <RunNotes />}
          {!fullscreen && <Banner />}
          {tab === 'control' ? (
            glance.mode?.policy === true ? (
              <PolicyTab glance={glance} fullscreen={fullscreen} idle={idle} />
            ) : robot?.sim === true ? (
              <SimTab glance={glance} fullscreen={fullscreen} />
            ) : (
              <TeleopTab glance={glance} fullscreen={fullscreen} idle={idle} />
            )
          ) : tab === 'cameras' ? (
            <CamerasTab glance={glance} fullscreen={fullscreen} idle={idle} />
          ) : tab === 'data' ? (
            <DataTab glance={glance} />
          ) : tab === 'heat' ? (
            <HeatTab glance={glance} />
          ) : (
            <InfoTab glance={glance} joints={joints} />
          )}
        </main>
      </div>
    </FullscreenContext.Provider>
  )
}
