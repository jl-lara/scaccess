import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, ShieldCheck } from 'lucide-react'
import { usePermissions } from '../../lib/permissions'

/**
 * Indicador interactivo en la barra superior que muestra el perfil activo y
 * detalla con transparencia qué vistas, acciones y profundidad de datos tiene habilitadas.
 */
export function RoleScopePopover() {
  const permissions = usePermissions()
  const [open, setOpen] = useState(false)
  const popoverId = useId()
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
      }
    }

    function handlePointerDown(event: MouseEvent) {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false)
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('mousedown', handlePointerDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('mousedown', handlePointerDown)
    }
  }, [open])

  return (
    <div className="role-scope-wrapper" ref={containerRef}>
      <button
        type="button"
        className="role-access-pill"
        title={`Perfil activo: ${permissions.profileLabel}`}
        aria-expanded={open}
        aria-controls={popoverId}
        onClick={() => setOpen((current) => !current)}
      >
        <ShieldCheck size={14} aria-hidden="true" />
        <span>
          {permissions.profileLabel} · {permissions.profileSummary}
        </span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>

      {open ? (
        <div
          id={popoverId}
          className="role-scope-popover"
          role="region"
          aria-label={`Alcance del perfil ${permissions.profileLabel}`}
        >
          <div className="role-scope-header">
            <div>
              <h2 className="role-scope-title">Alcance de tu sesión</h2>
              <p className="role-scope-subtitle">{permissions.visibilityLabel}</p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setOpen(false)}
            >
              Cerrar
            </button>
          </div>

          <div>
            <h3 className="role-scope-section-title">Qué puedes ver y hacer</h3>
            <ul className="role-scope-list">
              {permissions.allowedCapabilities.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>

          {permissions.restrictedCapabilities.length > 0 ? (
            <div>
              <h3 className="role-scope-section-title">Oculto para este perfil</h3>
              <ul className="role-scope-list role-scope-list--muted">
                {permissions.restrictedCapabilities.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
