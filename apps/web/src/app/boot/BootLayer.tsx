import { lazy, Suspense, useLayoutEffect } from 'react'
import { loadBootScreen, useBoot } from './boot'
import { dropShell } from './shell-mark'

/**
 * The boot screen and the tour, each its own chunk: the shell of every page carries only this
 * layer and the store (`boot.ts`), and a page that does not boot loads neither.
 */
const BootScreen = lazy(() => loadBootScreen().then((module) => ({ default: module.BootScreen })))
const WelcomeTour = lazy(() =>
  import('./WelcomeTour').then((module) => ({ default: module.WelcomeTour })),
)

/**
 * The layer over the frame: the boot screen, then the welcome tour, as `useBoot` says. While the
 * boot screen's chunk loads, index.html's boot panel stands over the page (`shell-choice.ts`), so the
 * page never shows first; with no boot, that panel goes as the page comes.
 */
export function BootLayer() {
  const phase = useBoot((state) => state.phase)
  useLayoutEffect(() => {
    if (phase !== 'boot') dropShell()
  }, [phase])
  if (phase === 'off') return null
  return <Suspense fallback={null}>{phase === 'boot' ? <BootScreen /> : <WelcomeTour />}</Suspense>
}
