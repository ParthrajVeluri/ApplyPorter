// The applications as a board, with a column for each status. Cards can be dragged; the menu on each
// card does the same for people who use a keyboard.
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core'
import { useState } from 'react'
import { Dot, StatusMenu } from '@/components/status-menu'
import { Button } from '@/components/ui/button'
import { useChange, type Application, type Status } from '@/lib/api'
import { shortDate } from '@/lib/dates'
import { STATUSES } from '@/lib/statuses'

const AT_ONCE = 40 // cards drawn in a column before "Show more"

export default function Board({ list, onOpen }: { list: Application[]; onOpen: (number: string) => void }) {
  const change = useChange()
  const [dragged, setDragged] = useState<Application | null>(null)
  // A short move or press first, so that clicks and scrolling still work.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
  )
  return (
    <DndContext
      sensors={sensors}
      onDragStart={({ active }) => setDragged(list.find((a) => a.id === active.id) ?? null)}
      onDragCancel={() => setDragged(null)}
      onDragEnd={({ active, over }) => {
        setDragged(null)
        const status = over?.id as Status | undefined
        if (status && status !== dragged?.status) change.mutate({ number: String(active.id), change: { status } })
      }}
    >
      <div className={`-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-5 lg:px-0 ${dragged ? '' : 'snap-x scroll-px-4'}`}>
        {STATUSES.map(({ value, label, color }) => (
          <Column key={value} status={value} label={label} color={color} list={list.filter((a) => a.status === value)} onOpen={onOpen} />
        ))}
      </div>
      <DragOverlay>{dragged && <Card application={dragged} lifted />}</DragOverlay>
    </DndContext>
  )
}

function Column({ status, label, color, list, onOpen }: { status: Status; label: string; color: string; list: Application[]; onOpen: (number: string) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: status })
  const [most, setMost] = useState(AT_ONCE)
  return (
    <section ref={setNodeRef} aria-label={label} className={`flex min-h-64 w-64 shrink-0 snap-start flex-col gap-2 rounded-xl p-2 transition-colors lg:w-auto lg:min-w-0 ${isOver ? 'bg-muted ring-2 ring-ring/40' : 'bg-card'}`}>
      <h3 className="flex items-center gap-2 px-1.5 py-1 text-sm font-medium"><Dot color={color} />{label}<span className="ml-auto font-normal text-muted-foreground tabular-nums">{list.length}</span></h3>
      {list.slice(0, most).map((a) => <Draggable key={a.id} application={a} onOpen={onOpen} />)}
      {list.length > most && <Button variant="ghost" onClick={() => setMost(most + AT_ONCE)}>Show more</Button>}
    </section>
  )
}

function Draggable({ application, onOpen }: { application: Application; onOpen: (number: string) => void }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: application.id })
  return (
    <div ref={setNodeRef} {...listeners} className={isDragging ? 'opacity-40' : ''}>
      <Card application={application} onOpen={onOpen} />
    </div>
  )
}

function Card({ application, onOpen, lifted }: { application: Application; onOpen?: (number: string) => void; lifted?: boolean }) {
  return (
    <div onClick={() => onOpen?.(application.id)} className={`cursor-pointer rounded-lg border bg-background p-3 text-sm select-none ${lifted ? 'rotate-2 cursor-grabbing shadow-lg' : 'transition-colors hover:border-input'}`}>
      <button className="block w-full truncate rounded text-left font-medium">{application.company}</button>
      <p className="truncate text-muted-foreground">{application.title}</p>
      <div className="mt-1 flex h-8 items-center justify-between gap-2">
        <time dateTime={application.applied_on} className="text-xs text-muted-foreground">{shortDate(application.applied_on)}</time>
        {!lifted && <StatusMenu application={application} small />}
      </div>
    </div>
  )
}
