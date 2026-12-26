// Starts the portal: its pages, and who may see them.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, Outlet, RouterProvider } from 'react-router'
import { Toaster } from '@/components/ui/sonner'
import { Shell } from '@/components/shell'
import { auth, useSession } from '@/lib/auth'
import './index.css'

const queries = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } })
auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') queries.clear() // the next user must not see this one's list
})

// Each page is its own file, so that a visitor loads only what is needed.
const Dashboard = lazy(() => import('@/pages/dashboard'))
const Profile = lazy(() => import('@/pages/profile'))
const Settings = lazy(() => import('@/pages/settings'))
const Login = lazy(() => import('@/pages/login'))
const Forgot = lazy(() => import('@/pages/forgot'))
const Confirm = lazy(() => import('@/pages/confirm'))
const Password = lazy(() => import('@/pages/password'))

/** Pages that need a login. */
function Private() {
  const session = useSession()
  if (session === undefined) return null
  return session ? <Shell email={session.user.email ?? ''} user={session.user.id} /> : <Navigate to="/login" replace />
}

/** Pages for visitors who are not logged in. */
function Public() {
  const session = useSession()
  if (session === undefined) return null
  return session ? <Navigate to="/" replace /> : <Outlet />
}

const router = createBrowserRouter([
  {
    element: <Private />,
    children: [
      { path: '/', element: <Dashboard /> },
      { path: '/profile', element: <Profile /> },
      { path: '/settings', element: <Settings /> },
    ],
  },
  {
    element: <Public />,
    children: [
      { path: '/login', element: <Login key="login" /> },
      { path: '/signup', element: <Login key="signup" isNew /> },
      { path: '/forgot', element: <Forgot /> },
    ],
  },
  { path: '/confirm', element: <Confirm /> },
  { path: '/password', element: <Password /> },
  { path: '*', element: <Navigate to="/" replace /> },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <Suspense>
        <RouterProvider router={router} />
      </Suspense>
      <Toaster position="bottom-center" />
    </QueryClientProvider>
  </StrictMode>,
)
