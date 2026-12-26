// Small parts of the profile page: a button for files, and a row.
import type { ComponentProps, ReactNode } from 'react'
import { Button } from '@/components/ui/button'

/** `id` and `label` are for the field itself. */
export function FileButton({ id, label, accept, onFiles, multiple, disabled, children, ...props }: Omit<ComponentProps<typeof Button>, 'children'> & {
  label?: string; accept: string; onFiles: (files: File[]) => void; multiple?: boolean; children: ReactNode
}) {
  return (
    <Button asChild variant="outline" {...props}>
      <label className="cursor-pointer has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:pointer-events-none has-disabled:opacity-50">
        {children}
        <input
          id={id}
          type="file"
          aria-label={label}
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          className="sr-only"
          onChange={({ target }) => {
            const files = Array.from(target.files ?? [])
            target.value = '' // so that the same file can be chosen again
            if (files.length) onFiles(files)
          }}
        />
      </label>
    </Button>
  )
}

export const Row = ({ icon, title, text, live, children }: { icon: ReactNode; title: string; text: string; live?: boolean; children: ReactNode }) => (
  <section className="flex flex-wrap items-center gap-x-4 gap-y-3 p-5 [&>svg]:size-5 [&>svg]:text-muted-foreground">
    {icon}
    <div className="min-w-0 flex-1 basis-60">
      <h2 className="font-medium wrap-anywhere">{title}</h2>
      <p className="text-sm text-muted-foreground" role={live ? 'status' : undefined}>{text}</p>
    </div>
    <div className="flex flex-wrap gap-2">{children}</div>
  </section>
)
