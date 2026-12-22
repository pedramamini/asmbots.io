/**
 * What every page's code needs of index.html's boot panel (`shell-choice.ts`), in a module of its
 * own: the rest of it stays out of the shell.
 */

/** What marks the panel the script made of the template. */
export const SHELL_MARK = 'data-boot-shell'

const shell = () => document.querySelector(`[${SHELL_MARK}]`)

/** Whether index.html's script has booted the page. */
export const hasShell = () => shell() !== null

/** Takes the shell off the page: what it stood in for is there. */
export const dropShell = () => shell()?.remove()
