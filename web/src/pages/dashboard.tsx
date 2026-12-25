// All applications of the user, as a table or a board. What is shown is part of the address, so that
// the browser's back button works.
import { useQuery } from '@tanstack/react-query'
import { Columns3Icon, ListIcon, PlusIcon, SearchIcon } from 'lucide-react'
import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Dot } from '@/components/status-menu'
import ApplicationTable from '@/components/table'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { applicationsQuery, type Application, type Status } from '@/lib/api'
import { STATUSES } from '@/lib/statuses'

const Board = lazy(() => import('@/components/board'))
// These need the form library, so they are fetched right after the list is shown.
const loadAdd = () => import('@/components/add-dialog')
const loadDetails = () => import('@/components/details')
const AddDialog = lazy(loadAdd)
const Details = lazy(loadDetails)
const NONE: Application[] = []

export default function Dashboard() {
  const { data: all = NONE, isPending, isError, refetch } = useQuery(applicationsQuery)
  const [address, setAddress] = useSearchParams()
  const [search, setSearch] = useState('')
  const typed = useDeferredValue(search).trim().toLocaleLowerCase()
  const status = address.get('status') as Status | null
  const board = address.get('view') === 'board'
  const opened = all.find((a) => a.id === address.get('open'))
  const adding = address.has('add')

  useEffect(() => {
    if (!isPending) void Promise.all([loadAdd(), loadDetails()])
  }, [isPending])

  const set = (changes: Record<string, string | null>, replace = false) =>
    setAddress((old) => {
      const now = new URLSearchParams(old)
      for (const [name, value] of Object.entries(changes)) {
        if (value === null) now.delete(name)
        else now.set(name, value)
      }
      return now
    }, { replace })
  const open = (number: string) => set({ open: number, add: null })

  const counts = useMemo(() => {
    const found = new Map<Status, number>()
    for (const a of all) found.set(a.status, (found.get(a.status) ?? 0) + 1)
    return found
  }, [all])
  const found = useMemo(
    () => all.filter((a) => (board || !status || a.status === status) && (!typed || `${a.company} ${a.title}`.toLocaleLowerCase().includes(typed))),
    [all, board, status, typed],
  )

  return (
    <>
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Applications</h1>
        <Button className="h-9 px-3.5" onClick={() => set({ add: '' })}><PlusIcon />Add</Button>
      </div>

      {isPending && <div className="space-y-3" aria-label="Loading">{[1, 2, 3, 4, 5].map((n) => <Skeleton key={n} className="h-12" />)}</div>}
      {isError && <Message title="Your applications could not be loaded" text="Check your connection and try again."><Button variant="outline" onClick={() => refetch()}>Try again</Button></Message>}
      {!isPending && !isError && all.length === 0 && (
        <Message title="Nothing here yet" text="Applications you mark as submitted in the extension appear here. You can also add one yourself.">
          <Button variant="outline" onClick={() => set({ add: '' })}><PlusIcon />Add an application</Button>
        </Message>
      )}

      {all.length > 0 && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            {!board && (
              <ToggleGroup type="single" value={status ?? 'all'} onValueChange={(value) => set({ status: !value || value === 'all' ? null : value }, true)} spacing={1} aria-label="Show" className="-mx-4 max-w-[100vw] overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
                <ToggleGroupItem value="all">All <Count number={all.length} /></ToggleGroupItem>
                {STATUSES.map(({ value, label, color }) => (
                  <ToggleGroupItem key={value} value={value}><Dot color={color} />{label} <Count number={counts.get(value) ?? 0} /></ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
            <div className="flex flex-1 items-center gap-2 max-sm:basis-full sm:justify-end">
              <div className="relative flex-1 sm:max-w-56">
                <SearchIcon className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
                <Input type="search" aria-label="Search company or job title" placeholder="Search" className="pl-8" value={search} onChange={(event) => setSearch(event.target.value)} />
              </div>
              <ToggleGroup type="single" variant="outline" spacing={0} value={board ? 'board' : 'table'} onValueChange={(value) => value && set({ view: value === 'board' ? value : null }, true)} aria-label="View">
                <ToggleGroupItem value="table" aria-label="Table"><ListIcon /></ToggleGroupItem>
                <ToggleGroupItem value="board" aria-label="Board"><Columns3Icon /></ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>
          {found.length === 0 && !board
            ? <Message title="No applications found" text={typed ? 'Try another word.' : 'None has this status.'} />
            : board
              ? <Suspense fallback={<Skeleton className="h-96" />}><Board list={found} onOpen={open} /></Suspense>
              : <ApplicationTable list={found} onOpen={open} />}
        </>
      )}

      <Suspense>
        {adding && <AddDialog onClose={() => set({ add: null })} onOpen={open} />}
        {opened && <Details application={opened} onClose={() => set({ open: null })} />}
      </Suspense>
    </>
  )
}

const Count = ({ number }: { number: number }) => <span className="font-normal text-muted-foreground tabular-nums">{number}</span>

const Message = ({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) => (
  <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-16 text-center">
    <h2 className="font-medium">{title}</h2>
    <p className="mb-3 max-w-sm text-sm text-muted-foreground">{text}</p>
    {children}
  </div>
)
