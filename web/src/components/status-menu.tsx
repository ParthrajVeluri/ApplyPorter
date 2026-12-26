// The status of an application as a button. A click shows the other ones. `small`: without its name, for
// places that show the status already.
import { CheckIcon, ChevronDownIcon, EllipsisIcon } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useChange, type Application } from '@/lib/api'
import { STATUSES, statusOf } from '@/lib/statuses'

export const Dot = ({ color }: { color: string }) => (
  <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: color }} />
)

export function StatusMenu({ application, small }: { application: Application; small?: boolean }) {
  const change = useChange()
  const now = statusOf(application.status)
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        onClick={(event) => event.stopPropagation()}
        aria-label={`Status of ${application.title} at ${application.company}: ${now.label}. Change it`}
        className="group/status -mx-2 inline-flex h-8 items-center gap-2 rounded-lg px-2 text-sm whitespace-nowrap transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:bg-muted"
      >
        {small ? <EllipsisIcon className="size-4 text-muted-foreground" /> : (
          <>
            <Dot color={now.color} />
            {now.label}
            <ChevronDownIcon className="size-3.5 text-muted-foreground" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onClick={(event) => event.stopPropagation()} className="w-44">
        {STATUSES.map(({ value, label, color }) => (
          <DropdownMenuItem
            key={value}
            onSelect={() => value !== application.status && change.mutate({ number: application.id, change: { status: value } })}
          >
            <Dot color={color} />
            {label}
            {value === application.status && <CheckIcon className="ml-auto" aria-label="Current" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
