import { randomBytes } from 'node:crypto'
import { env } from './env.js'
import { ApiError } from '../utils/ApiError.js'

export interface CreateAuthUserInput {
  email: string
  password: string
  emailConfirm?: boolean
  userMetadata?: Record<string, unknown>
}

export interface CreatedAuthUser {
  id: string
  email: string
}

export interface SupabaseAdminClient {
  createUser(input: CreateAuthUserInput): Promise<CreatedAuthUser>
  deleteUser(authUserId: string): Promise<void>
}

interface SupabaseAdminConfig {
  baseUrl: string
  serviceRoleKey: string
}

// Excludes visually ambiguous characters (0, O, 1, l, I).
const UPPERCASE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const LOWERCASE_CHARS = 'abcdefghijkmnopqrstuvwxyz'
const DIGIT_CHARS = '23456789'
const SYMBOL_CHARS = '!@#$%^&*-_=+'
const ALL_PASSWORD_CHARS = `${UPPERCASE_CHARS}${LOWERCASE_CHARS}${DIGIT_CHARS}${SYMBOL_CHARS}`

function pickRandomIndex(maxExclusive: number): number {
  if (maxExclusive <= 1) {
    return 0
  }

  // Rejection sampling avoids modulo bias across the byte range.
  const limit = 256 - (256 % maxExclusive)
  let byte = randomBytes(1)[0] ?? 0
  while (byte >= limit) {
    byte = randomBytes(1)[0] ?? 0
  }

  return byte % maxExclusive
}

function pickRandomChar(charset: string): string {
  const char = charset[pickRandomIndex(charset.length)]
  if (char === undefined) {
    throw new Error('Password character set cannot be empty')
  }

  return char
}

/**
 * Generates a temporary password meeting complexity requirements without
 * visually ambiguous characters (`0`, `O`, `1`, `l`, `I`).
 */
export function generateTemporaryPassword(length = 16): string {
  const normalizedLength = Number.isFinite(length) ? Math.floor(length) : 12
  const targetLength = Math.max(12, normalizedLength)

  const chars = [
    pickRandomChar(UPPERCASE_CHARS),
    pickRandomChar(LOWERCASE_CHARS),
    pickRandomChar(DIGIT_CHARS),
    pickRandomChar(SYMBOL_CHARS),
  ]

  while (chars.length < targetLength) {
    chars.push(pickRandomChar(ALL_PASSWORD_CHARS))
  }

  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = pickRandomIndex(i + 1)
    const current = chars[i]
    const swap = chars[j]
    if (current !== undefined && swap !== undefined) {
      chars[i] = swap
      chars[j] = current
    }
  }

  return chars.join('')
}

function requireSupabaseAdminConfig(): SupabaseAdminConfig {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new ApiError(
      503,
      'AUTH_PROVISIONING_UNAVAILABLE',
      'Automatic user provisioning is not configured',
    )
  }

  return {
    baseUrl: env.SUPABASE_URL.replace(/\/+$/, ''),
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function extractRemoteErrorMessage(payload: unknown): string | null {
  if (!isRecord(payload)) {
    return null
  }

  for (const key of ['msg', 'message', 'error_description'] as const) {
    const candidate = payload[key]
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate
    }
  }

  return null
}

function isDuplicateAuthUserError(status: number, payload: unknown, remoteMsg: string | null): boolean {
  const errorCode = isRecord(payload) && typeof payload.error_code === 'string'
    ? payload.error_code
    : null
  const normalizedMsg = (remoteMsg ?? '').toLowerCase()

  if (
    errorCode === 'email_exists' ||
    normalizedMsg.includes('already been registered') ||
    normalizedMsg.includes('already exists') ||
    normalizedMsg.includes('email_exists')
  ) {
    return true
  }

  return status === 409
}

const defaultSupabaseAdminClient: SupabaseAdminClient = {
  async createUser(input) {
    const { baseUrl, serviceRoleKey } = requireSupabaseAdminConfig()

    let response: Response
    try {
      response = await fetch(`${baseUrl}/auth/v1/admin/users`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serviceRoleKey}`,
          apikey: serviceRoleKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: input.email,
          password: input.password,
          email_confirm: input.emailConfirm ?? true,
          ...(input.userMetadata ? { user_metadata: input.userMetadata } : {}),
        }),
      })
    } catch {
      throw new ApiError(
        502,
        'AUTH_PROVIDER_ERROR',
        'Failed to provision user in Supabase Auth',
      )
    }

    const payload: unknown = await response.json().catch(() => null)
    const remoteMsg = extractRemoteErrorMessage(payload)

    if (!response.ok) {
      if (isDuplicateAuthUserError(response.status, payload, remoteMsg)) {
        throw ApiError.conflict('Email is already registered in Supabase Auth')
      }

      if (response.status === 400 || response.status === 422) {
        throw ApiError.badRequest(remoteMsg || 'Invalid authentication user payload')
      }

      throw new ApiError(
        502,
        'AUTH_PROVIDER_ERROR',
        'Failed to provision user in Supabase Auth',
      )
    }

    if (!isRecord(payload) || typeof payload.id !== 'string' || payload.id.length === 0) {
      throw new ApiError(
        502,
        'AUTH_PROVIDER_ERROR',
        'Failed to provision user in Supabase Auth',
      )
    }

    return {
      id: payload.id,
      email: typeof payload.email === 'string' ? payload.email : input.email,
    }
  },

  async deleteUser(authUserId) {
    const { baseUrl, serviceRoleKey } = requireSupabaseAdminConfig()

    let response: Response
    try {
      response = await fetch(
        `${baseUrl}/auth/v1/admin/users/${encodeURIComponent(authUserId)}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${serviceRoleKey}`,
            apikey: serviceRoleKey,
          },
        },
      )
    } catch {
      throw new ApiError(
        502,
        'AUTH_PROVIDER_ERROR',
        'Failed to delete user in Supabase Auth',
      )
    }

    if (!response.ok && response.status !== 404) {
      throw new ApiError(
        502,
        'AUTH_PROVIDER_ERROR',
        'Failed to delete user in Supabase Auth',
      )
    }
  },
}

let supabaseAdminClient: SupabaseAdminClient | null = null

/**
 * Injects a Supabase Admin client override so tests do not need network access.
 * Passing `null` restores the default HTTP client.
 */
export function setSupabaseAdminClient(client: SupabaseAdminClient | null): void {
  supabaseAdminClient = client
}

export function getSupabaseAdminClient(): SupabaseAdminClient {
  return supabaseAdminClient ?? defaultSupabaseAdminClient
}

/**
 * Best-effort cleanup of a newly provisioned Auth user when a subsequent DB
 * write fails; intentionally suppresses rollback errors so the primary failure
 * propagates unchanged.
 */
export async function rollbackAuthUser(authUserId: string): Promise<void> {
  try {
    await getSupabaseAdminClient().deleteUser(authUserId)
  } catch {
    // Intentionally ignored so the primary database error propagates.
  }
}
