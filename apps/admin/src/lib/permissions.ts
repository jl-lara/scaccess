import { useMemo } from 'react'
import { useAuth } from '../context/AuthContext'

export const ADMIN_ALLOWED_ROLES: readonly string[] = [
  'admin',
  'operator',
  'auditor',
  'viewer',
]

export type WebPermissionProfile = 'admin' | 'operator' | 'auditor' | 'viewer'

export type DetailVisibilityTier = 'full' | 'audit' | 'operational' | 'minimal'

export interface WebPermissions {
  profile: WebPermissionProfile
  profileLabel: string
  profileSummary: string
  detailLevel: DetailVisibilityTier
  visibilityLabel: string
  isAdmin: boolean
  canWriteCatalog: boolean
  canManageInfrastructure: boolean
  canManageUsers: boolean
  canViewCatalogs: boolean
  canExportReports: boolean
  canUseSimulator: boolean
  canViewFullTechnicalMetadata: boolean
  canViewServerSyncTimings: boolean
  canViewCardUids: boolean
  canViewHardwareDiagnostics: boolean
  canUseMetadataAssistant: boolean
  allowedCapabilities: readonly string[]
  restrictedCapabilities: readonly string[]
}

const PROFILE_TABLE: Record<WebPermissionProfile, WebPermissions> = {
  admin: {
    profile: 'admin',
    profileLabel: 'Administrador',
    profileSummary: 'Control total',
    detailLevel: 'full',
    visibilityLabel: 'Visibilidad 100% (Técnica y Administrativa)',
    isAdmin: true,
    canWriteCatalog: true,
    canManageInfrastructure: true,
    canManageUsers: true,
    canViewCatalogs: true,
    canExportReports: true,
    canUseSimulator: true,
    canViewFullTechnicalMetadata: true,
    canViewServerSyncTimings: true,
    canViewCardUids: true,
    canViewHardwareDiagnostics: true,
    canUseMetadataAssistant: true,
    allowedCapabilities: [
      'Visibilidad completa (100%) de telemetría, metadatos JSON e IDs internos.',
      'Gestión integral de empleados, tarjetas RFID, permisos, áreas y ESP32-S3.',
      'Emisión de credenciales de dispositivos y administración de cuentas y roles.',
      'Simulador en vivo y exportación de reportes PDF.',
    ],
    restrictedCapabilities: [],
  },
  operator: {
    profile: 'operator',
    profileLabel: 'Operador',
    profileSummary: 'Operación diaria',
    detailLevel: 'operational',
    visibilityLabel: 'Operación diaria',
    isAdmin: false,
    canWriteCatalog: true,
    canManageInfrastructure: false,
    canManageUsers: false,
    canViewCatalogs: true,
    canExportReports: true,
    canUseSimulator: true,
    canViewFullTechnicalMetadata: false,
    canViewServerSyncTimings: false,
    canViewCardUids: true,
    canViewHardwareDiagnostics: false,
    canUseMetadataAssistant: true,
    allowedCapabilities: [
      'Alta y edición de empleados, tarjetas RFID y permisos de acceso.',
      'Consulta de bitácora operativa con atajos de resolución y reporte PDF.',
      'Croquis en vivo con simulador de accesos y consulta de conectividad.',
    ],
    restrictedCapabilities: [
      'Sin metadatos JSON crudos ni trazabilidad interna del motor.',
      'Sin gestión de áreas físicas, credenciales de ESP32-S3 ni cuentas y roles.',
    ],
  },
  auditor: {
    profile: 'auditor',
    profileLabel: 'Auditor',
    profileSummary: 'Solo lectura y reportes',
    detailLevel: 'audit',
    visibilityLabel: 'Auditoría y cumplimiento',
    isAdmin: false,
    canWriteCatalog: false,
    canManageInfrastructure: false,
    canManageUsers: false,
    canViewCatalogs: true,
    canExportReports: true,
    canUseSimulator: false,
    canViewFullTechnicalMetadata: false,
    canViewServerSyncTimings: true,
    canViewCardUids: true,
    canViewHardwareDiagnostics: false,
    canUseMetadataAssistant: true,
    allowedCapabilities: [
      'Consulta completa de bitácora con tiempos de lector/servidor y reporte PDF.',
      'Lectura de catálogos de empleados, tarjetas, permisos, áreas y dispositivos.',
      'Condiciones operativas traducidas y croquis en vivo de solo lectura.',
    ],
    restrictedCapabilities: [
      'Sin acciones de creación, edición, revocación ni simulador de accesos.',
      'Sin metadatos JSON crudos, IDs internos del motor ni cuentas y roles.',
    ],
  },
  viewer: {
    profile: 'viewer',
    profileLabel: 'Monitor',
    profileSummary: 'Monitoreo en vivo',
    detailLevel: 'minimal',
    visibilityLabel: 'Monitoreo esencial',
    isAdmin: false,
    canWriteCatalog: false,
    canManageInfrastructure: false,
    canManageUsers: false,
    canViewCatalogs: false,
    canExportReports: false,
    canUseSimulator: false,
    canViewFullTechnicalMetadata: false,
    canViewServerSyncTimings: false,
    canViewCardUids: false,
    canViewHardwareDiagnostics: false,
    canUseMetadataAssistant: false,
    allowedCapabilities: [
      'Indicadores esenciales en vivo de áreas protegidas y accesos de 24 h.',
      'Bitácora resumida en tiempo real y croquis de ocupación por zona.',
    ],
    restrictedCapabilities: [
      'Sin catálogos, UIDs de tarjetas, metadatos técnicos ni tiempos de servidor.',
      'Sin exportación PDF, simulador ni acciones administrativas.',
    ],
  },
}

const PROFILE_PRIORITY: readonly WebPermissionProfile[] = [
  'admin',
  'operator',
  'auditor',
  'viewer',
]

/** Resuelve el perfil y capacidades efectivas de la consola web segun roles. */
export function resolveWebPermissions(roles: readonly string[] | undefined): WebPermissions {
  if (!roles || roles.length === 0) {
    return PROFILE_TABLE.viewer
  }

  for (const candidate of PROFILE_PRIORITY) {
    if (roles.includes(candidate)) {
      return PROFILE_TABLE[candidate]
    }
  }

  return PROFILE_TABLE.viewer
}

/** Hook React con los permisos efectivos de la sesion administrativa actual. */
export function usePermissions(): WebPermissions {
  const { user } = useAuth()
  return useMemo(() => resolveWebPermissions(user?.roles), [user?.roles])
}
