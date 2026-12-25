// The frame around the pages of a logged-in user.
import { LogOutIcon, SettingsIcon, UserIcon } from 'lucide-react'
import { Suspense } from 'react'
import { Link, Outlet } from 'react-router'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { auth } from '@/lib/auth'

export function Shell({ email }: { email: string }) {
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
            <DropdownMenuItem asChild><Link to="/settings"><SettingsIcon />Settings</Link></DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void auth.signOut({ scope: 'local' })}><LogOutIcon />Log out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <main className="pt-4 pb-20"><Suspense><Outlet /></Suspense></main>
    </div>
  )
}
