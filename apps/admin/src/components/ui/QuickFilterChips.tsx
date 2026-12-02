import type { LucideIcon } from 'lucide-react'

export interface QuickFilterChipItem {
  id: string
  label: string
  active: boolean
  icon?: LucideIcon
  count?: number
  onSelect: () => void
}

export interface QuickFilterChipsProps {
  label?: string
  ariaLabel: string
  items: readonly QuickFilterChipItem[]
}

/**
 * Barra de chips interactivos de un clic para aplicar filtros frecuentes sin
 * recorrer controles avanzados.
 */
export function QuickFilterChips({ label, ariaLabel, items }: QuickFilterChipsProps) {
  if (items.length === 0) {
    return null
  }

  return (
    <div className="quick-filter-bar" role="group" aria-label={ariaLabel}>
      {label ? <span className="quick-filter-label">{label}</span> : null}
      {items.map((item) => {
        const Icon = item.icon
        return (
          <button
            key={item.id}
            type="button"
            className={`filter-chip${item.active ? ' is-active' : ''}`}
            aria-pressed={item.active}
            onClick={item.onSelect}
          >
            {Icon ? <Icon size={13} aria-hidden="true" /> : null}
            <span>{item.label}</span>
            {typeof item.count === 'number' ? (
              <span className="mono-text">{item.count}</span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
