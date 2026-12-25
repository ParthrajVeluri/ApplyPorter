// The user's account: password, a copy of the data, where data goes, and deleting everything.
import { useMutation } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { deleteAccount, exportFile } from '@/lib/api'
import { auth, explain, useSession } from '@/lib/auth'

const say = (error: Error) => void toast.error(error.message)

export default function Settings() {
  const email = useSession()?.user.email ?? ''
  const password = useMutation({
    mutationFn: async () => {
      const { error } = await auth.resetPasswordForEmail(email)
      if (error) throw new Error(explain(error))
    },
    onSuccess: () => toast.success(`We sent a link to ${email}`),
    onError: say,
  })
  const save = useMutation({ mutationFn: exportFile, onError: say })
  const remove = useMutation({
    mutationFn: async () => {
      await deleteAccount()
      await (await import('@/lib/profile')).forget(true)
      await auth.signOut({ scope: 'local' })
    },
    onSuccess: () => toast.success('Your account was deleted.'),
    onError: say,
  })
  return (
    <div className="mx-auto max-w-2xl">
      <Link to="/" className="text-sm text-link hover:underline">Applications</Link>
      <h1 className="mt-2 mb-6 text-2xl font-semibold">Settings</h1>
      <div className="divide-y rounded-xl border">
        <Row title="Email" text={email} />
        <Row title="Password" text="We email you a link to choose a new one.">
          <Button variant="outline" disabled={password.isPending} onClick={() => password.mutate()}>Change password</Button>
        </Row>
        <Row title="Your applications" text="A file for Excel and other spreadsheets.">
          <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate()}>Export</Button>
        </Row>
        <Row
          title="Where your data goes"
          text="We keep your login, and the company, job title, link, date and status of each application. Your resume, facts and answers are not stored on our server. When your resume is read or a form is filled in, that text passes through our server to OpenAI. OpenAI does not train on it unless we opt in, may keep it for up to 30 days to check for abuse, and may keep an encrypted form of your profile for up to 24 hours. Private facts are not sent to OpenAI."
        />
        <Row title="Delete account" text="Deletes your login and all applications for good. Files on your device stay.">
          <AlertDialog>
            <AlertDialogTrigger asChild><Button variant="destructive">Delete account</Button></AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete your account?</AlertDialogTitle>
                <AlertDialogDescription>All your applications will be gone for good, and your profile is removed from this browser. Export them first if you want a copy. Files in your folder stay.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep my account</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>Delete everything</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </Row>
      </div>
    </div>
  )
}

const Row = ({ title, text, children }: { title: string; text: string; children?: ReactNode }) => (
  <section className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-5">
    <div className="min-w-0 flex-1 basis-60">
      <h2 className="font-medium">{title}</h2>
      <p className="text-sm wrap-anywhere text-muted-foreground">{text}</p>
    </div>
    {children}
  </section>
)
