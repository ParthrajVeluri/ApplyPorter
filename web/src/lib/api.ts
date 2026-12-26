// Asks the server for the user's applications. The types come from the server: npm run types.
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import createClient, { type Middleware } from 'openapi-fetch'
import { toast } from 'sonner'
import type { components, paths } from './api-types'
import { auth } from './auth'

export type Application = components['schemas']['Application']
export type Status = Application['status']
export type NewApplication = components['schemas']['NewApplication']
export type Change = components['schemas']['ApplicationChange']

const withLogin: Middleware = {
  async onRequest({ request }) {
    const { data } = await auth.getSession()
    if (data.session) request.headers.set('Authorization', `Bearer ${data.session.access_token}`)
    return request
  },
  async onResponse({ response }) {
    if (response.ok) return
    if (response.status === 401) await auth.signOut({ scope: 'local' }) // leads to the login page
    const reply = await response.json().catch(() => null)
    throw new Error(typeof reply?.error === 'string' ? reply.error : 'Something went wrong. Please try again.')
  },
}
const api = createClient<paths>({ baseUrl: '/api' })
api.use(withLogin)

const LIST = ['applications']
const latestFirst = (a: Application, b: Application) =>
  b.applied_on.localeCompare(a.applied_on) || b.created_at.localeCompare(a.created_at)

export const applicationsQuery = queryOptions({
  queryKey: LIST,
  queryFn: async ({ signal }) => (await api.GET('/applications', { signal })).data!,
})

export const historyQuery = (number: string) =>
  queryOptions({
    queryKey: ['history', number],
    queryFn: async ({ signal }) =>
      (await api.GET('/applications/{number}/history', { params: { path: { number } }, signal })).data!,
  })

/** Adds an application. The reply has `same_link` instead if one with this link exists. */
export function useAdd() {
  const queries = useQueryClient()
  return useMutation({
    mutationFn: async (body: NewApplication) => (await api.POST('/applications', { body })).data!,
    onSuccess: ({ added }) => {
      if (added) queries.setQueryData<Application[]>(LIST, (old = []) => [...old, added].sort(latestFirst))
    },
  })
}

// Shows a change at once, and takes it back if the server refuses it.
function useInstant<Input>(send: (input: Input) => Promise<unknown>, apply: (list: Application[], input: Input) => Application[]) {
  const queries = useQueryClient()
  return useMutation({
    mutationFn: send,
    scope: { id: 'applications' }, // one after the other, in the order of the clicks
    onMutate: async (input: Input) => {
      await queries.cancelQueries({ queryKey: LIST })
      const before = queries.getQueryData<Application[]>(LIST)
      queries.setQueryData<Application[]>(LIST, (old = []) => apply(old, input))
      return { before }
    },
    onError: (error, _, context) => {
      queries.setQueryData(LIST, context?.before)
      toast.error(error.message)
    },
    onSettled: () =>
      Promise.all([queries.invalidateQueries({ queryKey: LIST }), queries.invalidateQueries({ queryKey: ['history'] })]),
  })
}

/** Changes parts of an application, such as its status. */
export const useChange = () =>
  useInstant(
    ({ number, change }: { number: string; change: Change }) =>
      api.PATCH('/applications/{number}', { params: { path: { number } }, body: change }),
    (list, { number, change }) =>
      list.map((a) => (a.id === number ? ({ ...a, ...change } as Application) : a)).sort(latestFirst),
  )

/** Deletes an application with its history. */
export const useDelete = () =>
  useInstant(
    (number: string) => api.DELETE('/applications/{number}', { params: { path: { number } } }),
    (list, number) => list.filter((a) => a.id !== number),
  )

/** Saves all applications as a file for a spreadsheet. */
export async function exportFile() {
  const { data } = await api.GET('/applications.csv', { parseAs: 'blob' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(data as unknown as Blob)
  link.download = 'applications.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

export const deleteAccount = () => api.DELETE('/account')

/** What the code shared with the extension uses to ask the server: reading a resume, and sorting facts. */
export const askServer = async (path: string, body: unknown) =>
  (await api.POST(path as '/resume', { body: body as components['schemas']['ResumeFile'] })).data
