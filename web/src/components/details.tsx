// One application at the side of the page: its details, its history, and a way to delete it.
import { useQuery } from '@tanstack/react-query'
import { ExternalLinkIcon, Trash2Icon } from 'lucide-react'
import { ApplicationForm } from '@/components/application-form'
import { Dot, StatusMenu } from '@/components/status-menu'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { historyQuery, useChange, useDelete, type Application } from '@/lib/api'
import { fullDate } from '@/lib/dates'
import { SOURCES, statusOf } from '@/lib/statuses'

export default function Details({ application, onClose }: { application: Application; onClose: () => void }) {
  const change = useChange()
  const remove = useDelete()
  const history = useQuery(historyQuery(application.id))
  return (
    <Sheet open onOpenChange={onClose}>
      <SheetContent className="w-full! gap-0 overflow-y-auto sm:max-w-md!">
        <SheetHeader className="p-6 pb-4">
          <SheetTitle className="pr-8 text-xl font-semibold wrap-anywhere">{application.title}</SheetTitle>
          <SheetDescription className="wrap-anywhere">{application.company}</SheetDescription>
          <div className="flex items-center justify-between pt-3">
            <StatusMenu application={application} />
            {application.link && (
              <a href={application.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded text-sm text-link hover:underline">
                Job page <ExternalLinkIcon className="size-3.5" />
              </a>
            )}
          </div>
        </SheetHeader>

        <section className="border-t p-6" aria-labelledby="history">
          <h3 id="history" className="mb-4 font-medium">History</h3>
          {history.isPending && <Skeleton className="h-10" />}
          {history.isError && <p className="text-sm text-muted-foreground">The history could not be loaded.</p>}
          <ol className="space-y-4">
            {history.data?.map(({ status, source, changed_at }, i, all) => {
              // The first entry was made when the application was added, which can be later than applying.
              const date = i === all.length - 1 && status === 'applied' ? application.applied_on : changed_at
              return (
              <li key={changed_at + status} className="flex items-baseline gap-3 text-sm">
                <Dot color={statusOf(status).color} />
                <span className="flex-1">{statusOf(status).label} <span className="text-muted-foreground">{SOURCES[source]}</span></span>
                <time dateTime={date} className="text-muted-foreground tabular-nums">{fullDate(date)}</time>
              </li>
              )
            })}
          </ol>
        </section>

        <section className="border-t p-6" aria-labelledby="details">
          <h3 id="details" className="mb-4 font-medium">Details</h3>
          <ApplicationForm
            key={application.id}
            application={application}
            onSave={(entered) => change.mutate({ number: application.id, change: { ...entered, link: entered.link || null } })}
          >
            {({ dirty }) => <Button type="submit" className="h-10 w-full" disabled={!dirty}>Save changes</Button>}
          </ApplicationForm>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="ghost" className="mt-3 h-10 w-full text-destructive hover:text-destructive"><Trash2Icon />Delete application</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete this application?</AlertDialogTitle>
                <AlertDialogDescription>{application.title} at {application.company} and its history will be gone for good. This does not withdraw it from the company.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => { remove.mutate(application.id); onClose() }}>Delete</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </section>
      </SheetContent>
    </Sheet>
  )
}
