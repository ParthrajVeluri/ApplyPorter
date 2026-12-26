// Keeps the finished files and the match with the job up to date while the user edits. A page is set
// again half a second after the last change, and an older result never replaces a newer one.
import { useEffect, useState } from 'react'
import { missing } from '@/lib/documents/fonts'
import { letterBlocks, resumeBlocks } from '@/lib/documents/layout'
import { fit, type Made } from '@/lib/documents/pdf'
import { match, type Match, type Tailored } from '@/lib/documents/store'

export type Finished = { resume: Made; letter: Made | null; unknown: string[]; of: Tailored }

export async function finish(doc: Tailored): Promise<Finished> {
  const blocks = resumeBlocks(doc)
  const name = String(doc.contact.name ?? '')
  const resume = await fit(blocks, doc.paper, name)
  const letter = doc.letter.trim() ? await fit(letterBlocks(doc), doc.paper, name, true) : null
  return { resume, letter, unknown: missing(blocks.map((b) => Object.values(b).slice(1).join(' ')).join(' ') + doc.letter), of: doc }
}

export function useFinished(doc: Tailored) {
  const [finished, setFinished] = useState<Finished | null>(null)
  const [found, setFound] = useState<Match | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      finish(doc).then(
        (made) => { if (current) { setFinished(made); setProblem('') } },
        () => { if (current) setProblem('The page could not be made. Try again, or save it as Word.') },
      )
      match(doc).then((now) => { if (current) setFound(now) }, () => {}) // the last one stays if the server cannot be reached
    }, 500)
    return () => { current = false; clearTimeout(timer) }
  }, [doc])
  return { finished, problem, found, fresh: finished?.of === doc }
}
