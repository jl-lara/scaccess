import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../src/lib/api'
import { UsersPage } from '../src/pages/UsersPage'
import {
  EMPLOYEES,
  ROLES,
  USER_ADMIN,
  USER_AUDITOR,
  USERS,
  makeAuth,
  paginated,
} from './fixtures'
import { renderWithAuth } from './renderWithAuth'

vi.mock('../src/lib/api', () => ({
  api: {
    listUsers: vi.fn(),
    listRoles: vi.fn(),
    listEmployees: vi.fn(),
    createUser: vi.fn(),
    updateUser: vi.fn(),
  },
}))

describe('UsersPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.listUsers).mockResolvedValue(paginated(USERS))
    vi.mocked(api.listRoles).mockResolvedValue(ROLES)
    vi.mocked(api.listEmployees).mockResolvedValue(paginated(EMPLOYEES, 1, 100))
    vi.mocked(api.createUser).mockResolvedValue(USER_ADMIN)
    vi.mocked(api.updateUser).mockResolvedValue({ ...USER_AUDITOR, status: 'active' })
  })

  it('shows an explicit permissions notice to non-admin accounts without fetching users', async () => {
    renderWithAuth(<UsersPage />, makeAuth(['auditor']))

    expect(await screen.findByText('Permisos insuficientes')).toBeInTheDocument()
    expect(screen.getByText(/solo una cuenta con rol Administrador/i)).toBeInTheDocument()
    expect(api.listUsers).not.toHaveBeenCalled()
  })

  it('renders accounts with linked employees and role badges', async () => {
    renderWithAuth(<UsersPage />, makeAuth(['admin']))

    const table = await screen.findByRole('table')
    expect(within(table).getByText('admin.qa@scaccess.local')).toBeInTheDocument()
    expect(within(table).getByText('auditor.qa@scaccess.local')).toBeInTheDocument()
    expect(within(table).getByText('Administrador')).toBeInTheDocument()
    expect(within(table).getByText('Auditor')).toBeInTheDocument()
    expect(within(table).getByText('Deshabilitada')).toBeInTheDocument()
    expect(within(table).getByText('Ana Torres')).toBeInTheDocument()
    expect(api.listRoles).toHaveBeenCalledTimes(1)
  })

  it('automatically provisions a user account with temporary password when no UUID or password is provided', async () => {
    vi.mocked(api.createUser).mockResolvedValueOnce({
      ...USER_AUDITOR,
      employeeId: null,
      email: 'nuevo.auditor@scaccess.local',
      status: 'active',
      temporaryPassword: 'UserTemp!987',
    })

    renderWithAuth(<UsersPage />, makeAuth(['admin']))

    await screen.findByRole('table')
    fireEvent.click(screen.getByRole('button', { name: 'Nueva cuenta' }))

    const dialog = screen.getByRole('dialog', { name: 'Nueva cuenta' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(within(dialog).queryByLabelText('UUID de Supabase Auth')).not.toBeInTheDocument()
    expect(within(dialog).getByLabelText('Contraseña inicial (opcional)')).toHaveValue('')

    fireEvent.change(within(dialog).getByLabelText('Correo electrónico'), {
      target: { value: 'nuevo.auditor@scaccess.local' },
    })
    expect(within(dialog).getByRole('checkbox', { name: /Auditor/ })).toBeChecked()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cuenta' }))

    await waitFor(() => {
      expect(api.createUser).toHaveBeenCalledTimes(1)
    })

    const payload = vi.mocked(api.createUser).mock.calls[0]?.[0]
    expect(payload).toEqual({
      email: 'nuevo.auditor@scaccess.local',
      employeeId: null,
      status: 'active',
      roleCodes: ['auditor'],
    })
    expect(payload).not.toHaveProperty('authUserId')
    expect(payload).not.toHaveProperty('password')

    expect(await screen.findByText('Cuenta creada correctamente.')).toBeInTheDocument()

    const credentialsDialog = screen.getByRole('dialog', { name: 'Cuenta de usuario creada' })
    expect(within(credentialsDialog).getByText('UserTemp!987')).toBeInTheDocument()
    expect(
      within(credentialsDialog).getByRole('button', { name: 'Copiar contraseña' }),
    ).toBeInTheDocument()

    fireEvent.click(within(credentialsDialog).getByRole('button', { name: 'Entendido' }))
    expect(screen.queryByRole('dialog', { name: 'Cuenta de usuario creada' })).not.toBeInTheDocument()
  })

  it('validates explicit initial password and omits temporary modal when temporaryPassword is absent', async () => {
    renderWithAuth(<UsersPage />, makeAuth(['admin']))

    await screen.findByRole('table')
    fireEvent.click(screen.getByRole('button', { name: 'Nueva cuenta' }))

    const dialog = screen.getByRole('dialog', { name: 'Nueva cuenta' })
    fireEvent.change(within(dialog).getByLabelText('Correo electrónico'), {
      target: { value: 'admin.nuevo@scaccess.local' },
    })

    const passwordInput = within(dialog).getByLabelText('Contraseña inicial (opcional)')
    fireEvent.change(passwordInput, { target: { value: 'short' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cuenta' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/al menos 8 caracteres/i)
    expect(api.createUser).not.toHaveBeenCalled()

    fireEvent.change(passwordInput, { target: { value: 'AdminPass123!' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cuenta' }))

    await waitFor(() => {
      expect(api.createUser).toHaveBeenCalledTimes(1)
    })

    const payload = vi.mocked(api.createUser).mock.calls[0]?.[0]
    expect(payload).toEqual({
      email: 'admin.nuevo@scaccess.local',
      password: 'AdminPass123!',
      employeeId: null,
      status: 'active',
      roleCodes: ['auditor'],
    })
    expect(payload).not.toHaveProperty('authUserId')

    expect(await screen.findByText('Cuenta creada correctamente.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Cuenta de usuario creada' })).not.toBeInTheDocument()
  })

  it('prefills email when selecting a linked employee and allows employee-only accounts without admin roles', async () => {
    renderWithAuth(<UsersPage />, makeAuth(['admin']))

    await screen.findByRole('table')
    fireEvent.click(screen.getByRole('button', { name: 'Nueva cuenta' }))

    const dialog = screen.getByRole('dialog', { name: 'Nueva cuenta' })
    fireEvent.change(within(dialog).getByLabelText('Empleado vinculado'), {
      target: { value: 'emp-1' },
    })

    expect(within(dialog).getByLabelText('Correo electrónico')).toHaveValue(
      'ana.torres@scaccess.local',
    )

    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Auditor/ }))
    expect(within(dialog).getByRole('checkbox', { name: /Auditor/ })).not.toBeChecked()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cuenta' }))

    await waitFor(() => {
      expect(api.createUser).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'ana.torres@scaccess.local',
          employeeId: 'emp-1',
          roleCodes: [],
        }),
      )
    })
    expect(await screen.findByText('Cuenta creada correctamente.')).toBeInTheDocument()
  })

  it('links an existing Supabase Auth UUID when advanced mode is enabled', async () => {
    renderWithAuth(<UsersPage />, makeAuth(['admin']))

    await screen.findByRole('table')
    fireEvent.click(screen.getByRole('button', { name: 'Nueva cuenta' }))

    const dialog = screen.getByRole('dialog', { name: 'Nueva cuenta' })
    fireEvent.click(
      within(dialog).getByRole('checkbox', {
        name: /Vincular un UUID existente de Supabase Auth \(avanzado\)/i,
      }),
    )

    expect(within(dialog).queryByLabelText('Contraseña inicial (opcional)')).not.toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText('UUID de Supabase Auth'), {
      target: { value: '22222222-2222-4222-8222-222222222222' },
    })
    fireEvent.change(within(dialog).getByLabelText('Correo electrónico'), {
      target: { value: 'nuevo.auditor@scaccess.local' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cuenta' }))

    await waitFor(() => {
      expect(api.createUser).toHaveBeenCalledWith(
        expect.objectContaining({
          authUserId: '22222222-2222-4222-8222-222222222222',
          email: 'nuevo.auditor@scaccess.local',
          status: 'active',
          employeeId: null,
          roleCodes: ['auditor'],
        }),
      )
    })
    expect(await screen.findByText('Cuenta creada correctamente.')).toBeInTheDocument()
  })

  it('updates the status and roles of an existing account', async () => {
    renderWithAuth(<UsersPage />, makeAuth(['admin']))

    const table = await screen.findByRole('table')
    const row = within(table).getByText('auditor.qa@scaccess.local').closest('tr')
    if (!row) throw new Error('No se encontro la fila de la cuenta auditora')

    fireEvent.click(
      within(row).getByRole('button', { name: 'Editar cuenta auditor.qa@scaccess.local' }),
    )

    const dialog = screen.getByRole('dialog', { name: 'Editar cuenta' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    fireEvent.change(within(dialog).getByLabelText('Estado de la cuenta'), {
      target: { value: 'active' },
    })
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Operador/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cuenta' }))

    await waitFor(() => {
      expect(api.updateUser).toHaveBeenCalledWith(
        'user-2',
        expect.objectContaining({ status: 'active', roleCodes: ['auditor', 'operator'] }),
      )
    })
    expect(await screen.findByText('Cuenta actualizada correctamente.')).toBeInTheDocument()
  })

  it('shows an actionable empty state for administrators', async () => {
    vi.mocked(api.listUsers).mockResolvedValue(paginated([]))
    renderWithAuth(<UsersPage />, makeAuth(['admin']))

    const table = await screen.findByRole('table')
    expect(await screen.findByText('Sin cuentas registradas')).toBeInTheDocument()
    expect(within(table).getByRole('button', { name: 'Crear cuenta' })).toBeInTheDocument()
  })

  it('reports an account load error and retries it', async () => {
    vi.mocked(api.listUsers).mockRejectedValueOnce(new Error('Sin conexion con el servidor'))
    renderWithAuth(<UsersPage />, makeAuth(['admin']))

    expect(await screen.findByRole('alert')).toHaveTextContent('Sin conexion con el servidor')
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))

    await waitFor(() => {
      expect(api.listUsers).toHaveBeenCalledTimes(2)
    })
    expect(await screen.findByText('admin.qa@scaccess.local')).toBeInTheDocument()
  })
})
