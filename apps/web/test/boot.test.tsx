import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { http } from 'msw'
import { useDom, window } from '../../../packages/ui/test/dom'
import { BOOT_LOG } from '../src/app/boot/BootPanel'
import { armBoot, useBoot, WELCOME_TOUR } from '../src/app/boot/boot'
import { bootShellHtml } from '../src/app/boot/shell'
import {
  BOOT_PARAM,
  CHOICE_MARK,
  SHELL_ID,
  showShell,
  takeShellChoice,
} from '../src/app/boot/shell-choice'
import { dropShell, SHELL_MARK } from '../src/app/boot/shell-mark'
import { TOUR_STEPS } from '../src/app/boot/tour-steps'
import { INTRO_SEED } from '../src/features/arena/intro'
import { ARENA_TOUR } from '../src/features/arena/tour'
import { stringifySearch } from '../src/router'
import { routeTree } from '../src/routeTree.gen'
import { useSettings } from '../src/store/settings'
import { testQueryClient, useApiServer } from './api-server'

useDom()
// The pages' reads never answer: the boot and the tour need none.
useApiServer(http.all('*/api/*', () => new Promise<never>(() => {})))
window.scrollTo = () => {}

beforeEach(() => {
  // Reduced motion: the boot log shows whole, and `enter` goes at once, with no fade.
  useSettings.setState({ coachMarksSeen: [], motion: 'reduce' })
  useBoot.setState({ phase: 'off', settled: false })
  window.sessionStorage.clear()
})

afterEach(() => {
  // The stores outlive the file: the next file's pages must not open under a boot or a tour.
  useBoot.setState({ phase: 'off' })
  useSettings.setState({ coachMarksSeen: [], motion: 'system' })
  window.history.replaceState(null, '', '/')
})

async function open(path = '/') {
  const router = createRouter({
    routeTree,
    context: { queryClient: testQueryClient() },
    history: createMemoryHistory({ initialEntries: [path] }),
    stringifySearch,
  })
  render(
    <QueryClientProvider client={router.options.context.queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await act(() => router.load())
  return router
}

describe('the boot panel of index.html', () => {
  const app = window.document
  /** The page as index.html starts it at `path`: the template, and `showShell` run. */
  function start(path: string) {
    window.history.replaceState(null, '', path)
    const [template = ''] = bootShellHtml().split('<script>')
    app.body.insertAdjacentHTML('afterbegin', template)
    showShell({ id: SHELL_ID, mark: SHELL_MARK, choice: CHOICE_MARK, param: BOOT_PARAM })
    return app.querySelector<HTMLElement>(`[${SHELL_MARK}]`)
  }
  afterEach(() => {
    dropShell()
    takeShellChoice()
    app.getElementById(SHELL_ID)?.remove()
  })

  /** As `navigator.webdriver` says of a browser a script drives. */
  function drive() {
    Object.defineProperty(navigator, 'webdriver', { value: true, configurable: true })
  }
  afterEach(() => void Reflect.deleteProperty(navigator, 'webdriver'))

  it('boots every load of `/`, with `enter site` focused', () => {
    for (let load = 0; load < 2; load++) {
      useBoot.setState({ phase: 'off' })
      expect(start('/')?.textContent).toContain('ASM BOTS')
      expect(app.activeElement?.textContent).toBe('enter site')
      armBoot()
      expect(useBoot.getState().phase).toBe('boot')
      dropShell()
      app.getElementById(SHELL_ID)?.remove()
    }
  })

  it('never on a deep link, whatever it asks', () => {
    expect(start('/arena?boot=1')).toBeNull()
    armBoot()
    expect(useBoot.getState().phase).toBe('off')
  })

  it('never for a driven browser, unless `?boot=1` asks', () => {
    drive()
    expect(start('/')).toBeNull()
    armBoot()
    expect(useBoot.getState().phase).toBe('off')
    app.getElementById(SHELL_ID)?.remove()
    expect(start('/?boot=1')).not.toBeNull()
    armBoot()
    expect(useBoot.getState().phase).toBe('boot')
  })

  it('takes `?boot=1` off the URL and keeps the rest', () => {
    start('/?boot=1&x=2#top')
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(
      '/?x=2#top',
    )
  })

  it('draws what the boot screen draws: its panel, before a line is logged', async () => {
    const shell = start('/')
    const panel = (box: Element | null | undefined) =>
      [...(box?.querySelectorAll('button, p, li, span') ?? [])].map(
        (part) => `${part.tagName} ${part.className} ${part.textContent}`,
      )
    const drawn = panel(shell).map((part) => part.replace(' invisible', ''))
    useBoot.setState({ phase: 'boot' })
    await open()
    // The boot screen took its place.
    expect(app.querySelector(`[${SHELL_MARK}]`)).toBeNull()
    expect(panel(screen.getByRole('dialog', { name: 'asm bots' }))).toEqual(drawn)
  })

  for (const [name, press, phase] of [
    ['enter site', () => fireEvent.click(within(app.body).getByText('enter site')), 'off'],
    ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' }), 'off'],
    ['take tour', () => fireEvent.click(within(app.body).getByText('take tour')), 'tour'],
  ] as const) {
    it(`keeps a press made before the app came: ${name}`, async () => {
      start('/')
      press()
      armBoot()
      // The panel stands until the app has a page to show in its place.
      expect(app.querySelector(`[${SHELL_MARK}]`)).not.toBeNull()
      await open()
      expect(useBoot.getState().phase).toBe(phase)
      expect(app.querySelector(`[${SHELL_MARK}]`)).toBeNull()
    })
  }
})

describe('the page under the boot screen', () => {
  it('waits for the boot to settle, or for the visitor to go in', async () => {
    useSettings.setState({ motion: 'full' })
    useBoot.setState({ phase: 'boot', settled: false })
    await open()
    expect(screen.queryByRole('region', { name: 'how it works', hidden: true })).toBeNull()
    act(() => useBoot.getState().settle())
    expect(await screen.findByRole('region', { name: 'how it works', hidden: true })).toBeTruthy()
  })
})

describe('the boot screen', () => {
  it('shows the logo, the boot log, and `enter site` with the focus, over an inert page', async () => {
    useBoot.setState({ phase: 'boot' })
    await open()
    const boot = screen.getByRole('dialog', { name: 'asm bots' })
    expect(boot.textContent).toContain('ASM BOTS')
    const log = within(boot).getByRole('list', { name: 'boot log' })
    expect(within(log).getAllByRole('listitem')).toHaveLength(BOOT_LOG.length)
    expect(log.textContent).toContain('zeroing core')
    const enter = within(boot).getByRole('button', { name: 'enter site' })
    expect(document.activeElement).toBe(enter)
    expect(within(boot).getByRole('button', { name: 'take tour' })).toBeTruthy()
  })

  it('`change theme` lists the themes; the arrows and a click choose one, stored, and the boot stays', async () => {
    useBoot.setState({ phase: 'boot' })
    useSettings.getState().setTheme('sentinel')
    await open()
    const boot = screen.getByRole('dialog', { name: 'asm bots' })
    const trigger = within(boot).getByRole('button', { name: 'change theme' })
    fireEvent.click(trigger)
    const list = within(boot).getByRole('radiogroup', { name: 'theme' })
    const chosen = within(list).getByRole('radio', { name: 'sentinel' })
    expect(chosen.getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(chosen)
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(document.documentElement.dataset.theme).toBe('amber')
    expect(window.localStorage.getItem('theme')).toBe('amber')
    // The list's Escape closes the list, not the boot screen.
    fireEvent.keyDown(list, { key: 'Escape' })
    expect(within(boot).queryByRole('radiogroup')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    fireEvent.click(trigger)
    fireEvent.click(within(boot).getByRole('radio', { name: 'paper' }))
    expect(useSettings.getState().theme).toBe('paper')
    expect(screen.getByRole('dialog', { name: 'asm bots' })).toBeTruthy()
    useSettings.getState().setTheme('sentinel')
  })

  it('first visit: `take tour` opens the tour, which walks the site and ends on the first battle', async () => {
    useBoot.setState({ phase: 'boot' })
    const router = await open()
    const boot = screen.getByRole('dialog', { name: 'asm bots' })
    fireEvent.click(within(boot).getByRole('button', { name: 'take tour' }))
    expect(screen.queryByRole('dialog', { name: 'asm bots' })).toBeNull()
    const tour = await screen.findByRole('dialog', { name: 'the tour' })
    const n = TOUR_STEPS.length
    expect(tour.textContent).toContain(`1 / ${n} · welcome`)
    // Back is off on the first step; next and the arrow keys walk the steps.
    expect(within(tour).getByRole('button', { name: 'back' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(within(tour).getByRole('button', { name: 'next' }))
    expect(tour.textContent).toContain(`2 / ${n} · the pages`)
    expect(tour.getAttribute('data-tour-step')).toBe('nav')
    fireEvent.keyDown(tour, { key: 'ArrowLeft' })
    expect(tour.textContent).toContain(`1 / ${n} · welcome`)
    // Each step goes to its page: the roster's step, to the arena with the intro's bots picked.
    const roster = TOUR_STEPS.findIndex((step) => step.id === 'arena-roster')
    await act(async () => {
      for (let i = 0; i < roster; i++) fireEvent.keyDown(tour, { key: 'ArrowRight' })
    })
    expect(tour.getAttribute('data-tour-step')).toBe('arena-roster')
    expect(router.state.location.pathname).toBe('/arena')
    expect(router.state.location.search).toMatchObject({ b: 'roster:dwarf,roster:imp' })
    await act(async () => {
      for (let i = 0; i < n; i++) fireEvent.keyDown(tour, { key: 'ArrowRight' })
    })
    expect(tour.textContent).toContain(`${n} / ${n} · where everything is`)
    expect(router.state.location.pathname).toBe('/')
    // The last step lists every page, and hands over to the arena's intro.
    const pages = within(tour).getByRole('list', { name: 'the pages' })
    expect(
      within(pages)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringContaining('home'),
      expect.stringContaining('arena'),
      expect.stringContaining('editor'),
      expect.stringContaining('tournaments'),
      expect.stringContaining('hills'),
      expect.stringContaining('stats'),
      expect.stringContaining('docs'),
    ])
    expect(within(tour).queryByRole('button', { name: 'skip the tour' })).toBeNull()
    await act(async () => {
      fireEvent.click(within(tour).getByRole('button', { name: 'watch the first battle' }))
    })
    expect(screen.queryByRole('dialog', { name: 'the tour' })).toBeNull()
    // The whole tour seen: the arena's own first-visit marks have nothing left to say.
    expect(useSettings.getState().coachMarksSeen).toEqual(
      expect.arrayContaining([WELCOME_TOUR, ARENA_TOUR]),
    )
    expect(router.state.location.pathname).toBe('/arena')
    // The arena took `?intro` and loaded the intro's fight: Dwarf vs Imp at its seed.
    expect(router.state.location.search).toMatchObject({
      b: 'roster:dwarf,roster:imp',
      seed: INTRO_SEED,
    })
  })

  it("`skip the tour` puts it away where it stands, and the page's own marks stay", async () => {
    useBoot.setState({ phase: 'tour' })
    await open()
    const tour = await screen.findByRole('dialog', { name: 'the tour' })
    fireEvent.click(within(tour).getByRole('button', { name: 'skip the tour' }))
    expect(screen.queryByRole('dialog', { name: 'the tour' })).toBeNull()
    expect(useSettings.getState().coachMarksSeen).toEqual([WELCOME_TOUR])
  })

  it('`enter site` goes in and puts the tour away for good', async () => {
    useBoot.setState({ phase: 'boot' })
    await open()
    const boot = screen.getByRole('dialog', { name: 'asm bots' })
    fireEvent.click(within(boot).getByRole('button', { name: 'enter site' }))
    expect(useBoot.getState().phase).toBe('off')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(useSettings.getState().coachMarksSeen).toContain(WELCOME_TOUR)
  })

  it('a returning user gets the same choice, and `take tour` opens the tour again', async () => {
    useSettings.setState({ coachMarksSeen: [WELCOME_TOUR] })
    useBoot.setState({ phase: 'boot' })
    await open()
    const boot = screen.getByRole('dialog', { name: 'asm bots' })
    expect(within(boot).getByRole('button', { name: 'enter site' })).toBeTruthy()
    fireEvent.click(within(boot).getByRole('button', { name: 'take tour' }))
    expect(await screen.findByRole('dialog', { name: 'the tour' })).toBeTruthy()
  })

  it('Escape on the tour skips it', async () => {
    useBoot.setState({ phase: 'tour' })
    await open()
    const tour = await screen.findByRole('dialog', { name: 'the tour' })
    fireEvent.keyDown(tour, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'the tour' })).toBeNull()
    expect(useSettings.getState().coachMarksSeen).toContain(WELCOME_TOUR)
  })

  it("the home page's `take the tour` opens it again", async () => {
    useSettings.setState({ coachMarksSeen: [WELCOME_TOUR] })
    await open()
    const how = await screen.findByRole('region', { name: 'how it works' })
    // The six parts of the site, then the game's four ideas: the core, write, fight, climb.
    expect(within(how).getAllByRole('heading', { level: 3 })).toHaveLength(10)
    const banner = screen.getByRole('region', { name: 'ASM BOTS' })
    fireEvent.click(within(banner).getByRole('button', { name: 'take the tour' }))
    expect(await screen.findByRole('dialog', { name: 'the tour' })).toBeTruthy()
  })
})
