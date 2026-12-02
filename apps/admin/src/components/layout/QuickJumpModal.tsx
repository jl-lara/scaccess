import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  ArrowRight,
  Building2,
  Cpu,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  Moon,
  Search,
  Sun,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useTheme } from '../../context/ThemeContext'
import { usePermissions, type WebPermissions } from '../../lib/permissions'
import { Modal } from '../ui/Modal'

interface QuickJumpEntry {
  id: string
  title: string
  description: string
  keywords: string
  icon: LucideIcon
  to?: string
  action?: () => void
}

function buildQuickJumpEntries(
  permissions: WebPermissions,
  isDark: boolean,
  toggleTheme: () => void,
): QuickJumpEntry[] {
  const entries: QuickJumpEntry[] = [
    {
      id: 'dashboard',
      title: 'Panel de control',
      description: 'Indicadores clave y actividad reciente del sistema',
      keywords: 'inicio dashboard monitoreo kpi resumen',
      icon: LayoutDashboard,
      to: '/',
    },
    {
      id: 'access-events',
      title: 'Bitácora de accesos',
      description: permissions.canExportReports
        ? 'Historial inmutable, filtros y exportación PDF'
        : 'Lecturas RFID recientes en tiempo real',
      keywords: 'eventos bitacora historial lecturas rfid denegados',
      icon: Activity,
      to: '/access-events',
    },
    {
      id: 'access-events-denied',
      title: 'Ver accesos denegados',
      description: 'Abrir bitácora filtrada por intentos rechazados',
      keywords: 'rechazos denegados alertas seguridad',
      icon: Activity,
      to: '/access-events?decision=denied',
    },
    {
      id: 'areas',
      title: permissions.canViewCatalogs ? 'Áreas físicas y croquis' : 'Croquis en vivo',
      description: permissions.canUseSimulator
        ? 'Zonas protegidas, ocupación en tiempo real y simulador'
        : 'Ocupación y flujo en tiempo real por zona',
      keywords: 'areas zonas croquis mapa ocupacion simulador',
      icon: Building2,
      to: '/areas',
    },
  ]

  if (permissions.canViewCatalogs) {
    entries.push(
      {
        id: 'employees',
        title: 'Empleados',
        description: permissions.canWriteCatalog
          ? 'Directorio y alta/edición de personal acreditado'
          : 'Consulta del directorio de personal',
        keywords: 'personal empleados directorio altas',
        icon: Users,
        to: '/employees',
      },
      {
        id: 'credentials',
        title: 'Tarjetas RFID',
        description: permissions.canWriteCatalog
          ? 'Registro, bloqueo y estado de credenciales'
          : 'Inventario de tarjetas RFID',
        keywords: 'tarjetas credenciales rfid uid bloqueo',
        icon: CreditCard,
        to: '/credentials',
      },
      {
        id: 'permissions',
        title: 'Permisos de acceso',
        description: permissions.canWriteCatalog
          ? 'Otorgar o revocar permisos por empleado y área'
          : 'Matriz vigente de permisos',
        keywords: 'permisos reglas vigencias horarios',
        icon: KeyRound,
        to: '/permissions',
      },
      {
        id: 'devices',
        title: 'Controladores ESP32',
        description: permissions.isAdmin
          ? 'Inventario, tokens de dispositivo y estado de sincronización'
          : 'Conectividad y estado de sincronización de lectores',
        keywords: 'dispositivos esp32 controladores lectores sync',
        icon: Cpu,
        to: '/devices',
      },
    )
  }

  if (permissions.canManageUsers) {
    entries.push({
      id: 'users',
      title: 'Cuentas y roles',
      description: 'Administración de usuarios y asignación de roles',
      keywords: 'cuentas usuarios roles administradores',
      icon: UserCog,
      to: '/users',
    })
  }

  entries.push({
    id: 'toggle-theme',
    title: isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro',
    description: 'Alterna la apariencia visual de la consola',
    keywords: 'tema claro oscuro apariencia contraste',
    icon: isDark ? Sun : Moon,
    action: toggleTheme,
  })

  return entries
}

export interface QuickJumpModalProps {
  onClose: () => void
}

/**
 * Paleta de navegación y acciones rápidas filtrada estrictamente según el rol activo.
 */
export function QuickJumpModal({ onClose }: QuickJumpModalProps) {
  const navigate = useNavigate()
  const permissions = usePermissions()
  const { theme, toggleTheme } = useTheme()
  const isDark = theme === 'dark'
  const [query, setQuery] = useState('')
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    searchInputRef.current?.focus()
  }, [])

  const entries = useMemo(
    () => buildQuickJumpEntries(permissions, isDark, toggleTheme),
    [permissions, isDark, toggleTheme],
  )

  const filteredEntries = useMemo(() => {
    const normalized = query
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
    if (!normalized) {
      return entries
    }
    return entries.filter((entry) => {
      const haystack = `${entry.title} ${entry.description} ${entry.keywords}`
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
      return haystack.includes(normalized)
    })
  }, [entries, query])

  function handleSelect(entry: QuickJumpEntry) {
    if (entry.to) {
      navigate(entry.to)
    } else if (entry.action) {
      entry.action()
    }
    onClose()
  }

  return (
    <Modal
      title="Ir a módulo o acción"
      description={`Opciones habilitadas para tu perfil ${permissions.profileLabel}.`}
      onClose={onClose}
    >
      <div className="form-field">
        <label className="form-label" htmlFor="quick-jump-search">
          Buscar módulo o acción rápida
        </label>
        <div className="croquis__search-row" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Search size={16} aria-hidden="true" />
          <input
            ref={searchInputRef}
            id="quick-jump-search"
            type="search"
            className="input-control"
            style={{ width: '100%' }}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Ej. bitácora, empleados, croquis, denegados…"
            autoComplete="off"
          />
        </div>
      </div>

      <div className="quick-jump-list" role="list" aria-label="Resultados de navegación rápida">
        {filteredEntries.length === 0 ? (
          <p className="quick-jump-empty">
            No hay módulos o acciones disponibles que coincidan con "{query.trim()}".
          </p>
        ) : (
          filteredEntries.map((entry) => {
            const Icon = entry.icon
            return (
              <button
                key={entry.id}
                type="button"
                className="quick-jump-item"
                role="listitem"
                onClick={() => handleSelect(entry)}
              >
                <span className="quick-jump-item-main">
                  <span className="quick-action-icon" aria-hidden="true">
                    <Icon size={16} />
                  </span>
                  <span>
                    <span className="quick-jump-item-title">{entry.title}</span>
                    <span className="quick-jump-item-desc" style={{ display: 'block' }}>
                      {entry.description}
                    </span>
                  </span>
                </span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            )
          })
        )}
      </div>
    </Modal>
  )
}
