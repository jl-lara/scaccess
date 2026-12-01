const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const MIN_PASSWORD_LENGTH = 8
export const MAX_LOST_REASON_LENGTH = 500

/**
 * Valida correo y contraseña antes de invocar a Supabase Auth.
 * Devuelve `null` si el formulario es valido, o el mensaje en espanol a mostrar.
 */
export function validateLoginForm(email: string, password: string): string | null {
  const trimmedEmail = email.trim()

  if (!trimmedEmail && !password) {
    return 'Ingresa tu correo electrónico y contraseña.'
  }

  if (!trimmedEmail) {
    return 'Ingresa tu correo electrónico.'
  }

  if (!EMAIL_PATTERN.test(trimmedEmail)) {
    return 'Ingresa un correo electrónico válido.'
  }

  if (!password) {
    return 'Ingresa tu contraseña.'
  }

  return null
}

/** Valida el formato de un correo electronico para recuperacion de contrasena. */
export function validateEmail(email: string): string | null {
  const trimmedEmail = email.trim()

  if (!trimmedEmail) {
    return 'Ingresa tu correo electrónico.'
  }

  if (!EMAIL_PATTERN.test(trimmedEmail)) {
    return 'Ingresa un correo electrónico válido.'
  }

  return null
}

/** Valida la nueva contrasena y su confirmacion antes de actualizar en Supabase Auth. */
export function validateChangePasswordForm(
  newPassword: string,
  confirmPassword: string,
): string | null {
  if (!newPassword) {
    return 'Ingresa tu nueva contraseña.'
  }

  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return `La nueva contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`
  }

  if (!confirmPassword) {
    return 'Confirma tu nueva contraseña.'
  }

  if (newPassword !== confirmPassword) {
    return 'Las contraseñas no coinciden.'
  }

  return null
}

/** Valida la longitud del motivo opcional al reportar una tarjeta RFID extraviada. */
export function validateLostReason(reason: string): string | null {
  if (reason.trim().length > MAX_LOST_REASON_LENGTH) {
    return `El motivo no puede superar los ${MAX_LOST_REASON_LENGTH} caracteres.`
  }

  return null
}
