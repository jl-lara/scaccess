import type {
  MyPermissionsResponseDto,
  MyProfileResponseDto,
  ReportLostCredentialRequestDto,
  ReportLostCredentialResponseDto,
} from '@scaccess/shared'

import { apiFetch } from './httpClient'

/** Devuelve el perfil de empleado, cuenta y credenciales RFID del usuario autenticado. */
export async function getMyProfile(): Promise<MyProfileResponseDto> {
  return apiFetch<MyProfileResponseDto>('/me/profile')
}

/** Lista los permisos de acceso por área asignados al empleado autenticado. */
export async function listMyPermissions(
  params: { activeOnly?: boolean } = {},
): Promise<MyPermissionsResponseDto> {
  const query =
    params.activeOnly !== undefined ? `?activeOnly=${params.activeOnly}` : ''
  return apiFetch<MyPermissionsResponseDto>(`/me/permissions${query}`)
}

/** Reporta como extraviada una credencial RFID activa del empleado autenticado. */
export async function reportMyCredentialLost(
  credentialId: string,
  body: ReportLostCredentialRequestDto = {},
): Promise<ReportLostCredentialResponseDto> {
  const trimmedReason = body.reason?.trim()
  const payload: ReportLostCredentialRequestDto =
    trimmedReason && trimmedReason.length > 0 ? { reason: trimmedReason } : {}

  return apiFetch<ReportLostCredentialResponseDto>(
    `/me/credentials/${encodeURIComponent(credentialId)}/report-lost`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  )
}
