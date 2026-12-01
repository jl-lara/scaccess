import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'

import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import { radii, spacing, type ThemeColors } from '../theme/colors'
import {
  MIN_PASSWORD_LENGTH,
  validateChangePasswordForm,
} from '../utils/validation'

interface ChangePasswordModalProps {
  visible: boolean
  onClose: () => void
  onSuccess: () => void
}

/**
 * Modal para que el empleado autenticado actualice la contraseña de su cuenta.
 */
export function ChangePasswordModal({
  visible,
  onClose,
  onSuccess,
}: ChangePasswordModalProps) {
  const { updatePassword } = useAuth()
  const { colors } = useTheme()
  const styles = useMemo(() => createStyles(colors), [colors])

  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (visible) {
      setNewPassword('')
      setConfirmPassword('')
      setShowPassword(false)
      setError(null)
      setSubmitting(false)
    }
  }, [visible])

  const handleClose = () => {
    if (!submitting) {
      onClose()
    }
  }

  const handleNewPasswordChange = (value: string) => {
    setNewPassword(value)
    if (error !== null) {
      setError(null)
    }
  }

  const handleConfirmPasswordChange = (value: string) => {
    setConfirmPassword(value)
    if (error !== null) {
      setError(null)
    }
  }

  const handleSubmit = async () => {
    if (submitting) {
      return
    }

    const validationError = validateChangePasswordForm(
      newPassword,
      confirmPassword,
    )
    if (validationError !== null) {
      setError(validationError)
      return
    }

    setError(null)
    setSubmitting(true)
    try {
      await updatePassword(newPassword)
      if (!isMountedRef.current) {
        return
      }
      setNewPassword('')
      setConfirmPassword('')
      setSubmitting(false)
      onSuccess()
      onClose()
    } catch (err) {
      if (!isMountedRef.current) {
        return
      }
      setSubmitting(false)
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar tu contraseña. Inténtalo de nuevo.',
      )
    }
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable
          style={[StyleSheet.absoluteFill, styles.backdrop]}
          onPress={handleClose}
          disabled={submitting}
          accessibilityRole="button"
          accessibilityLabel="Cerrar"
        />

        <View style={styles.card} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">
              Cambiar contraseña
            </Text>
            <Pressable
              onPress={handleClose}
              disabled={submitting}
              accessibilityRole="button"
              accessibilityLabel="Cerrar"
              style={({ pressed }) => [
                styles.closeButton,
                pressed && !submitting && styles.closeButtonPressed,
              ]}
            >
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.hint}>
              {`Usa una contraseña segura de al menos ${MIN_PASSWORD_LENGTH} caracteres.`}
            </Text>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Nueva contraseña</Text>
              <View style={styles.passwordRow}>
                <TextInput
                  style={[styles.input, styles.passwordInput]}
                  value={newPassword}
                  onChangeText={handleNewPasswordChange}
                  placeholder="••••••••"
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  editable={!submitting}
                  accessibilityLabel="Nueva contraseña"
                />
                <Pressable
                  onPress={() => setShowPassword((prev) => !prev)}
                  disabled={submitting}
                  accessibilityRole="button"
                  accessibilityLabel={
                    showPassword ? 'Ocultar contraseñas' : 'Mostrar contraseñas'
                  }
                  style={({ pressed }) => [
                    styles.toggleButton,
                    pressed && !submitting && styles.toggleButtonPressed,
                    submitting && styles.buttonDisabled,
                  ]}
                >
                  <Text style={styles.toggleButtonText}>
                    {showPassword ? 'Ocultar' : 'Mostrar'}
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Confirmar contraseña</Text>
              <TextInput
                style={styles.input}
                value={confirmPassword}
                onChangeText={handleConfirmPasswordChange}
                placeholder="••••••••"
                placeholderTextColor={colors.textMuted}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="new-password"
                textContentType="newPassword"
                editable={!submitting}
                returnKeyType="done"
                onSubmitEditing={() => void handleSubmit()}
                accessibilityLabel="Confirmar contraseña"
              />
            </View>

            {error !== null ? (
              <View style={styles.errorBox} role="alert">
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <Pressable
              onPress={onClose}
              disabled={submitting}
              accessibilityRole="button"
              accessibilityLabel="Cancelar"
              accessibilityState={{ disabled: submitting }}
              style={({ pressed }) => [
                styles.footerButton,
                styles.cancelButton,
                pressed && !submitting && styles.cancelButtonPressed,
                submitting && styles.buttonDisabled,
              ]}
            >
              <Text style={styles.cancelButtonText}>Cancelar</Text>
            </Pressable>

            <Pressable
              onPress={() => void handleSubmit()}
              disabled={submitting}
              accessibilityRole="button"
              accessibilityLabel="Guardar contraseña"
              accessibilityState={{ disabled: submitting, busy: submitting }}
              style={({ pressed }) => [
                styles.footerButton,
                styles.primaryButton,
                pressed && !submitting && styles.primaryButtonPressed,
                submitting && styles.buttonDisabled,
              ]}
            >
              {submitting ? (
                <ActivityIndicator color={colors.brandContrast} />
              ) : (
                <Text style={styles.primaryButtonText}>Guardar contraseña</Text>
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

function createStyles(colors: ThemeColors) {
  return StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      padding: spacing.lg,
    },
    backdrop: {
      backgroundColor: 'rgba(18, 12, 24, 0.52)',
    },
    card: {
      width: '100%',
      maxWidth: 420,
      maxHeight: '85%',
      backgroundColor: colors.surface,
      borderColor: colors.borderSubtle,
      borderWidth: 1,
      borderRadius: radii.lg,
      shadowColor: colors.shadow,
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 1,
      shadowRadius: 16,
      elevation: 8,
      overflow: 'hidden',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderSubtle,
      backgroundColor: colors.surfaceElevated,
    },
    title: {
      flex: 1,
      fontSize: 15,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    closeButton: {
      width: 32,
      height: 32,
      borderRadius: radii.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeButtonPressed: {
      backgroundColor: colors.surfaceHover,
    },
    closeText: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    scroll: {
      flexShrink: 1,
    },
    body: {
      padding: spacing.md,
      gap: spacing.md,
    },
    hint: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.textSecondary,
    },
    fieldGroup: {
      gap: spacing.xs,
    },
    label: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    passwordRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    input: {
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: radii.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
      fontSize: 15,
      color: colors.textPrimary,
      backgroundColor: colors.surfaceElevated,
      minHeight: 46,
    },
    passwordInput: {
      flex: 1,
    },
    toggleButton: {
      minHeight: 46,
      paddingHorizontal: spacing.md,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      backgroundColor: colors.surfaceElevated,
      alignItems: 'center',
      justifyContent: 'center',
    },
    toggleButtonPressed: {
      backgroundColor: colors.surfaceHover,
    },
    toggleButtonText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    errorBox: {
      backgroundColor: colors.deniedSoft,
      borderColor: colors.deniedBorder,
      borderWidth: 1,
      borderRadius: radii.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
    },
    errorText: {
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '500',
      color: colors.deniedText,
    },
    footer: {
      flexDirection: 'row',
      gap: spacing.sm,
      padding: spacing.md,
      borderTopWidth: 1,
      borderTopColor: colors.borderSubtle,
      backgroundColor: colors.surfaceElevated,
    },
    footerButton: {
      flex: 1,
      minHeight: 44,
      borderRadius: radii.md,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.md,
    },
    cancelButton: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.borderStrong,
    },
    cancelButtonPressed: {
      backgroundColor: colors.surfaceHover,
    },
    cancelButtonText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    primaryButton: {
      backgroundColor: colors.brand,
    },
    primaryButtonPressed: {
      backgroundColor: colors.brandHover,
    },
    primaryButtonText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.brandContrast,
    },
    buttonDisabled: {
      opacity: 0.6,
    },
  })
}
