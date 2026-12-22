/**
 * The boot screen and the welcome tour (PRODUCT_SPEC §9). Opening the site at `/` boots the core
 * first: the logo over a core dump that zeroes, loads bots, and runs. `take tour` opens the welcome
 * tour, which ends on the arena's guided first battle; `enter site` goes straight in. The boot shows
 * on every load of `/`, and never on a deep link: a shared replay or bot opens at once.
 */
import { create } from 'zustand'
import { useSettings } from '../../store/settings'
import { hasShell } from './shell-mark'

/** The welcome tour's id in the settings' `coachMarksSeen`. */
export const WELCOME_TOUR = 'welcome'

/** The boot screen's chunk: `armBoot` asks for it at once, and `BootLayer` draws it. */
export const loadBootScreen = () => import('./BootScreen')

/** What the layer over the frame shows: the boot screen, the welcome tour, or nothing. */
export type BootPhase = 'boot' | 'tour' | 'off'

interface BootState {
  phase: BootPhase
  /** Whether the boot screen lets the page under it draw (`usePageHeld`). */
  settled: boolean
  settle: () => void
  /** `enter site` on the boot screen: the page, and the tour is marked seen. */
  skip: () => void
  /** Opens the tour: the boot screen's `take tour`, and the home page's `take the tour`. */
  openTour: () => void
  /** The tour is over, done or skipped: it never shows by itself again. */
  closeTour: () => void
}

function tourSeen(): void {
  useSettings.getState().markCoachSeen(WELCOME_TOUR)
}

export const useBoot = create<BootState>()((set) => ({
  phase: 'off',
  settled: false,
  settle: () => set({ settled: true }),
  skip: () => {
    tourSeen()
    set({ phase: 'off' })
  },
  openTour: () => set({ phase: 'tour' }),
  closeTour: () => {
    tourSeen()
    set({ phase: 'off' })
  },
}))

/**
 * Whether the page under the boot screen waits: until the boot has run its intro, or the visitor goes
 * in. The page's first render, its art, and its pictures took the frames the boot was drawing in.
 */
export function usePageHeld(): boolean {
  return useBoot((state) => state.phase === 'boot' && !state.settled)
}

/**
 * Called once, as the app starts (`main.tsx`): boots when index.html's script has put the boot panel
 * up (`showShell` holds the rule). Tests that render a page never call it, so nothing boots there.
 */
export function armBoot(): void {
  if (!hasShell()) return
  useBoot.setState({ phase: 'boot', settled: false })
  // Asked for now, not once React has drawn the frame around it.
  void loadBootScreen()
}
