import type {
  MyPermissionsResponseDto,
  MyProfileResponseDto,
  ReportLostCredentialResponseDto,
} from '@scaccess/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockApiFetch } = vi.hoisted(() => ({
  mockApiFetch: vi.fn(),
}))

vi.mock('../src/api/httpClient', () => ({
  apiFetch: mockApiFetch,
}))

import {
  getMyProfile,
  listMyPermissions,
  reportMyCredentialLost,
} from '../src/api/meApi'

const sampleProfile: MyProfileResponseDto = {
  account: {
    id: 'acc-1',
    authUserId: 'auth-1',
    employeeId: 'emp-1',
    email: 'ana.lopez@utt.edu.mx',
    status: 'active',
    roles: ['employee'],
    lastLoginAt: '2026-11-10T10:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-11-10T10:00:00.000Z',
  },
  employee: {
    id: 'emp-1',
    employeeCode: 'EMP-001',
    firstName: 'Ana',
    lastName: 'López',
    email: 'ana.lopez@utt.edu.mx',
    department: 'Ingeniería',
    position: 'Técnico de laboratorio',
    status: 'active',
    hiredAt: '2025-02-01T00:00:00.000Z',
  },
  credentials: [
    {
      id: 'cred-1',
      cardUid: '04A1B2C3D4E5F6',
      label: 'Tarjeta principal',
      status: 'active',
      issuedAt: '2025-02-01T00:00:00.000Z',
      deactivatedAt: null,
    },
  ],
}

const samplePermissions: MyPermissionsResponseDto = {
  data: [
    {
      id: 'perm-1',
      areaId: 'area-1',
      validFrom: null,
      validTo: null,
      schedule: null,
      revokedAt: null,
      area: {
        id: 'area-1',
        code: 'MAIN_ENTRANCE',
        name: 'Acceso Principal',
        description: null,
        isActive: true,
        timezone: 'America/Tijuana',
      },
    },
  ],
}

const sampleLostResponse: ReportLostCredentialResponseDto = {
  credential: {
    id: 'cred-1',
    cardUid: '04A1B2C3D4E5F6',
    label: 'Tarjeta principal',
    status: 'lost',
    issuedAt: '2025-02-01T00:00:00.000Z',
    deactivatedAt: '2026-11-26T12:00:00.000Z',
    deactivationReason: 'Extraviada en laboratorio',
  },
}

describe('meApi', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('consulta /me/profile al obtener el perfil propio', async () => {
    mockApiFetch.mockResolvedValueOnce(sampleProfile)

    const result = await getMyProfile()

    expect(mockApiFetch).toHaveBeenCalledWith('/me/profile')
    expect(result).toEqual(sampleProfile)
  })

  it('consulta /me/permissions sin query string cuando no se indica activeOnly', async () => {
    mockApiFetch.mockResolvedValueOnce(samplePermissions)

    const result = await listMyPermissions()

    expect(mockApiFetch).toHaveBeenCalledWith('/me/permissions')
    expect(result).toEqual(samplePermissions)
  })

  it('serializa activeOnly=true y activeOnly=false al consultar /me/permissions', async () => {
    mockApiFetch.mockResolvedValueOnce(samplePermissions)
    await listMyPermissions({ activeOnly: true })
    expect(mockApiFetch).toHaveBeenCalledWith('/me/permissions?activeOnly=true')

    mockApiFetch.mockResolvedValueOnce(samplePermissions)
    await listMyPermissions({ activeOnly: false })
    expect(mockApiFetch).toHaveBeenCalledWith('/me/permissions?activeOnly=false')
  })

  it('envia POST a /me/credentials/:id/report-lost con reason recortado cuando se proporciona', async () => {
    mockApiFetch.mockResolvedValueOnce(sampleLostResponse)

    const result = await reportMyCredentialLost('cred/1?special=true', {
      reason: '  Extraviada en laboratorio  ',
    })

    expect(mockApiFetch).toHaveBeenCalledWith(
      `/me/credentials/${encodeURIComponent('cred/1?special=true')}/report-lost`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: 'Extraviada en laboratorio' }),
      },
    )
    expect(result).toEqual(sampleLostResponse)
  })

  it('envia cuerpo vacio {} cuando reason se omite o contiene solo espacios', async () => {
    mockApiFetch.mockResolvedValueOnce(sampleLostResponse)
    await reportMyCredentialLost('cred-1')
    expect(mockApiFetch).toHaveBeenCalledWith('/me/credentials/cred-1/report-lost', {
      method: 'POST',
      body: JSON.stringify({}),
    })

    mockApiFetch.mockResolvedValueOnce(sampleLostResponse)
    await reportMyCredentialLost('cred-1', { reason: '   \n\t  ' })
    expect(mockApiFetch).toHaveBeenLastCalledWith('/me/credentials/cred-1/report-lost', {
      method: 'POST',
      body: JSON.stringify({}),
    })
  })
})
