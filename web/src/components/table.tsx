// The applications as a table. Only the rows on the screen are drawn, so long lists stay fast.
import { createColumnHelper, createSortedRowModel, rowSortingFeature, tableFeatures, useTable } from '@tanstack/react-table'
import { useWindowVirtualizer } from '@tanstack/react-virtual'
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { StatusMenu } from '@/components/status-menu'
import type { Application } from '@/lib/api'
import { shortDate } from '@/lib/dates'
import { STATUSES } from '@/lib/statuses'

const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel() })
// Sorts names the way people do in their language, with accents and numbers in the right place.
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const byName = (a: { getValue: (id: string) => unknown }, b: typeof a, id: string) => names.compare(String(a.getValue(id)), String(b.getValue(id)))
const column = createColumnHelper<typeof features, Application>()
const columns = column.columns([
  column.accessor('company', { header: 'Company', sortFn: byName }),
  column.accessor('title', { header: 'Job title', sortFn: byName }),
  column.accessor('applied_on', { header: 'Applied', sortFn: byName, sortDescFirst: true }),
  column.accessor((a) => STATUSES.findIndex((s) => s.value === a.status), { id: 'status', header: 'Status', sortFn: (a, b, id) => Number(a.getValue(id)) - Number(b.getValue(id)) }),
])
const WIDTH: Record<string, string> = {
  company: 'sm:w-[30%]',
  title: 'max-sm:hidden',
  applied_on: 'w-24 sm:w-32',
  status: 'w-36 sm:w-44',
}

export default function ApplicationTable({ list, onOpen }: { list: Application[]; onOpen: (number: string) => void }) {
  const table = useTable({ features, columns, data: list, getRowId: (a) => a.id, initialState: { sorting: [{ id: 'applied_on', desc: true }] } })
  const rows = table.getRowModel().rows
  const place = useRef<HTMLTableElement>(null)
  const [top, setTop] = useState(0)
  useLayoutEffect(() => setTop(place.current?.offsetTop ?? 0), [])
  const shown = useWindowVirtualizer({ count: rows.length, estimateSize: () => 60, overscan: 8, scrollMargin: top, getItemKey: (i) => rows[i].id })
  const items = shown.getVirtualItems()
  const above = items.length ? items[0].start - top : 0
  const below = items.length ? shown.getTotalSize() - (items[items.length - 1].end - top) : 0

  return (
    <table ref={place} className="w-full table-fixed text-left text-sm" aria-rowcount={rows.length + 1}>
      <thead>
        {table.getHeaderGroups().map((group) => (
          <tr key={group.id} className="border-b" aria-rowindex={1}>
            {group.headers.map((header) => {
              const order = header.column.getIsSorted()
              return (
                <th key={header.id} scope="col" className={`h-10 font-normal text-muted-foreground ${WIDTH[header.column.id]}`} aria-sort={order === 'asc' ? 'ascending' : order === 'desc' ? 'descending' : 'none'}>
                  <button className="inline-flex items-center gap-1 rounded hover:text-foreground" onClick={header.column.getToggleSortingHandler()}>
                    <table.FlexRender header={header} />
                    {order === 'asc' && <ArrowUpIcon className="size-3.5" />}
                    {order === 'desc' && <ArrowDownIcon className="size-3.5" />}
                  </button>
                </th>
              )
            })}
          </tr>
        ))}
      </thead>
      <tbody>
        {above > 0 && <tr aria-hidden="true"><td colSpan={4} style={{ height: above }} /></tr>}
        {items.map(({ index, key }) => {
          const a = rows[index].original
          return (
            <tr key={key} ref={shown.measureElement} data-index={index} aria-rowindex={index + 2} onClick={() => onOpen(a.id)} className="cursor-pointer border-b transition-colors hover:bg-card">
              <td className="py-3 pr-4">
                <button className="block max-w-full truncate rounded font-medium" onClick={(event) => { event.stopPropagation(); onOpen(a.id) }}>{a.company}</button>
                <span className="block truncate text-muted-foreground sm:hidden">{a.title}</span>
              </td>
              <td className="truncate py-3 pr-4 max-sm:hidden">{a.title}</td>
              <td className="truncate py-3 text-muted-foreground tabular-nums"><time dateTime={a.applied_on}>{shortDate(a.applied_on)}</time></td>
              <td className="py-3"><StatusMenu application={a} /></td>
            </tr>
          )
        })}
        {below > 0 && <tr aria-hidden="true"><td colSpan={4} style={{ height: below }} /></tr>}
      </tbody>
    </table>
  )
}
