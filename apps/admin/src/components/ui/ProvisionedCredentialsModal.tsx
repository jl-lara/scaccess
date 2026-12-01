import { useState } from 'react'
import { ClipboardCopy } from 'lucide-react'
import { Modal } from './Modal'
import { NoticeBanner } from './NoticeBanner'

export interface ProvisionedCredentialsInfo {
  title: string
  subtitle: string
  email: string
  temporaryPassword: string
}

interface ProvisionedCredentialsModalProps {
  info: ProvisionedCredentialsInfo
  onClose: () => void
}

export function ProvisionedCredentialsModal({
  info,
  onClose,
}: ProvisionedCredentialsModalProps) {
  const [copyStatus, setCopyStatus] = useState<string | null>(null)

  async function handleCopy() {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
        throw new Error('Clipboard no disponible')
      }
      await navigator.clipboard.writeText(info.temporaryPassword)
      setCopyStatus('Contraseña copiada al portapapeles.')
    } catch {
      setCopyStatus(
        'No se pudo copiar automáticamente. Selecciona la contraseña y cópiala manualmente.',
      )
    }
  }

  return (
    <Modal title={info.title} description={info.subtitle} size="wide" onClose={onClose}>
      <NoticeBanner variant="warning">
        Esta contraseña temporal solo se muestra una vez. Cópiala y entrégala de forma segura; el
        usuario podrá cambiarla desde Accesa Móvil.
      </NoticeBanner>

      <div className="detail-grid">
        <div className="detail-item">
          <div className="detail-label">Correo de acceso</div>
          <div className="detail-value mono-text" translate="no">
            {info.email}
          </div>
        </div>
      </div>

      <div className="token-display">
        <pre className="code-block" aria-label="Contraseña temporal" translate="no">
          {info.temporaryPassword}
        </pre>
        <button type="button" className="btn btn-primary" onClick={() => void handleCopy()}>
          <ClipboardCopy size={16} aria-hidden="true" />
          Copiar contraseña
        </button>
      </div>

      {copyStatus ? (
        <p className="form-hint" role="status">
          {copyStatus}
        </p>
      ) : null}

      <div className="modal-footer">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Entendido
        </button>
      </div>
    </Modal>
  )
}
