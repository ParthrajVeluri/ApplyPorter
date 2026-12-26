// Tailored resumes: makes one for the job that the extension hands over, and lists the earlier ones.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router'
import { Place } from '@/components/profile/place'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { fullDate } from '@/lib/dates'
import { forgetJob, jobFromExtension, list, open, tailor, type Job } from '@/lib/documents/store'
import { outdated, update, usable, useKnowledge } from '@/lib/knowledge'
import { start, useProfile } from '@/lib/profile'

const Editor = lazy(() => import('@/components/documents/editor'))

export default function Tailor() {
  const user = useOutletContext<string>()
  const { phase, folder, resume } = useProfile()
  const [params] = useSearchParams()
  const { hash } = useLocation()
  const name = params.get('open')
  useEffect(() => void start(user), [user])
  const ready = phase === 'ready'
  const job = useQuery({ queryKey: ['job', hash], queryFn: () => jobFromExtension(hash), enabled: ready && !name, retry: false, staleTime: Infinity, gcTime: 0 })
  const doc = useQuery({ queryKey: ['document', folder, name], queryFn: () => open(name!), enabled: ready && !!name, retry: false, staleTime: Infinity, gcTime: 0 })

  return (
    <div className="mx-auto max-w-4xl">
      <Link to={name ? '/tailor' : '/'} className="text-sm text-link hover:underline">{name ? 'Tailored resumes' : 'Applications'}</Link>
      <div className="mt-2">
        {name ? (
          doc.data ? <Suspense fallback={<Skeleton className="h-60 rounded-xl" />}><Editor key={name} start={doc.data} /></Suspense>
          : phase === 'locked' ? <Card><Place /></Card>
          : doc.isError ? <p className="py-8 text-muted-foreground">{phase === 'ready' && (doc.error.name === 'NotFoundError' ? 'This tailored resume cannot be found here. It may be in another folder.' : doc.error.message)}</p>
          : <Skeleton className="h-60 rounded-xl" />
        ) : (
          <>
            <h1 className="mb-6 text-2xl font-semibold">Tailored resumes</h1>
            {phase === 'loading' && <Skeleton className="h-40 rounded-xl" />}
            {phase === 'locked' && <Card><Place /></Card>}
            {ready && job.isError && <p className="mb-6 rounded-xl bg-card p-4 text-sm">{job.error.message}</p>}
            {ready && job.data && (resume ? <Making job={job.data} /> : (
              <Card>
                <Place />
                <p className="p-5 text-sm text-muted-foreground">To tailor your resume, the portal needs it: choose your folder here, or <Link to="/profile" className="text-link hover:underline">choose your resume</Link>. The job stays open meanwhile.</p>
              </Card>
            ))}
            {ready && <Earlier folder={folder} />}
          </>
        )}
      </div>
    </div>
  )
}

const Card = ({ children }: { children: React.ReactNode }) => <div className="mb-8 divide-y rounded-xl border">{children}</div>

/** Has the resume tailored at once, as the user asked for it in the extension. */
function Making({ job }: { job: Job }) {
  const { resume, facts } = useProfile()
  const { files, busy } = useKnowledge()
  const waiting = outdated(files)
  const queries = useQueryClient()
  const go = useNavigate()
  const make = useMutation({
    mutationFn: async (first: boolean) => {
      if (first) await update()
      return tailor(job, resume!, facts, usable())
    },
    onSuccess: async (doc) => {
      await forgetJob()
      void queries.invalidateQueries({ queryKey: ['documents'] })
      await go(`/tailor?open=${encodeURIComponent(doc.name)}`, { replace: true })
    },
  })
  const asked = useRef(false) // it costs money, so never twice by itself
  useEffect(() => {
    if (asked.current || waiting) return
    asked.current = true
    make.mutate(false)
  }, [make, waiting])
  return (
    <section className="mb-8 rounded-xl border p-5" role="status">
      <h2 className="font-medium wrap-anywhere">{[job.title, job.company].filter(Boolean).join(', ') || 'This job'}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {make.isError ? make.error.message : make.isIdle && waiting ? 'Some of your reference files are new or changed. Should they be read first, so that this resume can use them?' : busy ?? `Tailoring your resume${job.letter ? ' and writing a cover letter, as this form has a place for one' : ''}. This can take a minute.`}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">Your resume, the parts of your facts and knowledge base that fit, and the job description are sent to OpenAI. Private facts are not. <Link to="/settings" className="text-link hover:underline">Where your data goes</Link></p>
      {make.isIdle && waiting && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => { asked.current = true; make.mutate(true) }}>Read them, then tailor</Button>
          <Button variant="outline" onClick={() => { asked.current = true; make.mutate(false) }}>Tailor without them</Button>
        </div>
      )}
      {make.isError && <Button className="mt-4" onClick={() => make.mutate(false)}>Try again</Button>}
    </section>
  )
}

function Earlier({ folder }: { folder: string | null }) {
  const { data } = useQuery({ queryKey: ['documents', folder], queryFn: list, staleTime: 0 })
  if (!data) return null
  if (!data.length) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Open a job in Chrome, open the extension there, and click “Tailor resume”.</p>
  }
  return (
    <ul className="divide-y rounded-xl border" aria-label="Tailored resumes">
      {data.map(({ name, changed }) => (
        <li key={name}>
          <Link to={`/tailor?open=${encodeURIComponent(name)}`} className="flex items-center justify-between gap-4 p-4 hover:bg-muted">
            <span className="min-w-0 font-medium wrap-anywhere">{name}</span>
            <time className="shrink-0 text-sm text-muted-foreground">{fullDate(new Date(changed).toISOString())}</time>
          </Link>
        </li>
      ))}
    </ul>
  )
}
