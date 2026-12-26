// The template: what stands in a finished document, from top to bottom. The PDF and the Word file are
// both made from this, so they say the same: one column of real text under ordinary headings, which
// employers' systems can read.
import type { Paper, Point, ResumeEntry, Tailored } from './store'

export type Block =
  | { kind: 'name' | 'contact' | 'heading' | 'text' | 'bullet'; text: string }
  | { kind: 'entry'; bold: string; text: string; right: string }
  | { kind: 'skills'; bold: string; text: string }

const HEADINGS: Record<string, string> = { experience: 'Experience', projects: 'Projects', education: 'Education', skills: 'Skills', certifications: 'Certifications' }
const LINE = 108 // characters that fit on a line in every size

const join = (parts: unknown[], by = ', ') => parts.flat().filter(Boolean).join(by)
export const period = ({ start_date, end_date }: Pick<ResumeEntry, 'start_date' | 'end_date'>) => join([...new Set([start_date, end_date])], ' – ')
const shown = (points: Point[]) => points.filter((p) => p.on && p.text.trim())

const contact = ({ contact: c }: Tailored): Block[] => [
  { kind: 'name', text: String(c.name ?? '') },
  { kind: 'contact', text: join([c.location, c.phone, c.email, [c.links ?? []].flat().map((link) => link.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))], ' | ') },
]

/** The place only if the line has room for it, as names and dates matter more. */
function headLine(entry: ResumeEntry): Block {
  const [bold, name] = entry.title ? [entry.title, entry.organization] : [entry.organization, '']
  const room = LINE - join([bold, name, period(entry)]).length
  return { kind: 'entry', bold, text: join([name, entry.location.length + 2 <= room && entry.location]), right: period(entry) }
}

/** The grade, and as many of the courses, the most useful first, as fit on the same line. */
function schoolLine({ detail, courses }: ResumeEntry): string {
  let line = ''
  for (let n = courses.length; n >= 0; n--) {
    line = join([detail, n && `Relevant coursework: ${courses.slice(0, n).join(', ')}`], '. ')
    if (line.length <= LINE) break
  }
  return line
}

const entryBlocks = (entry: ResumeEntry): Block[] => [
  headLine(entry),
  ...(schoolLine(entry) ? [{ kind: 'text', text: schoolLine(entry) } as Block] : []),
  ...shown(entry.points).map(({ text }): Block => ({ kind: 'bullet', text })),
]

/** The entries under one heading, such as all jobs. Awards and the like have a heading of their own. */
export type Section = { heading: string; kind: string; entries: ResumeEntry[] }

/** The headings of the page in their order, with everything below them, also what is switched off. */
export function sectionsOf(doc: Tailored): Section[] {
  return doc.sections.flatMap((kind): Section[] => {
    if (kind === 'skills') return [{ heading: HEADINGS.skills, kind, entries: [] }]
    const entries = doc.entries.filter((e) => e.kind === kind)
    if (kind === 'experience') return entries.length ? [{ heading: HEADINGS.experience, kind, entries }] : [] // all jobs in one
    const main = entries.filter((e) => !e.section)
    const own = [...new Set(entries.map((e) => e.section).filter(Boolean))]
    return [...(main.length ? [{ heading: HEADINGS[kind] ?? 'More', kind, entries: main }] : []), ...own.map((heading) => ({ heading, kind, entries: entries.filter((e) => e.section === heading) }))]
  })
}

export function resumeBlocks(doc: Tailored): Block[] {
  const section = (heading: string, blocks: Block[]): Block[] => (blocks.length ? [{ kind: 'heading', text: heading }, ...blocks] : [])
  return [
    ...contact(doc),
    ...sectionsOf(doc).flatMap(({ heading, kind, entries }) =>
      section(heading, kind === 'skills'
        ? doc.skills.filter((g) => g.skills.length).map((g) => ({ kind: 'skills', bold: g.name, text: g.skills.map((s) => s.text).join(', ') }))
        : entries.filter((e) => e.on).flatMap(entryBlocks))),
  ]
}

export const letterBlocks = (doc: Tailored): Block[] => [
  ...contact(doc),
  ...doc.letter.split(/\n+/).filter((p) => p.trim()).map((text): Block => ({ kind: 'text', text: text.trim() })),
  { kind: 'text', text: String(doc.contact.name ?? '') },
]

/** What a program that reads the finished resume must find in it. */
export const valuesOf = (doc: Tailored): string[] => [
  doc.contact.name, doc.contact.phone, doc.contact.email, ...doc.entries.filter((e) => e.on).flatMap((e) => [e.title, e.organization, e.start_date, e.end_date]),
].flat().filter((value): value is string => !!value)

/** How tightly a page is set, from large to the tightest that is still easy to read. */
export type Size = { font: number; space: number; margin: number; line: number }
export const SIZES: Size[] = [
  { font: 11.5, space: 1, margin: 42, line: 1.22 }, // only for a resume with little to show
  { font: 11, space: 1, margin: 44, line: 1.22 },
  { font: 10.5, space: 0.85, margin: 46, line: 1.2 },
  { font: 10.5, space: 0.6, margin: 40, line: 1.15 },
  { font: 10, space: 0.5, margin: 36, line: 1.12 },
]

const PER_WIDTH = 2.3 // about how many letters fit into a width as large as the font

/** Whether each job and school has its name and dates on one line, as far as the tightest size allows that. */
export function headsFit(blocks: Block[], size: Size, paper: Paper): boolean {
  const room = ({ font, margin }: Size) => ((paper === 'A4' ? 595 : 612) - 2 * margin) / font * PER_WIDTH
  const lengths = blocks.flatMap((b) => (b.kind === 'entry' ? [join([b.bold, b.text, b.right]).length] : []))
  return lengths.every((length) => length <= room(size) || length > room(SIZES.at(-1)!))
}

/** Statements are added until the page is full at this size. A resume in larger letters has room for more. */
export const FULL = SIZES[2]

/** The same size with more air between the lines: 0 is none, 1 is the most that still looks good. */
export const airy = (size: Size, much: number): Size => ({
  ...size, line: size.line + much * (1.42 - size.line), space: size.space + much * (2.2 - size.space),
})

// ---------- Which statements are on the page ----------

const change = (doc: Tailored, edit: (point: Point, entry: ResumeEntry) => Partial<Point>, entries: (entry: ResumeEntry) => Partial<ResumeEntry> = () => ({})): Tailored => ({
  ...doc,
  entries: doc.entries.map((entry) => {
    const next = { ...entry, points: entry.points.map((p) => ({ ...p, ...edit(p, entry) })) }
    return { ...next, ...entries(next) }
  }),
})

/** The statements that can go, the least useful first. The best one of each job stays. */
export function spare(doc: Tailored): Point[] {
  const best = new Set(doc.entries.filter((e) => e.kind === 'experience').map((e) => shown(e.points).sort((a, b) => a.rank - b.rank)[0]))
  return doc.entries.filter((e) => e.on).flatMap((e) => shown(e.points)).filter((p) => !best.has(p)).sort((a, b) => b.rank - a.rank)
}

/** The document without these statements. A project without any disappears; jobs and schools never do. */
export const without = (doc: Tailored, points: Point[]): Tailored =>
  change(doc, (p) => (points.includes(p) ? { on: false } : {}), (e) => (['projects', 'other'].includes(e.kind) && !shown(e.points).length ? { on: false } : {}))

/** Statements that could be added to entries that are on the page, the most useful first. */
export const unused = (doc: Tailored): Point[] =>
  doc.entries.filter((e) => e.on).flatMap((e) => e.points.filter((p) => !p.on && !p.unsure && p.text.trim())).sort((a, b) => a.rank - b.rank)

export const withMore = (doc: Tailored, points: Point[]): Tailored => change(doc, (p) => (points.includes(p) ? { on: true } : {}))
