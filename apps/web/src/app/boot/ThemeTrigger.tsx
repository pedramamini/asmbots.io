import { Button, type ButtonProps, cx } from '@asmbots/ui'
import { ChevronUp, Palette } from 'lucide-react'

/** The boot screen's `change theme` button, its chevron up while the list is `open`. */
export function ThemeTrigger({ open = false, ...rest }: ButtonProps & { open?: boolean }) {
  return (
    <Button
      icon={Palette}
      aria-haspopup="true"
      aria-expanded={open}
      className="w-full justify-center border-border-strong! text-text!"
      {...rest}
    >
      change theme
      <ChevronUp
        size={12}
        strokeWidth={1.75}
        aria-hidden="true"
        className={cx(
          'transition-transform duration-150 ease-out motion-reduce:transition-none',
          !open && 'rotate-180',
        )}
      />
    </Button>
  )
}
