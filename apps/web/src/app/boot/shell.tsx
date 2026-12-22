/**
 * The boot screen as index.html carries it (`shell-choice.ts` says why): `BootPanel` with nothing
 * logged yet, rendered to a `<template>` at build, and the script that shows it. For the Vite
 * config alone: nothing in the app imports it.
 */
import type { ButtonProps } from '@asmbots/ui'
import { renderToStaticMarkup } from 'react-dom/server'
import { BOOT_BOX, BootPanel } from './BootPanel'
import { type BootChoice, CHOICE_MARK, SHELL_ID, shellScript } from './shell-choice'
import { ThemeTrigger } from './ThemeTrigger'

/** A button that makes `choice` when pressed (`showShell`). */
const marked = (choice: BootChoice) => ({ [CHOICE_MARK]: choice }) as ButtonProps

/** The template and its script: the first of index.html's body. */
export function bootShellHtml(): string {
  const panel = renderToStaticMarkup(
    <div role="dialog" aria-modal="true" aria-label="asm bots" className={BOOT_BOX}>
      <BootPanel lines={0} enter={marked('enter')} tour={marked('tour')} theme={<ThemeTrigger />} />
    </div>,
  )
  return `<template id="${SHELL_ID}">${panel}</template>\n    <script>${shellScript()}</script>`
}
