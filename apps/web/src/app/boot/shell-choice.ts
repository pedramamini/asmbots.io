/**
 * The boot screen before the app: `index.html` carries its panel in a `<template>`, built from the
 * same component (`shell.tsx`), and an inline script puts it on the page at `/` before any bundle
 * loads. So the boot shows with the first paint, not after React and a chunk of its own. `BootScreen`
 * takes its place in one commit. A press on it before then is kept, and the app starts from it.
 */
import { SHELL_MARK } from './shell-mark'

/** `?boot=1` boots whatever else holds: the e2e specs' way in, and a way to see it again. */
export const BOOT_PARAM = 'boot'

/** The id of the template. */
export const SHELL_ID = 'boot-shell'
/** A button's choice in the shell, and where `<html>` keeps the one pressed. */
export const CHOICE_MARK = 'data-boot-choice'

/** What a visitor may choose on the shell. */
export type BootChoice = 'enter' | 'tour'

interface ShellConfig {
  readonly id: string
  readonly mark: string
  readonly choice: string
  readonly param: string
}

/** The script after the template: `showShell`, with its constants as its argument. */
export function shellScript(): string {
  const config: ShellConfig = {
    id: SHELL_ID,
    mark: SHELL_MARK,
    choice: CHOICE_MARK,
    param: BOOT_PARAM,
  }
  return `(${showShell.toString()})(${JSON.stringify(config)})`
}

/**
 * The script's body, and the rule of which page boots: `/` alone, on every load, and not for a browser
 * a script drives (`navigator.webdriver`: Playwright, Lighthouse) unless `?boot=1` asks, which it
 * takes off the URL. Self-contained: it is serialized with `toString()`.
 */
export function showShell({ id, mark, choice, param }: ShellConfig): void {
  if (location.pathname !== '/') return
  const params = new URLSearchParams(location.search)
  if (params.get(param) !== '1' && navigator.webdriver === true) return
  const template = document.getElementById(id) as HTMLTemplateElement | null
  const shell = template?.content.firstElementChild?.cloneNode(true) as HTMLElement | undefined
  if (template === null || shell === undefined) return
  if (params.has(param)) {
    params.delete(param)
    const query = params.toString()
    history.replaceState(history.state, '', `/${query ? `?${query}` : ''}${location.hash}`)
  }
  shell.setAttribute(mark, '')
  template.before(shell)
  const choose = (to: string) => {
    document.documentElement.setAttribute(choice, to)
    // Taken: the app is still on its way, so the buttons say so.
    for (const button of shell.querySelectorAll('button')) button.disabled = true
  }
  for (const button of shell.querySelectorAll<HTMLElement>(`[${choice}]`)) {
    button.addEventListener('click', () => choose(button.getAttribute(choice) ?? ''))
  }
  const onKey = (event: KeyboardEvent) => {
    if (!shell.isConnected) window.removeEventListener('keydown', onKey)
    else if (event.key === 'Escape') choose('enter')
  }
  window.addEventListener('keydown', onKey)
  shell.querySelector<HTMLElement>(`[${choice}="enter"]`)?.focus()
}

/** The choice made on the shell, taken once; null when none was. */
export function takeShellChoice(): BootChoice | null {
  const root = document.documentElement
  const choice = root.getAttribute(CHOICE_MARK)
  root.removeAttribute(CHOICE_MARK)
  return choice === 'enter' || choice === 'tour' ? choice : null
}
