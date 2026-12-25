import { cn } from 'cn'
import { ArrowRight, TriangleAlert } from 'lucide-react'
import { type ComponentProps, createContext, type ReactNode, type RefObject, useContext } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import type { Load } from '@/lib/useLoad'
import type { ToastItem, ToastStackHandle } from '@/components/motion/toast-stack'

/** The place in the top bar where a screen puts its title and tools. Undefined when there is no top bar. */
export const TopBar = createContext<HTMLElement | null | undefined>(undefined)

export function InTopBar({ children }: { children: ReactNode }) {
  const bar = useContext(TopBar)
  return bar === undefined ? children : bar && createPortal(children, bar)
}

export function Page({ title, tools, width = 'max-w-[1320px]', children }: { title: string; tools?: ReactNode; width?: string; children: ReactNode }) {
  return (
    <main className={cn('w-full space-y-5 px-4 py-5 md:px-8 md:py-6', width)}>
      <InTopBar>
        <h1 className="order-1 truncate text-2xl leading-tight font-semibold tracking-[-0.01em] max-md:text-xl">{title}</h1>
        {tools && <div className="order-3 ml-auto flex items-center gap-2 max-md:hidden">{tools}</div>}
      </InTopBar>
      {children}
    </main>
  )
}

export function SectionTitle({ children, count, id }: { children: ReactNode; count?: number; id?: string }) {
  return (
    <h2 id={id} className="flex scroll-mt-24 items-baseline gap-2 text-lg font-semibold">
      {children}
      {!!count && <span className="text-[15px] font-normal text-muted-foreground tabular-nums">{count}</span>}
    </h2>
  )
}

/** A message in the page itself. Only problems are read out at once. */
export function Note({ tone = 'wait', className, ...props }: { tone?: 'wait' | 'stop' | 'good' } & ComponentProps<'div'>) {
  return <div className={cn('rounded-xl px-4 py-3', { wait: 'bg-wait-soft text-wait', stop: 'bg-stop-soft text-stop', good: 'bg-stamp-soft text-primary' }[tone], className)} {...props} />
}

export function ErrorNote({ text, retry }: { text: string; retry?: () => void }) {
  return (
    <Note tone="stop" role="alert" className="flex flex-wrap items-center gap-3">
      <TriangleAlert className="size-5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 break-words">{text}</p>
      {retry && <Button variant="stop" onClick={retry}>Try again</Button>}
    </Note>
  )
}

export function Empty({ title, children, className }: { title: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-2xl border border-dashed border-ink/20 px-6 py-8 text-center', className)}>
      <p className="font-medium">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-pretty text-muted-foreground">{children}</div>}
    </div>
  )
}

/** One place for loading, error and loaded states. */
export function Loaded<T>({ load, children, lines = 3 }: { load: Load<T>; children: (data: T) => ReactNode; lines?: number }) {
  return (
    <>
      {load.error && <ErrorNote text={load.error} retry={() => void load.reload()} />}
      {load.data !== undefined ? children(load.data) : load.loading && (
        <div role="status" className="space-y-3">
          <span className="sr-only">Loading…</span>
          {Array.from({ length: lines }, (_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}
        </div>
      )}
    </>
  )
}

export function SwitchRow({ label, hint, checked, disabled, onChange }: {
  label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start justify-between gap-6 py-1.5">
      <span>
        <span className="block font-medium">{label}</span>
        {hint && <span className="block text-sm text-pretty text-muted-foreground">{hint}</span>}
      </span>
      <Switch className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  )
}

/** A label over its control, with an optional line of help. */
export function Field({ label, hint, className, children }: { label: string; hint?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <label className={cn('block space-y-1.5', className)}>
      <span className="block font-medium">{label}</span>
      {children}
      {hint && <span className="block text-sm text-pretty text-muted-foreground">{hint}</span>}
    </label>
  )
}

/** A row that leads to where something can be done. */
export function Go({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="group flex min-h-12 items-center gap-3 px-6 py-2.5 font-medium max-md:px-4 transition-colors hover:bg-muted focus-visible:-outline-offset-2">
      <span className="min-w-0 flex-1">{children}</span>
      <ArrowRight aria-hidden className="size-[18px] shrink-0 text-primary transition-transform group-hover:translate-x-0.5" />
    </Link>
  )
}

type Asking = { title: string; children?: ReactNode; action: ReactNode; stop?: boolean; onConfirm: () => void }
  & ({ trigger: ReactNode; open?: never; onOpenChange?: never } | { trigger?: never; open: boolean; onOpenChange: (open: boolean) => void })

/** Asks before something that matters. Nothing happens unless the second button is pressed. */
export function Confirm({ trigger, open, onOpenChange, title, children, action, stop, onConfirm }: Asking) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {trigger && <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>}
      <AlertDialogContent {...(!children && { 'aria-describedby': undefined })}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {children && <AlertDialogDescription asChild><div className="text-pretty">{children}</div></AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          {typeof action === 'string'
            ? <AlertDialogAction variant={stop ? 'destructive' : 'default'} onClick={onConfirm}>{action}</AlertDialogAction>
            : action}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** A short word in the corner after something worked. Problems stay next to what caused them instead. */
export const toasts: RefObject<ToastStackHandle | null> = { current: null }
export const say = (title: string, description?: string, kind: ToastItem['kind'] = 'success') =>
  void toasts.current?.push({ kind, title, description })

/** The public pages, which are plain files outside this app. */
export const PolicyLinks = ({ className }: { className?: string }) => (
  <nav aria-label="Policies" className={cn('flex flex-wrap gap-x-5 text-sm', className)}>
    {[['/privacy', 'Privacy Policy'], ['/terms', 'Terms of Service'], ['/data-deletion', 'Data deletion']].map(([to, label]) => (
      <a key={to} href={to} className="inline-flex min-h-11 items-center text-muted-foreground underline underline-offset-4 hover:text-ink">{label}</a>
    ))}
  </nav>
)
