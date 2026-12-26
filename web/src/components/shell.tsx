// The frame around the pages of a logged-in user.
import { FilePenLineIcon, FileUserIcon, LogOutIcon, SettingsIcon, UserIcon } from 'lucide-react'
import { Suspense, useState } from 'react'
import { Link, Outlet } from 'react-router'
import { Ask } from '@/components/ask'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { logOut } from '@/lib/auth'

// The profile's code is loaded only when it is needed.
const profile = () => import('@/lib/profile')

export function Shell({ email, user }: { email: string; user: string }) {
  const [asking, setAsking] = useState(false)
  const leave = async (exportFirst = false) => {
    const { exportUnsaved, forget } = await profile()
    if (exportFirst) exportUnsaved()
    await forget()
    await logOut()
  }
  const askToLeave = async () => {
    const { start, unsaved } = await profile()
    await start(user)
    if (unsaved()) setAsking(true)
    else await leave()
  }
  return (
    <div className="mx-auto min-h-dvh max-w-5xl px-4 sm:px-6">
      <header className="flex h-16 items-center justify-between">
        <Link to="/" className="flex items-center gap-2.5 rounded-md font-semibold outline-offset-4">
          <img src="/icon.svg" alt="" className="size-7 rounded-lg" />
          ApplyPorter
        </Link>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-lg" aria-label="Account"><UserIcon /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{email}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild><Link to="/profile"><FileUserIcon />Profile</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/tailor"><FilePenLineIcon />Tailored resumes</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/settings"><SettingsIcon />Settings</Link></DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void askToLeave()}><LogOutIcon />Log out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <main className="pt-4 pb-20"><Suspense><Outlet context={user} /></Suspense></main>
      <Ask
        open={asking}
        title="Export your profile first?"
        text="Your resume and facts are not in a folder. Logging out removes them from this browser, and what you did not export is lost."
        no="Stay"
        also={{ label: 'Log out without it', onClick: () => void leave() }}
        yes="Export and log out"
        onYes={() => void leave(true)}
        onNo={() => setAsking(false)}
      />
    </div>
  )
}
