import { createContext, type ReactNode, useContext, useState } from 'react'
import { Link } from 'react-router'
import { run, supabase } from './lib/supabase'
import { useLoad } from './lib/useLoad'
import { Empty, Loaded } from './ui'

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
          return <Empty title="Add a brand first"><Link className="btn btn-primary mt-3" to="/settings">Open Settings</Link></Empty>
        }
        return (
          <Ctx value={brand}>
            {brands.length > 1 && (
              <select className="field" aria-label="Brand" value={brand.id}
                onChange={e => { localStorage.setItem('brand', e.target.value); setId(e.target.value) }}>
                {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}
            <div key={brand.id} className="space-y-4">{children}</div>
          </Ctx>
        )
      }}
    </Loaded>
  )
}
