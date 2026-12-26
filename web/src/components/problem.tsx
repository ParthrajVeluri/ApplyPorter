// What the user sees if a page stops working, such as after a saved file was damaged.
import { Button } from '@/components/ui/button'

export function Problem() {
  return (
    <div role="alert" className="mx-auto max-w-md py-24 text-center">
      <h1 className="text-xl font-semibold">This page could not be shown</h1>
      <p className="mt-2 text-sm text-muted-foreground">Your saved files were not changed. If this happens again with the same tailored resume, its file may be damaged.</p>
      <div className="mt-6 flex justify-center gap-2">
        <Button onClick={() => location.reload()}>Try again</Button>
        <Button variant="outline" onClick={() => location.assign('/')}>Back to the start</Button>
      </div>
    </div>
  )
}
