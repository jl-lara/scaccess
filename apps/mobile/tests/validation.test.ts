import { describe, expect, it } from 'vitest'

import {
  MAX_LOST_REASON_LENGTH,
  MIN_PASSWORD_LENGTH,
  validateChangePasswordForm,
  validateEmail,
  validateLoginForm,
  validateLostReason,
} from '../src/utils/validation'

describe('validateLoginForm', () => {
  it('pide correo y contraseña cuando ambos estan vacios', () => {
    expect(validateLoginForm('', '')).toBe('Ingresa tu correo electrónico y contraseña.')
    expect(validateLoginForm('   ', '')).toBe('Ingresa tu correo electrónico y contraseña.')
  })

  it('pide correo cuando solo falta el correo', () => {
    expect(validateLoginForm('', 'secreto123')).toBe('Ingresa tu correo electrónico.')
    expect(validateLoginForm('   ', 'secreto123')).toBe('Ingresa tu correo electrónico.')
  })

  it('valida el formato basico de correo electronico', () => {
    expect(validateLoginForm('usuario-sin-arroba', 'secreto123')).toBe(
      'Ingresa un correo electrónico válido.',
    )
    expect(validateLoginForm('usuario@dominio', 'secreto123')).toBe(
      'Ingresa un correo electrónico válido.',
    )
  })

  it('pide contraseña cuando el correo es valido pero falta la contraseña', () => {
    expect(validateLoginForm('empleado@scaccess.local', '')).toBe(
      'Ingresa tu contraseña.',
    )
  })

  it('devuelve null con credenciales validas incluso con espacios laterales en el correo', () => {
    expect(validateLoginForm('  empleado@scaccess.local  ', 'secreto123')).toBeNull()
  })
})

describe('validateEmail', () => {
  it('pide correo cuando esta vacio o contiene solo espacios', () => {
    expect(validateEmail('')).toBe('Ingresa tu correo electrónico.')
    expect(validateEmail('   ')).toBe('Ingresa tu correo electrónico.')
  })

  it('rechaza formatos de correo invalidos', () => {
    expect(validateEmail('usuario-sin-arroba')).toBe('Ingresa un correo electrónico válido.')
    expect(validateEmail('usuario@dominio')).toBe('Ingresa un correo electrónico válido.')
    expect(validateEmail('usuario @dominio.com')).toBe('Ingresa un correo electrónico válido.')
  })

  it('devuelve null cuando el correo es valido incluso con espacios laterales', () => {
    expect(validateEmail('empleado@utt.edu.mx')).toBeNull()
    expect(validateEmail('  empleado@utt.edu.mx  ')).toBeNull()
  })
})

describe('validateChangePasswordForm', () => {
  it('pide la nueva contraseña cuando esta vacia', () => {
    expect(validateChangePasswordForm('', '')).toBe('Ingresa tu nueva contraseña.')
    expect(validateChangePasswordForm('', 'NuevaClave123')).toBe(
      'Ingresa tu nueva contraseña.',
    )
  })

  it('rechaza contraseñas con menos de MIN_PASSWORD_LENGTH caracteres', () => {
    const shortPassword = 'a'.repeat(MIN_PASSWORD_LENGTH - 1)
    expect(validateChangePasswordForm(shortPassword, shortPassword)).toBe(
      `La nueva contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`,
    )
  })

  it('pide confirmar la nueva contraseña cuando falta la confirmacion', () => {
    const validPassword = 'a'.repeat(MIN_PASSWORD_LENGTH)
    expect(validateChangePasswordForm(validPassword, '')).toBe(
      'Confirma tu nueva contraseña.',
    )
  })

  it('rechaza cuando la nueva contraseña y su confirmacion no coinciden', () => {
    expect(validateChangePasswordForm('ClaveSegura1', 'ClaveSegura2')).toBe(
      'Las contraseñas no coinciden.',
    )
  })

  it('devuelve null cuando ambas contraseñas cumplen la longitud minima y coinciden', () => {
    const exactMinPassword = 'a'.repeat(MIN_PASSWORD_LENGTH)
    expect(validateChangePasswordForm(exactMinPassword, exactMinPassword)).toBeNull()
    expect(validateChangePasswordForm('MiNuevaClave2026', 'MiNuevaClave2026')).toBeNull()
  })
})

describe('validateLostReason', () => {
  it('permite motivo vacio o solo con espacios', () => {
    expect(validateLostReason('')).toBeNull()
    expect(validateLostReason('   \n\t  ')).toBeNull()
  })

  it('acepta motivos validos hasta MAX_LOST_REASON_LENGTH caracteres tras recortar espacios', () => {
    expect(validateLostReason('Se extravió en el edificio B')).toBeNull()
    expect(validateLostReason('a'.repeat(MAX_LOST_REASON_LENGTH))).toBeNull()
    expect(validateLostReason(`  ${'a'.repeat(MAX_LOST_REASON_LENGTH)}  `)).toBeNull()
  })

  it('rechaza motivos cuya longitud recortada supera MAX_LOST_REASON_LENGTH', () => {
    expect(validateLostReason('a'.repeat(MAX_LOST_REASON_LENGTH + 1))).toBe(
      `El motivo no puede superar los ${MAX_LOST_REASON_LENGTH} caracteres.`,
    )
  })
})
