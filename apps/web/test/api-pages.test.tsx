/**
 * The read API's hooks (`src/api`) and the pages that draw them, with `msw` for the Worker: the
 * hills list, a hill, a bot, a profile, and the home page's panels, loading, loaded, and refused.
 */
import { describe, expect, it } from 'bun:test'
import { fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { useDom, window } from '../../../packages/ui/test/dom'
import { ApiRequestError, apiGet, shouldRetry } from '../src/api/client'
import { useHills, useReplay } from '../src/api/queries'
import {
  HomePage,
  lastChampionship,
  nextChampionship,
  nextChampionships,
} from '../src/app/HomePage'
import { BotPage } from '../src/features/bots/BotPage'
import { HillPage } from '../src/features/hills/HillPage'
import { HillsPage } from '../src/features/hills/HillsPage'
import { longAgo } from '../src/features/hills/links'
import { matchScore, matchTitle, matchWinner } from '../src/features/hills/MatchesTable'
import { hillOrder, rules } from '../src/features/hills/rules'
import { ProfilePage } from '../src/features/profile/ProfilePage'
import { answer, hang, refuse, renderAt, useApiServer, WithQueries } from './api-server'
import {
  CONFIG,
  DWARF,
  DWARF_ACTIVITY,
  DWARF_DETAIL,
  HILLS,
  KEY,
  MAIN_DETAIL,
  MATCHES,
  NO_STATS,
  OVERVIEW,
  SYSTEM,
  TOURNAMENTS,
  WEEKLY_9,
} from './fixtures/api'

useDom()
window.scrollTo = () => {}

const server = useApiServer(
  answer('/hills', HILLS),
  answer('/hills/main', MAIN_DETAIL),
  answer('/hills/main/matches', MATCHES),
  answer('/hills/main/history', { events: [] }),
  answer('/hills/overview', OVERVIEW),
  answer('/bots/roster-dwarf', DWARF_DETAIL),
  answer('/bots/roster-dwarf/activity', DWARF_ACTIVITY),
  answer('/bots/roster-dwarf/versions/1', {
    version: { ...DWARF_DETAIL.versions[0], source: 'start: jmp $\n' },
  }),
  answer('/users/system', SYSTEM),
  answer('/tournaments', TOURNAMENTS),
  answer('/tournaments/t9', {
    tournament: WEEKLY_9,
    entrants: [MAIN_DETAIL.standings[0]?.bot],
    matches: [],
  }),
)

const KEY_DAY = '2026-09-01T00:00:00.000Z'

const cells = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    )

describe('apiGet', () => {
  it('reads a response through its schema', async () => {
    const read = (v: unknown) => (v as { hills: unknown[] }).hills.length
    expect(await apiGet('/hills', read)).toBe(2)
  })

  it('throws the API’s own error, with its status and code', async () => {
    server.use(refuse('/hills', 429, 'rate_limited', 'slow down.'))
    const error = await apiGet('/hills', (v) => v).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiRequestError)
    expect(error).toMatchObject({ status: 429, code: 'rate_limited', message: 'slow down.' })
  })

  it('names a response that is not the protocol’s, and one with no error shape', async () => {
    server.use(answer('/hills', { hills: 'no' }))
    const { result } = renderHook(() => useHills(), { wrapper: WithQueries })
    await waitFor(() => expect(result.current.error).not.toBeNull())
    expect(result.current.error).toMatchObject({ code: 'bad_response' })
    expect(result.current.error?.message).toContain('hills')

    server.use(http.get('*/api/hills', () => new HttpResponse('boom', { status: 502 })))
    expect(await apiGet('/hills', (v) => v).catch((e: unknown) => e)).toMatchObject({
      status: 502,
      code: 'internal',
    })
  })

  it('retries a failure twice, but never an answer the API gave', () => {
    expect(shouldRetry(0, new ApiRequestError(404, 'not_found', 'no'))).toBe(false)
    expect(shouldRetry(0, new ApiRequestError(503, 'internal', 'down'))).toBe(true)
    expect(shouldRetry(1, new ApiRequestError(0, 'network', 'gone'))).toBe(true)
    expect(shouldRetry(2, new ApiRequestError(0, 'network', 'gone'))).toBe(false)
  })

  it('does not fetch a replay without a key, and reads one with a key', async () => {
    let asked = 0
    server.use(
      http.get('*/api/replays/:key', () => {
        asked++
        return HttpResponse.json({ not: 'a replay' })
      }),
    )
    const idle = renderHook(() => useReplay(null), { wrapper: WithQueries })
    expect(idle.result.current.fetchStatus).toBe('idle')
    const keyed = renderHook(() => useReplay(KEY), { wrapper: WithQueries })
    await waitFor(() => expect(keyed.result.current.error).not.toBeNull())
    expect(asked).toBe(1)
    expect(keyed.result.current.error).toMatchObject({
      code: 'bad_response',
      message: 'isa is not well formed',
    })
  })
})

describe('the words for records', () => {
  it('says a hill’s rules in one line', () => {
    expect(rules(10, CONFIG)).toBe('10 rounds · 100k cycles · lightweight · 1–512 B')
    expect(rules(3, { ...CONFIG, maxCycles: 1500 })).toBe(
      '3 rounds · 1,500 cycles · lightweight · 1–512 B',
    )
    expect(rules(2, { ...CONFIG, minBotBytes: 513, maxBotBytes: 1024 })).toBe(
      '2 rounds · 100k cycles · middleweight · 513–1,024 B',
    )
    expect(rules(2, { ...CONFIG, maxBotBytes: 4096 })).toContain('· open weight · 1–4,096 B')
    // A band that is no class says only its bytes.
    expect(rules(2, { ...CONFIG, maxBotBytes: 256 })).toBe('2 rounds · 100k cycles · 1–256 B')
  })

  it('orders hills by class, lightest first, open weight, then the classless and the melee', () => {
    const hill = (maxBotBytes: number, minBotBytes = 1, scoring = 'duel') => ({
      config: { ...CONFIG, minBotBytes, maxBotBytes },
      scoring,
    })
    const order = [
      hill(512),
      hill(1024, 513),
      hill(2048, 1025),
      hill(4096, 2049),
      hill(4096),
      hill(256),
      hill(512, 1, 'melee'),
    ].map(hillOrder)
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('says how long ago a first sighting was, in its largest whole unit', () => {
    const now = Date.parse('2029-09-24T12:00:00.000Z')
    const ago = (iso: string) => longAgo(iso, now)
    expect(ago('2029-09-24T00:00:00.000Z')).toBe('today')
    expect(ago('2029-09-30T00:00:00.000Z')).toBe('today')
    expect(ago('2029-09-23T11:00:00.000Z')).toBe('1 day ago')
    expect(ago('2029-07-27T12:00:00.000Z')).toBe('59 days ago')
    expect(ago('2029-07-26T12:00:00.000Z')).toBe('1 month ago')
    expect(ago('2027-09-25T12:00:00.000Z')).toBe('23 months ago')
    expect(ago('2027-09-24T00:00:00.000Z')).toBe('2 years ago')
    expect(ago('2019-09-24T12:00:00.000Z')).toBe('10 years ago')
  })

  it('names a match, its winner, and its points; a draw and a deleted bot too', () => {
    const [won, drawn] = MATCHES.matches as [
      (typeof MATCHES.matches)[0],
      (typeof MATCHES.matches)[0],
    ]
    expect([matchTitle(won), matchWinner(won), matchScore(won)]).toEqual([
      'Dwarf vs Imp',
      'Dwarf',
      '21–9',
    ])
    expect([matchTitle(drawn), matchWinner(drawn)]).toEqual(['Imp vs [deleted]', 'draw'])
  })

  it('picks the running championship, else the soonest scheduled one', () => {
    const t = WEEKLY_9
    const later = { ...t, id: 'later', startsAt: '2026-10-03T18:00:00.000Z' }
    expect(nextChampionship([later, t])?.id).toBe('t9')
    expect(nextChampionship([later, { ...t, id: 'now', status: 'running' }])?.id).toBe('now')
    expect(nextChampionship([{ ...t, status: 'finished' }])).toBeNull()
    // A user's tournament is no championship, running or not.
    expect(
      nextChampionship([{ ...t, id: 'mine', ownerId: 'u1', status: 'running' }, later])?.id,
    ).toBe('later')
  })

  it('takes the week’s championships together, one a class, lightest first', () => {
    const t = WEEKLY_9
    const band = (id: string, minBotBytes: number, maxBotBytes: number) => ({
      ...t,
      id,
      config: { ...t.config, battle: { ...t.config.battle, minBotBytes, maxBotBytes } },
    })
    const week = [
      band('open', 1, 4096),
      band('heavy', 1025, 2048),
      band('light', 1, 512),
      band('super', 2049, 4096),
      band('middle', 513, 1024),
    ]
    const later = { ...band('light-next', 1, 512), startsAt: '2026-10-03T18:00:00.000Z' }
    expect(nextChampionships([later, ...week]).map((c) => c.id)).toEqual([
      'light',
      'middle',
      'heavy',
      'super',
      'open',
    ])
    expect(nextChampionship([later, ...week])?.id).toBe('light')
  })
})

describe('/hills', () => {
  it('lists each hill with its rules, how full it is, and its king', async () => {
    const router = await renderAt('/hills', HillsPage)
    const table = await screen.findByRole('table', { name: 'hills' })
    await waitFor(() => expect(cells(table)).toHaveLength(2))
    expect(cells(table)).toEqual([
      [
        'main',
        'light',
        '10 rounds · 100k cycles · lightweight · 1–512 B',
        '3 / 32',
        'Paper by ASM Bots',
        '321',
        '3 matches · ≤ 3M cycles',
        '3',
        '2026-09-24',
      ],
      [
        'tiny',
        '–',
        '10 rounds · 50k cycles · 1–256 B',
        '0 / 16',
        'none',
        '',
        'no entries yet',
        '0',
        '–',
      ],
    ])
    // Each hill as a card, its standings as a mountain; and the board changes of every hill.
    const cards = screen.getByRole('list', { name: 'the hills' })
    expect(within(cards).getByRole('link', { name: 'main hill' }).getAttribute('href')).toBe(
      '/hills/main',
    )
    expect(
      within(cards).getByRole('img', { name: /main: 3 of 32 places taken; scores from 321/ }),
    ).toBeTruthy()
    const changes = screen.getByRole('list', { name: 'board changes' })
    expect(changes.textContent).toContain('Dwarf by ASM Bots entered at #2 new')
    expect(screen.getByRole('region', { name: 'hills' }).textContent).toContain('2 hills')
    // The king of the hills: the house holds the one crown, its profile and the hill a link each.
    // It loads after the page, in place of its stand-in.
    const crowns = await screen.findByRole('list', { name: 'crowns held' })
    const king = screen.getByRole('region', { name: 'king of the hills' })
    expect(within(king).getByRole('link', { name: 'ASM Bots' }).getAttribute('href')).toBe(
      '/u/system',
    )
    expect(king.textContent).toContain('king of 1 of 2 hills')
    expect(within(crowns).getByRole('link').getAttribute('href')).toBe('/hills/main')
    fireEvent.click(within(table).getByText('tiny'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/hills/tiny'))
  })

  it('lists the hills lightest class first, a hill of no class after the classes', async () => {
    const [main, tiny] = HILLS.hills
    if (main === undefined || tiny === undefined) throw new Error('fixture')
    const middle = {
      ...main,
      hill: {
        ...main.hill,
        id: 'hill-middle',
        slug: 'middleweight',
        name: 'middleweight',
        config: { ...CONFIG, minBotBytes: 513, maxBotBytes: 1024 },
      },
    }
    server.use(answer('/hills', { hills: [tiny, middle, main] }))
    await renderAt('/hills', HillsPage)
    const table = await screen.findByRole('table', { name: 'hills' })
    await waitFor(() => expect(cells(table)).toHaveLength(3))
    expect(cells(table).map((row) => row.slice(0, 2))).toEqual([
      ['main', 'light'],
      ['middleweight', 'middle'],
      ['tiny', '–'],
    ])
  })

  it('says what went wrong when the read fails, and reads it again on retry', async () => {
    server.use(refuse('/hills', 500, 'internal', 'internal error (request r-1)'))
    await renderAt('/hills', HillsPage)
    expect(await screen.findByText('could not load: internal error (request r-1)')).toBeTruthy()
    // The second read answers when the test says.
    let answerNow = () => {}
    server.use(
      http.get(
        '*/api/hills',
        () =>
          new Promise<Response>((resolve) => {
            answerNow = () => resolve(HttpResponse.json(HILLS))
          }),
      ),
    )
    fireEvent.click(screen.getByRole('button', { name: 'retry' }))
    // On its way: the panel is loading again, and the failure is gone.
    const panel = screen.getByRole('region', { name: 'hills' })
    await waitFor(() => expect(within(panel).getByText('loading')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'retry' })).toBeNull()
    answerNow()
    const table = await screen.findByRole('table', { name: 'hills' })
    await waitFor(() => expect(cells(table)).toHaveLength(2))
    expect(screen.queryByText(/could not load/)).toBeNull()
  })

  it('points an empty list at how hills work', async () => {
    server.use(answer('/hills', { hills: [] }))
    await renderAt('/hills', HillsPage)
    expect(await screen.findByText('no hill is open yet.')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'see how hills work' })
    expect(link.getAttribute('href')).toBe('/docs/tournaments/hills')
  })
})

describe('/hills/$slug', () => {
  it('shows the standings, king first, and the recent matches that open replays', async () => {
    const router = await renderAt('/hills/main', () => <HillPage slug="main" />)
    const standings = await screen.findByRole('table', { name: 'standings' })
    await waitFor(() => expect(cells(standings)).toHaveLength(3))
    expect(cells(standings)[0]).toEqual([
      '1',
      'Paper',
      'ASM Bots',
      '321',
      '1,500',
      '2',
      '0',
      '0',
      '2',
      'challenge ▾',
    ])
    // The author is the owner, the house as `ASM Bots`, with or without a %author.
    expect(cells(standings)[2]?.[2]).toBe('ASM Bots')
    const author = within(standings).getAllByRole('link', { name: 'ASM Bots' })[0]
    expect(author?.getAttribute('href')).toBe('/u/system')
    expect(screen.getByText(/3 of 32 places taken/)).toBeTruthy()
    // The header names the class, in its rules and in a chip.
    const hill = screen.getByRole('region', { name: 'main' })
    expect(within(hill).getByText('10 rounds · 100k cycles · lightweight · 1–512 B')).toBeTruthy()
    expect(hill.querySelector('[data-weight="lightweight"]')?.textContent).toBe('light')

    // The king's card: its reign in submissions, and its age.
    const king = screen.getByRole('region', { name: 'king' })
    expect(within(king).getByText('reign 1')).toBeTruthy()
    expect(
      within(king).getByText('king through 1 submission, on the hill through 2 challenges.'),
    ).toBeTruthy()

    const matches = await screen.findByRole('table', { name: 'recent matches' })
    await waitFor(() => expect(cells(matches)).toHaveLength(2))
    expect(cells(matches)[0]).toEqual(['Dwarf vs Imp', 'Dwarf', '21–9', 'verify', 'watch'])
    // The authors are in the title: a link past the cell's ellipsis would take focus out of sight.
    fireEvent.click(within(matches).getByTitle('Dwarf by ASM Bots vs Imp by ASM Bots'))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/arena/${KEY}`))
  })

  it('says so when there is no such hill', async () => {
    server.use(refuse('/hills/nope', 404, 'not_found', 'no hill nope'))
    server.use(refuse('/hills/nope/matches', 404, 'not_found', 'no hill nope'))
    server.use(refuse('/hills/nope/history', 404, 'not_found', 'no hill nope'))
    await renderAt('/hills/nope', () => <HillPage slug="nope" />)
    expect(await screen.findByText('there is no hill named nope.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'all hills' }).getAttribute('href')).toBe('/hills')
  })
})

describe('/bots/$id', () => {
  it('shows the bot’s card, its places, its versions, and its public source', async () => {
    await renderAt('/bots/roster-dwarf', () => <BotPage id="roster-dwarf" />)
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Dwarf')
    expect(screen.getByText('Bomb every 4th byte, walking backward')).toBeTruthy()
    // The owner, the house as `ASM Bots`; its %author says the same, so it is said once.
    const card = screen.getByRole('region', { name: 'bot' })
    expect(within(card).getByRole('link', { name: 'ASM Bots' }).getAttribute('href')).toBe(
      '/u/system',
    )
    expect(within(card).getByText(/^by/).textContent).toBe('by ASM Bots')
    expect(cells(screen.getByRole('table', { name: 'hill placements' }))).toEqual([
      ['main', 'v1', '2', '145', '1/0/1'],
    ])
    expect(cells(screen.getByRole('table', { name: 'versions' }))[0]?.slice(0, 2)).toEqual([
      'v1',
      '23 B',
    ])
    // Its fights on the server, and the day it was first seen, with how long ago.
    expect(within(card).getByText('fights').nextElementSibling?.textContent).toBe('1,204')
    const seen = within(card).getByText('first seen').nextElementSibling
    expect(seen?.textContent).toBe('2026-09-24')
    expect(seen?.nextElementSibling?.textContent).toBe(longAgo('2026-09-24T12:00:00.000Z'))
    const source = screen.getByRole('region', { name: 'source' })
    await waitFor(() => expect(source.querySelector('pre')?.textContent).toBe('start: jmp $'))
    // In the docs' code block, which copies it.
    expect(await within(source).findByRole('button', { name: 'copy' })).toBeTruthy()
  })

  it('draws its battle record: form, hill rank, rivals, and its machine code', async () => {
    await renderAt('/bots/roster-dwarf', () => <BotPage id="roster-dwarf" />)
    const record = await screen.findByRole('region', { name: 'battle record' })
    const tile = (name: string) => within(record).getByRole('region', { name })
    await waitFor(() => expect(within(record).getByText('3 matches')).toBeTruthy())
    // Won one, tied one, lost one: the latest last.
    expect(within(tile('form')).getByText('33%')).toBeTruthy()
    expect(
      within(tile('form'))
        .getByRole('img', { name: /^the latest 3 matches/ })
        .getAttribute('aria-label'),
    ).toBe('the latest 3 matches, oldest first: win, tie, loss')
    // Main, where it holds #2 now.
    expect(within(tile('hill rank')).getByRole('img').getAttribute('aria-label')).toBe(
      'main: rank 2',
    )
    // Imp twice (a win and a tie), Paper once (a loss).
    const rivals = within(tile('rivals')).getAllByRole('listitem')
    expect(rivals.map((li) => li.textContent)).toEqual(['Imp1-1-0', 'Paper0-0-1'])
    expect(within(tile('machine code')).getByRole('img').getAttribute('aria-label')).toBe(
      '4 bytes, 25% zero, entropy 2.0 bits a byte',
    )
  })

  it('says the source is not public when the version comes without one', async () => {
    server.use(answer('/bots/roster-dwarf/versions/1', { version: DWARF_DETAIL.versions[0] }))
    await renderAt('/bots/roster-dwarf', () => <BotPage id="roster-dwarf" />)
    expect(await screen.findByText('its source is not public.')).toBeTruthy()
  })

  it('gives its owner the visibility, and changes it in one request', async () => {
    const seen: unknown[] = []
    server.use(
      answer('/me', {
        user: { id: 'system', handle: 'system', avatarUrl: null, createdAt: KEY_DAY },
        onboarded: true,
      }),
      http.patch('*/api/me/bots', async ({ request }) => {
        seen.push(await request.json())
        return HttpResponse.json({ bots: [{ ...DWARF_DETAIL.bot, visibility: 'private' }] })
      }),
    )
    // biome-ignore lint/suspicious/noDocumentCookie: the hint cookie the API would set
    document.cookie = 'signed_in=1; Path=/'
    try {
      await renderAt('/bots/roster-dwarf', () => <BotPage id="roster-dwarf" />)
      const picker = await screen.findByRole('radiogroup', { name: 'visibility' })
      expect(
        within(picker).getByRole('radio', { name: 'public' }).getAttribute('aria-checked'),
      ).toBe('true')
      expect(screen.getByText(/^public: anyone can see, fight, and fork it/)).toBeTruthy()
      fireEvent.click(within(picker).getByRole('radio', { name: 'private' }))
      await waitFor(() => expect(seen).toEqual([{ ids: ['roster-dwarf'], visibility: 'private' }]))
      expect(await screen.findByText('Dwarf is now private.')).toBeTruthy()
    } finally {
      // biome-ignore lint/suspicious/noDocumentCookie: the hint cookie the API would set
      document.cookie = 'signed_in=; Max-Age=0; Path=/'
    }
  })

  it('shows no visibility control to anyone but the owner', async () => {
    await renderAt('/bots/roster-dwarf', () => <BotPage id="roster-dwarf" />)
    await screen.findByRole('heading', { level: 1 })
    expect(screen.queryByRole('radiogroup', { name: 'visibility' })).toBeNull()
  })

  it('does not tell a private bot from a missing one', async () => {
    server.use(refuse('/bots/secret', 404, 'not_found', 'no bot secret'))
    await renderAt('/bots/secret', () => <BotPage id="secret" />)
    expect(await screen.findByText('there is no bot secret, or it is private.')).toBeTruthy()
  })
})

describe('/u/$handle', () => {
  /** The names of the bot cards, in order. */
  const botNames = (panel: HTMLElement) =>
    within(within(panel).getByRole('list', { name: 'bots' }))
      .getAllByRole('listitem')
      .map((li) => within(li).getByRole('link').textContent)

  it('shows who they are, how long they have been here, and their numbers as pictures', async () => {
    await renderAt('/u/system', () => <ProfilePage handle="system" />)
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('system')
    const profile = screen.getByRole('region', { name: 'profile' })
    expect(profile.textContent).toContain('joined 2026-09-24')
    expect(profile.textContent).toContain('versions2')
    expect(profile.textContent).toContain('best rank#2of 3 on main')
    const record = screen.getByRole('region', { name: 'record' })
    expect(record.textContent).toContain('80%win rate4 of 5')
    expect(record.textContent).toContain('90%survival45 of 50 rounds')
    expect(within(record).getByRole('img', { name: /^4 won \(80%\), 0 tied/ })).toBeTruthy()
    const activity = screen.getByRole('region', { name: 'activity' })
    expect(within(activity).getByRole('img').getAttribute('aria-label')).toMatch(/^5 matches over/)
    const bots = screen.getByRole('region', { name: 'bots' })
    expect(botNames(bots)).toEqual(['Dwarf'])
    expect(within(bots).getByRole('link', { name: 'Dwarf' }).getAttribute('href')).toBe(
      '/bots/roster-dwarf',
    )
    const hills = screen.getByRole('region', { name: 'hills' })
    expect(within(hills).getByRole('link', { name: 'main' }).getAttribute('href')).toBe(
      '/hills/main',
    )
    expect(within(hills).getByRole('img', { name: 'rank 2 of 3' })).toBeTruthy()
    const cups = screen.getByRole('region', { name: 'championships' })
    expect(within(cups).getByRole('link', { name: 'Weekly 8' }).getAttribute('href')).toBe(
      '/tournaments/t8',
    )
    expect(cups.textContent).toContain('champion')
  })

  it('shows their badges, titles first, and says so when they have none', async () => {
    await renderAt('/u/system', () => <ProfilePage handle="system" />)
    const badges = await screen.findByRole('region', { name: 'badges' })
    const tiles = within(badges).getAllByRole('listitem')
    expect(tiles).toHaveLength(2)
    expect(tiles[0]?.textContent).toContain('heavy metal')
    expect(tiles[0]?.textContent).toContain('4,096 bytes')
    expect(tiles[1]?.textContent).toContain('hello, world')
    expect(within(badges).getByRole('link', { name: 'every badge' }).getAttribute('href')).toBe(
      '/stats/leaderboard#badges',
    )
    server.use(answer('/users/nobody', { ...SYSTEM, badges: [] }))
    await renderAt('/u/nobody', () => <ProfilePage handle="nobody" />)
    await waitFor(() => expect(screen.getAllByText('no badges yet.').length).toBeGreaterThan(0))
  })

  it('links a badge to the match that earned it, when one did', async () => {
    const replayKey = 'ef'.repeat(32)
    server.use(
      answer('/users/quick', {
        ...SYSTEM,
        badges: [
          { id: 'quickdraw', value: 5, replayKey },
          { id: 'hello-world', value: null },
        ],
      }),
    )
    await renderAt('/u/quick', () => <ProfilePage handle="quick" />)
    const badges = await screen.findByRole('region', { name: 'badges' })
    const watch = within(badges).getByRole('link', {
      name: 'watch the match that earned quickdraw',
    })
    expect(watch.getAttribute('href')).toBe(`/arena/${replayKey}`)
    expect(within(badges).getAllByRole('listitem')[0]?.textContent).toContain('5 cycles · watch')
    // A badge no one match earned has no link.
    expect(within(badges).getAllByRole('link', { name: /^watch the match/ })).toHaveLength(1)
  })

  it('shows the github name and login when they show them', async () => {
    server.use(
      answer('/users/system', {
        ...SYSTEM,
        user: { ...SYSTEM.user, name: 'Ada Lovelace', github: 'ada' },
      }),
    )
    await renderAt('/u/system', () => <ProfilePage handle="system" />)
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Ada Lovelace')
    const profile = screen.getByRole('region', { name: 'profile' })
    expect(profile.textContent).toContain('@system')
    expect(within(profile).getByRole('link', { name: 'github.com/ada' }).getAttribute('href')).toBe(
      'https://github.com/ada',
    )
  })

  it('says when a user is anonymous', async () => {
    server.use(answer('/users/masked', { ...SYSTEM, user: { ...SYSTEM.user, anonymous: true } }))
    await renderAt('/u/masked', () => <ProfilePage handle="masked" />)
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'profile' }).textContent).toContain('anonymous'),
    )
    expect(screen.queryByRole('link', { name: /github\.com/ })).toBeNull()
  })

  it('shows each bot’s size and class, and filters them by class', async () => {
    const bot = (id: string, name: string, size?: number) => ({
      ...DWARF_DETAIL.bot,
      id,
      name,
      ...(size !== undefined && { size }),
    })
    server.use(
      answer('/users/system', {
        ...SYSTEM,
        bots: [bot('a', 'Dwarf', 23), bot('b', 'Fort', 1500), bot('c', 'Blank')],
        stats: { ...SYSTEM.stats, bots: 3 },
      }),
    )
    await renderAt('/u/system', () => <ProfilePage handle="system" />)
    const panel = await screen.findByRole('region', { name: 'bots' })
    await waitFor(() => expect(botNames(panel)).toHaveLength(3))
    const cards = within(within(panel).getByRole('list', { name: 'bots' })).getAllByRole('listitem')
    expect(cards.map((li) => li.textContent)).toEqual([
      'Dwarf23 B · 2026-09-24light',
      'Fort1,500 B · 2026-09-24heavy',
      'Blankno version · 2026-09-24',
    ])
    const weight = within(panel).getByRole('radiogroup', { name: 'weight class' })
    fireEvent.click(within(weight).getByRole('radio', { name: 'heavy' }))
    expect(botNames(panel)).toEqual(['Fort'])
    expect(panel.textContent).toContain('1 of 3 bots')
    fireEvent.click(within(weight).getByRole('radio', { name: 'super' }))
    expect(within(panel).getByText('no super bots.')).toBeTruthy()
    fireEvent.click(within(panel).getByRole('button', { name: 'show every class' }))
    expect(botNames(panel)).toHaveLength(3)
    const arsenal = screen.getByRole('region', { name: 'arsenal' })
    expect(
      within(arsenal).getByRole('img', {
        name: /^bots by weight class: 1 lightweight, 0 middleweight, 1 heavyweight/,
      }),
    ).toBeTruthy()
  })

  it('says so when there is no such user', async () => {
    server.use(refuse('/users/ghost', 404, 'not_found', 'no user ghost'))
    await renderAt('/u/ghost', () => <ProfilePage handle="ghost" />)
    expect(await screen.findByText('there is no user ghost.')).toBeTruthy()
  })

  it('gives each empty panel its one way on, which the router takes', async () => {
    server.use(
      answer('/users/new', { ...SYSTEM, bots: [], hills: [], championships: [], stats: NO_STATS }),
    )
    const router = await renderAt('/u/new', () => <ProfilePage handle="new" />)
    expect(await screen.findByText('no public bots yet.')).toBeTruthy()
    const links = [
      ['bots', 'write a bot', '/editor'],
      ['hills', 'see the hills', '/hills'],
      ['championships', 'see the tournaments', '/tournaments'],
    ] as const
    for (const [region, name, href] of links) {
      const link = within(screen.getByRole('region', { name: region })).getByRole('link', { name })
      expect(link.getAttribute('href')).toBe(href)
    }
    expect(screen.getByRole('region', { name: 'record' }).textContent).toContain(
      'no server matches yet',
    )
    fireEvent.click(screen.getByRole('link', { name: 'see the hills' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/hills'))
    expect(await screen.findByText('page /hills')).toBeTruthy()
  })

  it('counts bots it may not list, and says they are private', async () => {
    const hidden = {
      ...SYSTEM,
      bots: [],
      hills: SYSTEM.hills.map((h) => ({ ...h, entry: null, bot: null })),
      stats: { ...SYSTEM.stats, bots: 33, versions: 2993 },
    }
    server.use(answer('/users/hidden', hidden))
    await renderAt('/u/hidden', () => <ProfilePage handle="hidden" />)
    const region = (name: string) => screen.getByRole('region', { name })
    expect(await screen.findAllByText('their 33 bots are private.')).toHaveLength(2)
    expect(screen.queryByText('no public bots yet.')).toBeNull()
    expect(region('profile').textContent).toContain('bots330 public')
    expect(region('profile').textContent).toContain('versions2,99390.7 a bot')
    expect(region('bots over time').textContent).toContain('33 bots · 2993 versions')
    expect(region('bots').textContent).toContain('0 public of 33 bots')
    expect(region('hills').textContent).toContain('a private bot, one of 3.')
    expect(region('hills').textContent).not.toMatch(/#|rating/)
    expect(region('profile').textContent).toContain('best rank–private on 1 hill')
    expect(region('record').textContent).toContain('hill standingprivate')
    expect(within(region('hills')).getAllByRole('link')).toHaveLength(1)
  })

  it('leaves a modified click to the browser', async () => {
    server.use(answer('/users/new', { ...SYSTEM, bots: [], stats: { ...SYSTEM.stats, bots: 0 } }))
    const router = await renderAt('/u/new', () => <ProfilePage handle="new" />)
    const panel = await screen.findByRole('region', { name: 'bots' })
    const link = within(panel).getByRole('link', { name: 'write a bot' })
    // A new tab: the page stays, and the browser gets the click.
    const kept = fireEvent.click(link, { metaKey: true })
    expect(kept).toBe(true)
    expect(router.state.location.pathname).toBe('/u/new')
  })

  it('says the profile failed, and a retry reads it', async () => {
    server.use(refuse('/users/system', 503, 'unavailable', 'try later'))
    await renderAt('/u/system', () => <ProfilePage handle="system" />)
    await waitFor(() => expect(screen.getAllByText('could not load: try later')).toHaveLength(1))
    server.use(answer('/users/system', SYSTEM))
    fireEvent.click(screen.getByRole('button', { name: 'retry' }))
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('system')
    expect(screen.queryByText(/could not load/)).toBeNull()
    expect(botNames(screen.getByRole('region', { name: 'bots' }))).toEqual(['Dwarf'])
  })
})

describe('/ panels', () => {
  it('fills the main hill’s top 10, its recent matches, and the next championship', async () => {
    await renderAt('/', () => <HomePage />)
    const hill = screen.getByRole('region', { name: 'main hill' })
    const top = within(hill).getByRole('table', { name: 'main hill, top 10' })
    await waitFor(() => expect(cells(top)).toHaveLength(3))
    expect(cells(top)[0]).toEqual(['1', 'Paper', 'ASM Bots', '321', '1,500', '2'])
    expect(hill.textContent).toContain('3 of 32')

    const recent = screen.getByRole('region', { name: 'recent matches' })
    await waitFor(() => expect(within(recent).getAllByRole('row')).toHaveLength(3))
    expect(within(recent).getByRole('link', { name: 'watch' }).getAttribute('href')).toBe(
      `/arena/${KEY}`,
    )

    const cup = screen.getByRole('region', { name: 'championship' })
    await waitFor(() => expect(cup.textContent).toContain('Weekly 9'))
    expect(cup.textContent).toContain('2026-09-26')
    await waitFor(() => expect(cup.textContent).toContain('entrants so far1'))
    expect(within(cup).getByRole('link', { name: 'Weekly 9' }).getAttribute('href')).toBe(
      '/tournaments/t9',
    )
    // Its entries are open, and nobody is signed in.
    expect(await within(cup).findByRole('button', { name: 'sign in to enter' })).toBeTruthy()
    expect(cup.textContent).not.toContain('last:')
  })

  it('picks a class of the week’s championships, and shows the one picked', async () => {
    const heavy = {
      ...WEEKLY_9,
      id: 't9-heavy',
      name: 'weekly 9 · heavyweight',
      config: {
        ...WEEKLY_9.config,
        battle: { ...WEEKLY_9.config.battle, minBotBytes: 1025, maxBotBytes: 2048 },
      },
    }
    const light = { ...WEEKLY_9, name: 'weekly 9 · lightweight' }
    const summary = (t: typeof light) => ({
      tournament: t,
      entrants: 0,
      done: 0,
      of: 0,
      champion: null,
    })
    server.use(answer('/tournaments', { tournaments: [summary(heavy), summary(light)] }))
    await renderAt('/', () => <HomePage />)
    const cup = screen.getByRole('region', { name: 'championship' })
    const picker = (await within(cup).findByRole('combobox', {
      name: 'class',
    })) as HTMLSelectElement
    expect([...picker.options].map((o) => o.textContent)).toEqual(['lightweight', 'heavyweight'])
    // The next event names its class; its title, the whole name.
    const next = within(cup).getByRole('link', { name: 'lightweight' })
    expect(next.getAttribute('title')).toBe('weekly 9 · lightweight')
    fireEvent.change(picker, { target: { value: 't9-heavy' } })
    expect(within(cup).getByRole('link', { name: 'heavyweight' }).getAttribute('href')).toBe(
      '/tournaments/t9-heavy',
    )
  })

  it('names the champion of the championship that finished last', async () => {
    const last = {
      ...WEEKLY_9,
      id: 't8',
      name: 'Weekly 8',
      status: 'finished' as const,
      championId: DWARF.versionId,
      finishedAt: '2026-09-19T18:40:00.000Z',
    }
    const earlier = { ...last, id: 't7', name: 'Weekly 7', finishedAt: '2026-09-12T18:40:00.000Z' }
    const summary = (t: typeof last) => ({
      tournament: t,
      entrants: 5,
      done: 5,
      of: 5,
      champion: DWARF,
    })
    const cup8 = summary(last)
    expect(lastChampionship([summary(earlier), cup8])).toBe(cup8)
    expect(lastChampionship([{ ...cup8, tournament: { ...last, ownerId: 'u1' } }])).toBeNull()
    server.use(
      answer('/tournaments', {
        tournaments: [...TOURNAMENTS.tournaments, summary(earlier), cup8],
      }),
    )
    await renderAt('/', () => <HomePage />)
    const cup = screen.getByRole('region', { name: 'championship' })
    await waitFor(() => expect(cup.textContent).toContain('last: Dwarf by ASM Bots won Weekly 8'))
    expect(await within(cup).findByRole('button', { name: 'sign in to enter' })).toBeTruthy()
  })

  it('holds skeletons while the server has not answered', async () => {
    server.use(hang('/hills/main'), hang('/hills/main/matches'), hang('/tournaments'))
    await renderAt('/', () => <HomePage />)
    const hill = screen.getByRole('region', { name: 'main hill' })
    expect(within(hill).getByText('loading')).toBeTruthy()
    expect(
      within(hill)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['rank', 'bot', 'author', 'score', 'rating', 'age'])
  })

  it('says none is scheduled when no championship is', async () => {
    server.use(answer('/tournaments', { tournaments: [] }))
    await renderAt('/', () => <HomePage />)
    const cup = screen.getByRole('region', { name: 'championship' })
    await waitFor(() => expect(cup.textContent).toContain('none scheduled'))
  })

  it('points an empty hill at submit, and no matches at the arena', async () => {
    server.use(
      answer('/hills/main', { ...MAIN_DETAIL, standings: [] }),
      answer('/hills/main/matches', { matches: [] }),
    )
    await renderAt('/', () => <HomePage />)
    const hill = screen.getByRole('region', { name: 'main hill' })
    expect(await within(hill).findByText('no entrants yet.')).toBeTruthy()
    expect(within(hill).getByRole('link', { name: 'submit a bot' }).getAttribute('href')).toBe(
      '/hills/main',
    )
    const recent = screen.getByRole('region', { name: 'recent matches' })
    expect(await within(recent).findByText('no matches played yet.')).toBeTruthy()
    const arena = within(recent).getByRole('link', { name: 'fight one in the arena' })
    expect(arena.getAttribute('href')).toBe('/arena')
  })

  it('retries each panel that failed, in place', async () => {
    server.use(
      refuse('/hills/main', 500, 'internal', 'hill down'),
      refuse('/tournaments', 500, 'internal', 'cups down'),
    )
    await renderAt('/', () => <HomePage />)
    const hill = screen.getByRole('region', { name: 'main hill' })
    const cup = screen.getByRole('region', { name: 'championship' })
    expect(await within(hill).findByText('could not load: hill down')).toBeTruthy()
    expect(await within(cup).findByText('could not load: cups down')).toBeTruthy()
    server.use(answer('/hills/main', MAIN_DETAIL))
    fireEvent.click(within(hill).getByRole('button', { name: 'retry' }))
    const top = await within(hill).findByRole('table', { name: 'main hill, top 10' })
    await waitFor(() => expect(cells(top)).toHaveLength(3))
    // The other panel keeps its own failure until its own retry.
    expect(within(cup).getByText('could not load: cups down')).toBeTruthy()
  })
})
