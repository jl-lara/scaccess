import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { env } from '../src/config/env.js'
import {
  generateTemporaryPassword,
  getSupabaseAdminClient,
  setSupabaseAdminClient,
  type CreateAuthUserInput,
  type SupabaseAdminClient,
} from '../src/config/supabaseAdmin.js'
import { setAuthTokenResolver, type AuthenticatedUser } from '../src/middleware/auth.js'
import { ApiError } from '../src/utils/ApiError.js'

const prismaHolder = vi.hoisted(() => ({ current: undefined as unknown }))

vi.mock('../src/config/prisma.js', () => ({
  getPrismaClient: () => prismaHolder.current,
  disconnectPrisma: async () => {},
}))

// ---------------------------------------------------------------------------
// In-memory Prisma fake
// ---------------------------------------------------------------------------

type FakeAccountStatus = 'active' | 'disabled'
type FakeEmployeeStatus = 'active' | 'inactive' | 'suspended'
type FakeDeviceStatus = 'active' | 'inactive'

interface FakeRole {
  id: string
  code: string
  name: string
  description: string | null
  isSystem: boolean
  createdAt: Date
  updatedAt: Date
}

interface FakeUserAccount {
  id: string
  authUserId: string
  employeeId: string | null
  email: string
  status: FakeAccountStatus
  lastLoginAt: Date | null
  createdAt: Date
  updatedAt: Date
}

interface FakeUserRole {
  userId: string
  roleId: string
  assignedAt: Date
  assignedById: string | null
}

interface FakeEmployee {
  id: string
  employeeCode: string
  firstName: string
  lastName: string
  email: string | null
  department: string | null
  position: string | null
  status: FakeEmployeeStatus
  hiredAt: Date | null
  deactivatedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

interface FakeAccessDevice {
  id: string
  status: FakeDeviceStatus
  configVersion: bigint
}

interface UserFindUniqueArgs {
  where: {
    id?: string
    authUserId?: string
    email?: string
    employeeId?: string
  }
  include?: {
    userRoles?: boolean | { include?: { role?: boolean } }
  }
}

interface UserCreateArgs {
  data: {
    authUserId: string
    email: string
    employeeId?: string | null
    status?: FakeAccountStatus
    userRoles?: {
      create?: Array<{
        roleId: string
        assignedById?: string | null
      }>
    }
  }
  include?: {
    userRoles?: boolean | { include?: { role?: boolean } }
  }
}

interface EmployeeFindUniqueArgs {
  where: {
    id?: string
    employeeCode?: string
    email?: string
  }
}

interface EmployeeCreateArgs {
  data: {
    employeeCode: string
    firstName: string
    lastName: string
    email?: string | null
    department?: string | null
    position?: string | null
    status?: FakeEmployeeStatus
    hiredAt?: Date | null
    deactivatedAt?: Date | null
  }
}

interface EmployeeDeleteArgs {
  where: {
    id: string
  }
}

interface AccessDeviceUpdateManyArgs {
  where?: {
    status?: FakeDeviceStatus
  }
  data: {
    configVersion?: bigint | { increment?: bigint | number }
  }
}

function makePrismaError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code })
}

function createFakePrisma() {
  const db = {
    roles: [] as FakeRole[],
    users: [] as FakeUserAccount[],
    userRoles: [] as FakeUserRole[],
    employees: [] as FakeEmployee[],
    devices: [] as FakeAccessDevice[],
  }

  let idCounter = 0
  let userAccountCreateError: Error | null = null

  const nextUuid = (): string =>
    `00000000-0000-4000-8000-${String(++idCounter).padStart(12, '0')}`

  function seedRole(input: { id?: string; code: string; name?: string }): FakeRole {
    const timestamp = new Date('2025-01-01T00:00:00.000Z')
    const role: FakeRole = {
      id: input.id ?? nextUuid(),
      code: input.code,
      name: input.name ?? input.code,
      description: null,
      isSystem: true,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    db.roles.push(role)
    return role
  }

  function seedEmployee(input: {
    id?: string
    employeeCode: string
    firstName: string
    lastName: string
    email?: string | null
    status?: FakeEmployeeStatus
  }): FakeEmployee {
    const timestamp = new Date('2025-01-10T08:00:00.000Z')
    const employee: FakeEmployee = {
      id: input.id ?? nextUuid(),
      employeeCode: input.employeeCode,
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email ?? null,
      department: null,
      position: null,
      status: input.status ?? 'active',
      hiredAt: null,
      deactivatedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    db.employees.push(employee)
    return employee
  }

  function seedUser(input: {
    id?: string
    authUserId?: string
    email: string
    employeeId?: string | null
    status?: FakeAccountStatus
    roleCodes?: string[]
  }): FakeUserAccount {
    const timestamp = new Date('2025-01-15T12:00:00.000Z')
    const user: FakeUserAccount = {
      id: input.id ?? nextUuid(),
      authUserId: input.authUserId ?? nextUuid(),
      employeeId: input.employeeId ?? null,
      email: input.email,
      status: input.status ?? 'active',
      lastLoginAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    db.users.push(user)

    for (const code of input.roleCodes ?? []) {
      const role = db.roles.find((candidate) => candidate.code === code)
      if (!role) {
        throw new Error(`Unknown role in seed data: ${code}`)
      }
      db.userRoles.push({
        userId: user.id,
        roleId: role.id,
        assignedAt: timestamp,
        assignedById: null,
      })
    }

    return user
  }

  function seedDevice(input: {
    id?: string
    status?: FakeDeviceStatus
    configVersion?: bigint
  }): FakeAccessDevice {
    const device: FakeAccessDevice = {
      id: input.id ?? nextUuid(),
      status: input.status ?? 'active',
      configVersion: input.configVersion ?? 1n,
    }
    db.devices.push(device)
    return device
  }

  function hydrateUserAccount(
    account: FakeUserAccount,
    include?: UserFindUniqueArgs['include'],
  ) {
    if (!include?.userRoles) {
      return { ...account }
    }

    const userRoles = db.userRoles
      .filter((link) => link.userId === account.id)
      .map((link) => {
        const role = db.roles.find((candidate) => candidate.id === link.roleId)
        return {
          ...link,
          role: role ? { ...role } : undefined,
        }
      })

    return {
      ...account,
      userRoles,
    }
  }

  function setUserAccountCreateError(error: Error | null): void {
    userAccountCreateError = error
  }

  const employeeDeleteSpy = vi.fn(async (args: EmployeeDeleteArgs) => {
    const index = db.employees.findIndex((candidate) => candidate.id === args.where.id)
    if (index === -1) {
      throw makePrismaError('P2025', 'Employee not found')
    }
    const [deleted] = db.employees.splice(index, 1)
    return { ...deleted }
  })

  function reset(): void {
    db.roles.length = 0
    db.users.length = 0
    db.userRoles.length = 0
    db.employees.length = 0
    db.devices.length = 0
    idCounter = 0
    userAccountCreateError = null
    employeeDeleteSpy.mockClear()
  }

  return {
    db,
    seedRole,
    seedEmployee,
    seedUser,
    seedDevice,
    setUserAccountCreateError,
    reset,

    role: {
      findMany: async (args?: { where?: { code?: { in?: string[] } } }) => {
        const codes = args?.where?.code?.in
        const matched = codes
          ? db.roles.filter((role) => codes.includes(role.code))
          : [...db.roles]
        return matched.map((role) => ({ ...role }))
      },
    },

    userAccount: {
      findUnique: async (args: UserFindUniqueArgs) => {
        const { where } = args
        const found = db.users.find((candidate) => {
          if (where.id !== undefined && candidate.id !== where.id) {
            return false
          }
          if (where.authUserId !== undefined && candidate.authUserId !== where.authUserId) {
            return false
          }
          if (where.email !== undefined && candidate.email !== where.email) {
            return false
          }
          if (where.employeeId !== undefined && candidate.employeeId !== where.employeeId) {
            return false
          }
          return true
        })

        return found ? hydrateUserAccount(found, args.include) : null
      },

      create: async (args: UserCreateArgs) => {
        if (userAccountCreateError) {
          throw userAccountCreateError
        }

        const duplicate = db.users.find(
          (candidate) =>
            candidate.authUserId === args.data.authUserId ||
            candidate.email === args.data.email ||
            (args.data.employeeId !== undefined &&
              args.data.employeeId !== null &&
              candidate.employeeId === args.data.employeeId),
        )
        if (duplicate) {
          throw makePrismaError('P2002', 'Unique constraint failed on UserAccount')
        }

        const now = new Date('2025-03-01T10:00:00.000Z')
        const account: FakeUserAccount = {
          id: nextUuid(),
          authUserId: args.data.authUserId,
          employeeId: args.data.employeeId ?? null,
          email: args.data.email,
          status: args.data.status ?? 'active',
          lastLoginAt: null,
          createdAt: now,
          updatedAt: now,
        }
        db.users.push(account)

        for (const roleCreate of args.data.userRoles?.create ?? []) {
          db.userRoles.push({
            userId: account.id,
            roleId: roleCreate.roleId,
            assignedAt: now,
            assignedById: roleCreate.assignedById ?? null,
          })
        }

        return hydrateUserAccount(account, args.include)
      },
    },

    employee: {
      findUnique: async (args: EmployeeFindUniqueArgs) => {
        const { where } = args
        const found = db.employees.find((candidate) => {
          if (where.id !== undefined && candidate.id !== where.id) {
            return false
          }
          if (where.employeeCode !== undefined && candidate.employeeCode !== where.employeeCode) {
            return false
          }
          if (where.email !== undefined && candidate.email !== where.email) {
            return false
          }
          return true
        })

        return found ? { ...found } : null
      },

      create: async (args: EmployeeCreateArgs) => {
        const duplicate = db.employees.find(
          (candidate) =>
            candidate.employeeCode === args.data.employeeCode ||
            (args.data.email !== undefined &&
              args.data.email !== null &&
              candidate.email === args.data.email),
        )
        if (duplicate) {
          throw makePrismaError('P2002', 'Unique constraint failed on Employee')
        }

        const now = new Date('2025-03-01T10:00:00.000Z')
        const employee: FakeEmployee = {
          id: nextUuid(),
          employeeCode: args.data.employeeCode,
          firstName: args.data.firstName,
          lastName: args.data.lastName,
          email: args.data.email ?? null,
          department: args.data.department ?? null,
          position: args.data.position ?? null,
          status: args.data.status ?? 'active',
          hiredAt: args.data.hiredAt ?? null,
          deactivatedAt: args.data.deactivatedAt ?? null,
          createdAt: now,
          updatedAt: now,
        }
        db.employees.push(employee)
        return { ...employee }
      },

      delete: employeeDeleteSpy,
    },

    accessDevice: {
      updateMany: async (args: AccessDeviceUpdateManyArgs) => {
        let count = 0
        for (const device of db.devices) {
          if (args.where?.status && device.status !== args.where.status) {
            continue
          }
          const nextVersion = args.data.configVersion
          if (
            typeof nextVersion === 'object' &&
            nextVersion !== null &&
            'increment' in nextVersion &&
            nextVersion.increment !== undefined
          ) {
            device.configVersion += BigInt(nextVersion.increment)
          } else if (typeof nextVersion === 'bigint') {
            device.configVersion = nextVersion
          }
          count += 1
        }
        return { count }
      },
    },
  }
}

const fakePrisma = createFakePrisma()
prismaHolder.current = fakePrisma

const app = createApp()

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function withSupabaseEnv(
  overrides: { SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string },
  fn: () => Promise<void>,
): Promise<void> {
  const mutableEnv = env as {
    SUPABASE_URL?: string
    SUPABASE_SERVICE_ROLE_KEY?: string
  }
  const previousUrl = mutableEnv.SUPABASE_URL
  const previousKey = mutableEnv.SUPABASE_SERVICE_ROLE_KEY

  mutableEnv.SUPABASE_URL = overrides.SUPABASE_URL
  mutableEnv.SUPABASE_SERVICE_ROLE_KEY = overrides.SUPABASE_SERVICE_ROLE_KEY

  try {
    await fn()
  } finally {
    mutableEnv.SUPABASE_URL = previousUrl
    mutableEnv.SUPABASE_SERVICE_ROLE_KEY = previousKey
  }
}

function createFakeSupabaseAdminClient() {
  let authCounter = 0
  const createUser = vi.fn(async (input: CreateAuthUserInput) => ({
    id: `99999999-0000-4000-8000-${String(++authCounter).padStart(12, '0')}`,
    email: input.email,
  }))
  const deleteUser = vi.fn(async (_authUserId: string) => undefined)

  const client: SupabaseAdminClient = {
    createUser,
    deleteUser,
  }

  return { client, createUser, deleteUser }
}

const ADMIN_ACTOR: AuthenticatedUser = {
  id: '00000000-0000-4000-8000-000000000901',
  authUserId: '00000000-0000-4000-8000-000000000902',
  employeeId: null,
  email: 'admin@scaccess.local',
  status: 'active',
  roles: ['admin'],
}

const OPERATOR_ACTOR: AuthenticatedUser = {
  id: '00000000-0000-4000-8000-000000000903',
  authUserId: '00000000-0000-4000-8000-000000000904',
  employeeId: null,
  email: 'operator@scaccess.local',
  status: 'active',
  roles: ['operator'],
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Supabase user provisioning', () => {
  beforeEach(() => {
    fakePrisma.reset()
    fakePrisma.seedRole({ code: 'admin', name: 'Administrator' })
    fakePrisma.seedRole({ code: 'operator', name: 'Operator' })
    fakePrisma.seedRole({ code: 'auditor', name: 'Auditor' })
    fakePrisma.seedDevice({ status: 'active', configVersion: 1n })
    fakePrisma.seedDevice({ status: 'inactive', configVersion: 1n })

    setAuthTokenResolver(async (token) => {
      if (token === 'admin-token') {
        return ADMIN_ACTOR
      }
      if (token === 'operator-token') {
        return OPERATOR_ACTOR
      }
      return null
    })
  })

  afterEach(() => {
    setSupabaseAdminClient(null)
    setAuthTokenResolver(null)
    vi.unstubAllGlobals()
  })

  describe('generateTemporaryPassword', () => {
    it('enforces a minimum length of 12 and defaults to 16', () => {
      expect(generateTemporaryPassword(8).length).toBeGreaterThanOrEqual(12)
      expect(generateTemporaryPassword(8)).toHaveLength(12)
      expect(generateTemporaryPassword()).toHaveLength(16)
    })

    it('includes uppercase, lowercase, digit, symbol and excludes ambiguous characters', () => {
      const passwords = Array.from({ length: 25 }, () => generateTemporaryPassword())

      for (const password of passwords) {
        expect(password).toMatch(/[A-Z]/)
        expect(password).toMatch(/[a-z]/)
        expect(password).toMatch(/[0-9]/)
        expect(password).toMatch(/[!@#$%^&*\-_=+]/)
        expect(password).not.toMatch(/[0O1lI]/)
      }
    })

    it('generates distinct passwords across calls', () => {
      const generated = Array.from({ length: 20 }, () => generateTemporaryPassword())
      expect(new Set(generated).size).toBe(20)
    })
  })

  describe('defaultSupabaseAdminClient', () => {
    it('throws 503 AUTH_PROVISIONING_UNAVAILABLE when Supabase Admin config is missing', async () => {
      setSupabaseAdminClient(null)
      const client = getSupabaseAdminClient()

      await withSupabaseEnv(
        { SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined },
        async () => {
          await expect(
            client.createUser({ email: 'missing-config@example.com', password: 'Password!234' }),
          ).rejects.toMatchObject({
            statusCode: 503,
            code: 'AUTH_PROVISIONING_UNAVAILABLE',
          })

          await expect(client.deleteUser('auth-user-1')).rejects.toMatchObject({
            statusCode: 503,
            code: 'AUTH_PROVISIONING_UNAVAILABLE',
          })
        },
      )
    })

    it('sends POST /auth/v1/admin/users with service-role headers and email_confirm=true on 201', async () => {
      setSupabaseAdminClient(null)
      const client = getSupabaseAdminClient()

      const fetchMock = vi.fn(async () => {
        return new Response(
          JSON.stringify({ id: 'supa-user-123', email: 'alice@example.com' }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        )
      })
      vi.stubGlobal('fetch', fetchMock)

      await withSupabaseEnv(
        {
          SUPABASE_URL: 'https://project-ref.supabase.co/',
          SUPABASE_SERVICE_ROLE_KEY: 'sb-service-role-key',
        },
        async () => {
          const created = await client.createUser({
            email: 'alice@example.com',
            password: 'StrongPassword!9',
            userMetadata: { firstName: 'Alice' },
          })

          expect(created).toEqual({ id: 'supa-user-123', email: 'alice@example.com' })
          expect(fetchMock).toHaveBeenCalledTimes(1)

          const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
          expect(url).toBe('https://project-ref.supabase.co/auth/v1/admin/users')
          expect(init.method).toBe('POST')
          expect(init.headers).toEqual({
            Authorization: 'Bearer sb-service-role-key',
            apikey: 'sb-service-role-key',
            'Content-Type': 'application/json',
          })
          expect(JSON.parse(String(init.body))).toEqual({
            email: 'alice@example.com',
            password: 'StrongPassword!9',
            email_confirm: true,
            user_metadata: { firstName: 'Alice' },
          })
        },
      )
    })

    it('maps 422 email_exists to 409 CONFLICT, 400 to 400 BAD_REQUEST, and 500 to 502 AUTH_PROVIDER_ERROR', async () => {
      setSupabaseAdminClient(null)
      const client = getSupabaseAdminClient()

      await withSupabaseEnv(
        {
          SUPABASE_URL: 'https://project-ref.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'sb-service-role-key',
        },
        async () => {
          vi.stubGlobal(
            'fetch',
            vi.fn(async () =>
              new Response(
                JSON.stringify({
                  error_code: 'email_exists',
                  msg: 'A user with this email address has already been registered',
                }),
                { status: 422 },
              ),
            ),
          )
          await expect(
            client.createUser({ email: 'dup@example.com', password: 'StrongPassword!9' }),
          ).rejects.toMatchObject({
            statusCode: 409,
            code: 'CONFLICT',
          })

          vi.stubGlobal(
            'fetch',
            vi.fn(async () =>
              new Response(
                JSON.stringify({ msg: 'Password violates policy' }),
                { status: 400 },
              ),
            ),
          )
          await expect(
            client.createUser({ email: 'bad@example.com', password: 'weak' }),
          ).rejects.toSatisfy((error: unknown) => {
            return (
              error instanceof ApiError &&
              error.statusCode === 400 &&
              error.code === 'BAD_REQUEST' &&
              error.message === 'Password violates policy'
            )
          })

          vi.stubGlobal(
            'fetch',
            vi.fn(async () =>
              new Response(JSON.stringify({ message: 'Internal Auth Error' }), { status: 500 }),
            ),
          )
          await expect(
            client.createUser({ email: 'err@example.com', password: 'StrongPassword!9' }),
          ).rejects.toMatchObject({
            statusCode: 502,
            code: 'AUTH_PROVIDER_ERROR',
          })
        },
      )
    })

    it('deleteUser sends DELETE, ignores 404, and throws 502 on 500', async () => {
      setSupabaseAdminClient(null)
      const client = getSupabaseAdminClient()

      await withSupabaseEnv(
        {
          SUPABASE_URL: 'https://project-ref.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'sb-service-role-key',
        },
        async () => {
          const notFoundFetch = vi.fn(async () => new Response(null, { status: 404 }))
          vi.stubGlobal('fetch', notFoundFetch)

          await expect(client.deleteUser('auth-user/1')).resolves.toBeUndefined()
          expect(notFoundFetch).toHaveBeenCalledWith(
            'https://project-ref.supabase.co/auth/v1/admin/users/auth-user%2F1',
            {
              method: 'DELETE',
              headers: {
                Authorization: 'Bearer sb-service-role-key',
                apikey: 'sb-service-role-key',
              },
            },
          )

          vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(JSON.stringify({ msg: 'Boom' }), { status: 500 })),
          )
          await expect(client.deleteUser('auth-user-2')).rejects.toMatchObject({
            statusCode: 502,
            code: 'AUTH_PROVIDER_ERROR',
          })
        },
      )
    })
  })

  describe('POST /api/v1/users', () => {
    it('provisions Auth user and returns generated temporaryPassword when authUserId and password are omitted', async () => {
      const supabase = createFakeSupabaseAdminClient()
      setSupabaseAdminClient(supabase.client)

      const response = await request(app)
        .post('/api/v1/users')
        .set('Authorization', 'Bearer admin-token')
        .send({
          email: 'new.operator@scaccess.local',
          roleCodes: ['operator', 'auditor'],
        })

      expect(response.status).toBe(201)
      expect(typeof response.body.authUserId).toBe('string')
      expect(typeof response.body.temporaryPassword).toBe('string')
      expect(response.body.temporaryPassword.length).toBeGreaterThanOrEqual(12)
      expect(response.body.email).toBe('new.operator@scaccess.local')
      expect(response.body.roles).toEqual(['auditor', 'operator'])

      expect(supabase.createUser).toHaveBeenCalledTimes(1)
      expect(supabase.createUser).toHaveBeenCalledWith({
        email: 'new.operator@scaccess.local',
        password: response.body.temporaryPassword,
        emailConfirm: true,
      })
    })

    it('provisions Auth user with explicit password and omits temporaryPassword from 201 response', async () => {
      const supabase = createFakeSupabaseAdminClient()
      setSupabaseAdminClient(supabase.client)

      const response = await request(app)
        .post('/api/v1/users')
        .set('Authorization', 'Bearer admin-token')
        .send({
          email: 'explicit.pass@scaccess.local',
          password: 'ExplicitPassword!99',
          roleCodes: ['operator'],
        })

      expect(response.status).toBe(201)
      expect(response.body.email).toBe('explicit.pass@scaccess.local')
      expect(response.body.roles).toEqual(['operator'])
      expect('temporaryPassword' in response.body).toBe(false)

      expect(supabase.createUser).toHaveBeenCalledWith({
        email: 'explicit.pass@scaccess.local',
        password: 'ExplicitPassword!99',
        emailConfirm: true,
      })
    })

    it('rejects 400 when both authUserId and password are provided', async () => {
      const supabase = createFakeSupabaseAdminClient()
      setSupabaseAdminClient(supabase.client)

      const response = await request(app)
        .post('/api/v1/users')
        .set('Authorization', 'Bearer admin-token')
        .send({
          authUserId: '00000000-0000-4000-8000-000000000555',
          password: 'ExplicitPassword!99',
          email: 'both@scaccess.local',
        })

      expect(response.status).toBe(400)
      expect(response.body.error.code).toBe('VALIDATION_ERROR')
      expect(supabase.createUser).not.toHaveBeenCalled()
    })

    it('does not call supabaseAdmin.createUser when email, employeeId, or roleCodes fail checks', async () => {
      const supabase = createFakeSupabaseAdminClient()
      setSupabaseAdminClient(supabase.client)

      const linkedEmployee = fakePrisma.seedEmployee({
        employeeCode: 'EMP-001',
        firstName: 'Ana',
        lastName: 'Lopez',
        email: 'ana@scaccess.local',
      })
      fakePrisma.seedUser({
        email: 'taken@scaccess.local',
        employeeId: linkedEmployee.id,
        roleCodes: ['operator'],
      })

      const duplicateEmailRes = await request(app)
        .post('/api/v1/users')
        .set('Authorization', 'Bearer admin-token')
        .send({
          email: 'taken@scaccess.local',
        })
      expect(duplicateEmailRes.status).toBe(409)

      const linkedEmployeeRes = await request(app)
        .post('/api/v1/users')
        .set('Authorization', 'Bearer admin-token')
        .send({
          email: 'other@scaccess.local',
          employeeId: linkedEmployee.id,
        })
      expect(linkedEmployeeRes.status).toBe(409)

      const missingEmployeeRes = await request(app)
        .post('/api/v1/users')
        .set('Authorization', 'Bearer admin-token')
        .send({
          email: 'missing-emp@scaccess.local',
          employeeId: '00000000-0000-4000-8000-000000009999',
        })
      expect(missingEmployeeRes.status).toBe(400)

      const unknownRoleRes = await request(app)
        .post('/api/v1/users')
        .set('Authorization', 'Bearer admin-token')
        .send({
          email: 'unknown-role@scaccess.local',
          roleCodes: ['nonexistent_role'],
        })
      expect(unknownRoleRes.status).toBe(400)

      expect(supabase.createUser).not.toHaveBeenCalled()
    })

    it('rolls back provisioned Auth user via deleteUser when prisma.userAccount.create fails', async () => {
      const supabase = createFakeSupabaseAdminClient()
      setSupabaseAdminClient(supabase.client)
      fakePrisma.setUserAccountCreateError(new Error('DB write failed'))

      const response = await request(app)
        .post('/api/v1/users')
        .set('Authorization', 'Bearer admin-token')
        .send({
          email: 'rollback.user@scaccess.local',
          roleCodes: ['operator'],
        })

      expect(response.status).toBe(500)
      expect(supabase.createUser).toHaveBeenCalledTimes(1)
      const createdAuthUser = await supabase.createUser.mock.results[0]?.value
      expect(supabase.deleteUser).toHaveBeenCalledTimes(1)
      expect(supabase.deleteUser).toHaveBeenCalledWith(createdAuthUser.id)
    })
  })

  describe('POST /api/v1/employees', () => {
    it.each([
      { roleName: 'admin', token: 'admin-token', code: 'EMP-ADM-1', email: 'emp.admin@scaccess.local' },
      { roleName: 'operator', token: 'operator-token', code: 'EMP-OPR-1', email: 'emp.operator@scaccess.local' },
    ])(
      'creates employee + Auth user + UserAccount with roles=[] and bumps configVersion when createAccount=true as $roleName',
      async ({ token, code, email }) => {
        const supabase = createFakeSupabaseAdminClient()
        setSupabaseAdminClient(supabase.client)

        const response = await request(app)
          .post('/api/v1/employees')
          .set('Authorization', `Bearer ${token}`)
          .send({
            employeeCode: code,
            firstName: 'Carlos',
            lastName: 'Mendoza',
            email,
            createAccount: true,
          })

        expect(response.status).toBe(201)
        expect(response.body.employeeCode).toBe(code)
        expect(response.body.provisionedAccount).toBeDefined()
        expect(typeof response.body.provisionedAccount.temporaryPassword).toBe('string')
        expect(response.body.provisionedAccount.temporaryPassword.length).toBeGreaterThanOrEqual(12)

        const account = response.body.provisionedAccount.account
        expect(account.email).toBe(email)
        expect(account.employeeId).toBe(response.body.id)
        expect(account.status).toBe('active')
        expect(account.roles).toEqual([])

        const dbRolesForAccount = fakePrisma.db.userRoles.filter((link) => link.userId === account.id)
        expect(dbRolesForAccount).toEqual([])

        expect(supabase.createUser).toHaveBeenCalledWith({
          email,
          password: response.body.provisionedAccount.temporaryPassword,
          emailConfirm: true,
          userMetadata: {
            employeeCode: code,
            firstName: 'Carlos',
            lastName: 'Mendoza',
          },
        })

        const activeDevice = fakePrisma.db.devices.find((device) => device.status === 'active')
        const inactiveDevice = fakePrisma.db.devices.find((device) => device.status === 'inactive')
        expect(activeDevice?.configVersion).toBe(2n)
        expect(inactiveDevice?.configVersion).toBe(1n)
      },
    )

    it('creates provisioned account without temporaryPassword when accountPassword is provided', async () => {
      const supabase = createFakeSupabaseAdminClient()
      setSupabaseAdminClient(supabase.client)

      const response = await request(app)
        .post('/api/v1/employees')
        .set('Authorization', 'Bearer admin-token')
        .send({
          employeeCode: 'EMP-PWD-1',
          firstName: 'Sofia',
          lastName: 'Reyes',
          email: 'sofia@scaccess.local',
          createAccount: true,
          accountPassword: 'CustomEmployeePass!1',
        })

      expect(response.status).toBe(201)
      expect(response.body.provisionedAccount).toBeDefined()
      expect(response.body.provisionedAccount.account.email).toBe('sofia@scaccess.local')
      expect(response.body.provisionedAccount.account.roles).toEqual([])
      expect('temporaryPassword' in response.body.provisionedAccount).toBe(false)

      expect(supabase.createUser).toHaveBeenCalledWith({
        email: 'sofia@scaccess.local',
        password: 'CustomEmployeePass!1',
        emailConfirm: true,
        userMetadata: {
          employeeCode: 'EMP-PWD-1',
          firstName: 'Sofia',
          lastName: 'Reyes',
        },
      })
    })

    it('creates linked UserAccount with disabled status when employee status is inactive', async () => {
      const supabase = createFakeSupabaseAdminClient()
      setSupabaseAdminClient(supabase.client)

      const response = await request(app)
        .post('/api/v1/employees')
        .set('Authorization', 'Bearer admin-token')
        .send({
          employeeCode: 'EMP-INA-1',
          firstName: 'Lucia',
          lastName: 'Vega',
          email: 'lucia@scaccess.local',
          status: 'inactive',
          createAccount: true,
        })

      expect(response.status).toBe(201)
      expect(response.body.status).toBe('inactive')
      expect(response.body.provisionedAccount.account.status).toBe('disabled')
      expect(response.body.provisionedAccount.account.roles).toEqual([])
    })

    it('rejects 400 when createAccount=true without email or accountPassword without createAccount=true', async () => {
      const supabase = createFakeSupabaseAdminClient()
      setSupabaseAdminClient(supabase.client)

      const missingEmailRes = await request(app)
        .post('/api/v1/employees')
        .set('Authorization', 'Bearer admin-token')
        .send({
          employeeCode: 'EMP-NOEMAIL-1',
          firstName: 'Mario',
          lastName: 'Ruiz',
          createAccount: true,
        })
      expect(missingEmailRes.status).toBe(400)
      expect(missingEmailRes.body.error.code).toBe('VALIDATION_ERROR')

      const orphanPasswordRes = await request(app)
        .post('/api/v1/employees')
        .set('Authorization', 'Bearer admin-token')
        .send({
          employeeCode: 'EMP-ORPHAN-1',
          firstName: 'Mario',
          lastName: 'Ruiz',
          email: 'mario@scaccess.local',
          accountPassword: 'CustomPassword!1',
        })
      expect(orphanPasswordRes.status).toBe(400)
      expect(orphanPasswordRes.body.error.code).toBe('VALIDATION_ERROR')

      expect(supabase.createUser).not.toHaveBeenCalled()
      expect(fakePrisma.db.employees).toHaveLength(0)
    })

    it('rejects 409 when email already exists on UserAccount without creating employee or Auth user', async () => {
      const supabase = createFakeSupabaseAdminClient()
      setSupabaseAdminClient(supabase.client)

      fakePrisma.seedUser({
        email: 'existing.account@scaccess.local',
        roleCodes: ['operator'],
      })

      const response = await request(app)
        .post('/api/v1/employees')
        .set('Authorization', 'Bearer admin-token')
        .send({
          employeeCode: 'EMP-CONFLICT-1',
          firstName: 'Elena',
          lastName: 'Torres',
          email: 'existing.account@scaccess.local',
          createAccount: true,
        })

      expect(response.status).toBe(409)
      expect(supabase.createUser).not.toHaveBeenCalled()
      expect(fakePrisma.db.employees).toHaveLength(0)
    })

    it('rolls back created employee and Auth user when prisma.userAccount.create fails', async () => {
      const supabase = createFakeSupabaseAdminClient()
      setSupabaseAdminClient(supabase.client)
      fakePrisma.setUserAccountCreateError(new Error('Simulated account insert failure'))

      const response = await request(app)
        .post('/api/v1/employees')
        .set('Authorization', 'Bearer admin-token')
        .send({
          employeeCode: 'EMP-ROLLBACK-1',
          firstName: 'Diego',
          lastName: 'Navarro',
          email: 'diego.rollback@scaccess.local',
          createAccount: true,
        })

      expect(response.status).toBe(500)
      expect(supabase.createUser).toHaveBeenCalledTimes(1)
      const createdAuthUser = await supabase.createUser.mock.results[0]?.value

      expect(fakePrisma.employee.delete).toHaveBeenCalledTimes(1)
      expect(fakePrisma.db.employees).toHaveLength(0)
      expect(supabase.deleteUser).toHaveBeenCalledTimes(1)
      expect(supabase.deleteUser).toHaveBeenCalledWith(createdAuthUser.id)

      const activeDevice = fakePrisma.db.devices.find((device) => device.status === 'active')
      expect(activeDevice?.configVersion).toBe(1n)
    })

    it('returns plain EmployeeDto without provisionedAccount or calling supabaseAdmin when createAccount is omitted', async () => {
      const supabase = createFakeSupabaseAdminClient()
      setSupabaseAdminClient(supabase.client)

      const response = await request(app)
        .post('/api/v1/employees')
        .set('Authorization', 'Bearer operator-token')
        .send({
          employeeCode: 'EMP-PLAIN-1',
          firstName: 'Valeria',
          lastName: 'Castro',
          email: 'valeria@scaccess.local',
        })

      expect(response.status).toBe(201)
      expect(response.body.employeeCode).toBe('EMP-PLAIN-1')
      expect('provisionedAccount' in response.body).toBe(false)
      expect(supabase.createUser).not.toHaveBeenCalled()
      expect(fakePrisma.db.users).toHaveLength(0)

      const activeDevice = fakePrisma.db.devices.find((device) => device.status === 'active')
      expect(activeDevice?.configVersion).toBe(2n)
    })
  })
})
