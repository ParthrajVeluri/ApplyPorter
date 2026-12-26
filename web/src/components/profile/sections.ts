// The parts of a resume that can be edited. They match Resume in backend/ai/replies.py.
export type Part = {
  name: string
  label: string
  /** line: one line. long: several sentences. list: one item per line. */
  kind?: 'line' | 'long' | 'list'
  /** The server needs a text here, also an empty one. */
  needed?: boolean
}
const dates: Part[] = [{ name: 'start_date', label: 'Start' }, { name: 'end_date', label: 'End' }]
const highlights: Part = { name: 'highlights', label: 'What you did', kind: 'list' }

export const CONTACT: Part[] = [
  { name: 'name', label: 'Name' },
  { name: 'email', label: 'Email' },
  { name: 'phone', label: 'Phone' },
  { name: 'location', label: 'Location' },
  { name: 'links', label: 'Links', kind: 'list' },
]

/** `heads`: the parts that name an entry while it is closed. */
export const SECTIONS: { name: string; title: string; one: string; heads: string[]; parts: Part[] }[] = [
  {
    name: 'experience', title: 'Experience', one: 'job', heads: ['title', 'company'],
    parts: [{ name: 'title', label: 'Job title' }, { name: 'company', label: 'Company' }, ...dates, { name: 'location', label: 'Location' }, highlights],
  },
  {
    name: 'education', title: 'Education', one: 'school', heads: ['degree', 'field', 'institution'],
    parts: [
      { name: 'institution', label: 'School' }, { name: 'location', label: 'Location' }, { name: 'degree', label: 'Degree' },
      { name: 'field', label: 'Subject' }, ...dates, { name: 'gpa', label: 'Grade' },
      { name: 'courses', label: 'Courses', kind: 'list' }, { name: 'honors', label: 'Honors', kind: 'list' }, { name: 'details', label: 'Details', kind: 'list' },
    ],
  },
  {
    name: 'projects', title: 'Projects', one: 'project', heads: ['name'],
    parts: [{ name: 'name', label: 'Name' }, { name: 'link', label: 'Link' }, ...dates, { name: 'technologies', label: 'Tools and technologies', kind: 'list' }, highlights],
  },
  {
    name: 'certifications', title: 'Certifications', one: 'certification', heads: ['name', 'issuer'],
    parts: [{ name: 'name', label: 'Name', needed: true }, { name: 'issuer', label: 'Issued by' }, { name: 'date', label: 'Date' }],
  },
  {
    name: 'other_sections', title: 'Other', one: 'section', heads: ['title'],
    parts: [{ name: 'title', label: 'Title', needed: true }, { name: 'items', label: 'Items', kind: 'list' }],
  },
]

/** An entry with nothing filled in yet. */
export const blank = (parts: Part[]) =>
  Object.fromEntries(parts.map(({ name, kind, needed }) => [name, kind === 'list' ? [] : needed ? '' : null]))

/** Whether nothing was filled in. */
export const isBlank = (entry: Record<string, unknown>) =>
  Object.values(entry).every((value) => value === null || value === '' || (Array.isArray(value) && !value.length))
