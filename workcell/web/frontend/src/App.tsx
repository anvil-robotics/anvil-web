import { lazy, Suspense, useEffect } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router'

import { track } from './api/analytics'
import { useReloadOnUpdate } from './api/build'
import { GainRamp } from './components/GainRamp'
import { QuestNote } from './components/QuestNote'
import { RobotRunProvider } from './components/RobotRun'
import { UpdateBanner } from './components/UpdateBanner'
import { HealthModal } from './health/HealthModal'
import { HealthProvider } from './health/HealthProvider'
import { Toasts } from './health/Notices'
import { ControlCenter } from './pages/ControlCenter'
import { NotFound } from './pages/NotFound'
import { SetupGuide } from './pages/SetupGuide'
import { useOpenGuideOnLaunch } from './pages/setup/useOpenGuideOnLaunch'

// Pages an operator opens now and then, so the Control Center does not wait on them.
const Settings = lazy(() => import('./pages/Settings'))
const Developer = lazy(() => import('./pages/Developer'))
const InspectPage = lazy(() => import('./pages/InspectPage'))

export function App() {
  useOpenGuideOnLaunch()
  useReloadOnUpdate()
  usePageViews()
  return (
    <Routes>
      <Route element={<Workcell />}>
        <Route path="/" element={<ControlCenter />} />
        <Route path="/info" element={<ControlCenter />} />
        <Route path="/data" element={<ControlCenter />} />
        <Route path="/cameras" element={<ControlCenter />} />
        <Route path="/heat" element={<ControlCenter />} />
        <Route path="/sim" element={<Navigate to="/" replace />} />
        <Route
          path="/data/:session/:index"
          element={
            <Suspense>
              <InspectPage />
            </Suspense>
          }
        />
        <Route path="/teleop" element={<Navigate to="/" replace />} />
        <Route path="/setup" element={<SetupGuide />} />
        <Route
          path="/settings"
          element={
            <Suspense>
              <Settings />
            </Suspense>
          }
        />
        <Route
          path="/developer"
          element={
            <Suspense>
              <Developer />
            </Suspense>
          }
        />
        <Route path="/sdk" element={<Navigate to="/developer?tab=sdk" replace />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}

/** Says each page the operator opens, as the path it is at. */
function usePageViews() {
  const { pathname } = useLocation()
  useEffect(() => {
    track('Page Viewed', { path: pathname })
  }, [pathname])
}

/**
 * Every page of the workcell, with its health watched and shown over it, the robot's run of Activate or Restart carried
 * across them, the gains' ramp while one runs and what a headset button just did at the bottom, and a newer release,
 * while there is one, across the top.
 */
function Workcell() {
  return (
    <HealthProvider>
      <RobotRunProvider>
        <div className="flex h-full flex-col">
          <UpdateBanner />
          <div className="min-h-0 flex-1">
            <Outlet />
          </div>
        </div>
        <HealthModal />
        <Toasts />
        <div className="pointer-events-none fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 flex-col items-center gap-2">
          <QuestNote />
          <GainRamp />
        </div>
      </RobotRunProvider>
    </HealthProvider>
  )
}
