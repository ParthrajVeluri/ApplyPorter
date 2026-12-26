// Small parts that the views of the panel share.
import { openPortal } from '@extension/panel/account.js'
import { profile } from '@extension/panel/storage.js'
import { follow, guard, state } from '@extension/panel/state.js'
import { download } from '@shared/files.js'
import { cn } from 'cn'
import { ChevronRightIcon } from 'lucide-react'
import { useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { FileButton } from '@/components/profile/parts'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'

/** What the panel shows now, see extension/panel/state.js. */
export const usePanel = () => useSyncExternalStore(follow, () => state)

export const SMALL = 'text-[12.5px] text-muted-foreground'
const LINK = 'h-auto p-0 py-0.5 text-[13px] text-link'

/** A button that says so if what it does fails. It looks like a link, unless `variant` says otherwise. */
export const Action = ({ onClick, variant = 'link', className, ...props }: Omit<ComponentProps<typeof Button>, 'onClick'> & { onClick: () => unknown }) => (
  <Button type="button" variant={variant} className={cn(variant === 'link' && LINK, className)} onClick={guard(() => onClick())} {...props} />
)

/** Opens the login of the portal. */
export const LogIn = (props: Omit<ComponentProps<typeof Action>, 'onClick'>) => <Action onClick={() => openPortal('/login')} {...props}>Log in</Action>

/** A row of such buttons, from { "text on the button": what it does }. */
export const Actions = ({ of, className }: { of: Record<string, () => unknown>; className?: string }) => (
  <div className={cn('flex flex-wrap gap-x-3.5 gap-y-1.5', className)}>
    {Object.entries(of).map(([text, action]) => <Action key={text} onClick={action}>{text}</Action>)}
  </div>
)

/** A button that asks for a file and gives it to `onFile`. */
export const Choose = ({ link, className, onFile, ...props }: Omit<ComponentProps<typeof FileButton>, 'onFiles'> & { link?: boolean; onFile: (file: File) => unknown }) => (
  <FileButton variant={link ? 'link' : 'outline'} className={cn(link && LINK, className)} onFiles={([file]) => void guard(onFile)(file)} {...props} />
)

/** A box with a light background. */
export const Card = ({ className, ...props }: ComponentProps<'section'>) => <section className={cn('rounded-xl border bg-card p-3.5', className)} {...props} />

/** A card with rows, and a line between them. */
export const Rows = ({ children }: { children: ReactNode }) => <Card className="divide-y py-0.5 [&>*>svg]:size-[18px] [&>*>svg]:shrink-0 [&>*>svg]:text-muted-foreground">{children}</Card>
export const ROW = 'flex w-full items-center gap-3 py-3 text-left'

/** A row with a switch. */
export const SwitchRow = ({ id, icon, title, hint, on, onChange }: { id: string; icon?: ReactNode; title: string; hint: string; on: boolean; onChange: (on: boolean) => void }) => (
  <div className={ROW}>
    {icon}
    <label htmlFor={id} className="min-w-0 flex-1">{title}<span id={`${id}-hint`} className={cn('block wrap-anywhere', SMALL)}>{hint}</span></label>
    <Switch id={id} checked={on} aria-describedby={`${id}-hint`} className="data-checked:bg-link" onCheckedChange={onChange} />
  </div>
)

/** A message with a coloured edge. */
export const Banner = ({ warn, className, ...props }: ComponentProps<'div'> & { warn?: boolean }) => (
  <div className={cn('rounded-lg border border-l-3 bg-card px-3 py-2.5 text-[13px] wrap-anywhere', warn ? 'border-l-warn' : 'border-l-link', className)} {...props} />
)

/** Something that is folded away until the user opens it: a card, or a link with text below it. */
export const Fold = ({ title, card, className, children, ...props }: Omit<ComponentProps<'details'>, 'title'> & { title: string; card?: boolean }) => (
  <details className={cn('group/fold', card && 'rounded-xl border bg-card p-3.5', className)} {...props}>
    <summary className={cn('flex cursor-pointer items-center justify-between gap-1.5 font-medium group-open/fold:mb-1.5', !card && 'w-fit text-[13px] text-link')}>
      {title}<ChevronRightIcon className="size-4 opacity-70 transition-transform group-open/fold:rotate-90" />
    </summary>
    {children}
  </details>
)

/** Saves resume.json or facts.json among the downloads. */
export const exportPart = (part: 'resume' | 'facts') => download(`${part}.json`, profile[part])

/** Who gets the user's text, if it is not OpenAI. */
export const localModel = ({ mode }: { mode: string }) => (mode === 'dev' ? 'an AI model running on your computer' : 'an AI model on the ApplyPorter server')
