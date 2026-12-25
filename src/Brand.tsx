import { createContext, type ReactNode, useContext, useState } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { run, supabase } from './lib/supabase'
import { useLoad } from './lib/useLoad'
import { Empty, InTopBar, Loaded } from './ui'

export type Brand = { id: string; name: string; timezone: string }
const Ctx = createContext<Brand | null>(null)
export const useBrand = () => useContext(Ctx)!

/** Screens that work on one brand at a time. The choice is remembered on this device. */
export function BrandScope({ children }: { children: ReactNode }) {
  const load = useLoad(() => run(supabase.from('brands').select('id, name, timezone').order('created_at').returns<Brand[]>()))
  const [id, setId] = useState(() => localStorage.getItem('brand'))
  return (
    <Loaded load={load}>
      {brands => {
        const brand = brands.find(b => b.id === id) ?? brands[0]
        if (!brand) {
          return <Empty title="Add a brand first"><Button asChild className="mt-4"><Link to="/settings">Open Settings</Link></Button></Empty>
        }
        return (
          <Ctx value={brand}>
            {brands.length > 1 && (
              <InTopBar>
                <Select value={brand.id} onValueChange={v => { localStorage.setItem('brand', v); setId(v) }}>
                  <SelectTrigger aria-label="Brand" className="order-2 max-w-56 min-w-0"><SelectValue /></SelectTrigger>
                  <SelectContent position="popper">{brands.map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
                </Select>
              </InTopBar>
            )}
            <div key={brand.id} className="space-y-5">{children}</div>
          </Ctx>
        )
      }}
    </Loaded>
  )
}
