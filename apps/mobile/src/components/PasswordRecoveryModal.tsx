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
import { validateEmail } from '../utils/validation'

interface PasswordRecoveryModalProps {
  visible: boolean
  initialEmail?: string
  onClose: () => void
}

/**
 * Modal para solicitar el envío de un enlace de restablecimiento de contraseña
 * al correo electrónico de la cuenta del empleado.
 */
export function PasswordRecoveryModal({
  visible,
  initialEmail,
  onClose,
}: PasswordRecoveryModalProps) {
  const { requestPasswordReset } = useAuth()
  const { colors } = useTheme()
  const styles = useMemo(() => createStyles(colors), [colors])

  const [email, setEmail] = useState(initialEmail ?? '')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState(false)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (visible) {
      setEmail(initialEmail ?? '')
      setError(null)
      setSubmitting(false)
      setSent(false)
    }
  }, [visible, initialEmail])

  const handleClose = () => {
    if (!submitting) {
      onClose()
    }
  }

  const handleEmailChange = (value: string) => {
    setEmail(value)
    if (error !== null) {
      setError(null)
    }
  }

  const handleSubmit = async () => {
    if (submitting) {
      return
    }

    const validationError = validateEmail(email)
    if (validationError !== null) {
      setError(validationError)
      return
    }

    setError(null)
    setSubmitting(true)
    try {
      await requestPasswordReset(email.trim())
      if (!isMountedRef.current) {
        return
      }
      setSubmitting(false)
      setSent(true)
    } catch (err) {
      if (!isMountedRef.current) {
        return
      }
      setSubmitting(false)
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo enviar el correo de recuperación. Inténtalo de nuevo.',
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
              Recuperar contraseña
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

          {!sent ? (
            <>
              <ScrollView
                style={styles.scroll}
                contentContainerStyle={styles.body}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                <Text style={styles.helperText}>
                  Ingresa el correo de tu cuenta para enviarte un enlace de
                  restablecimiento.
                </Text>

                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Correo electrónico</Text>
                  <TextInput
                    style={styles.input}
                    value={email}
                    onChangeText={handleEmailChange}
                    placeholder="correo@empresa.com"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    textContentType="emailAddress"
                    editable={!submitting}
                    returnKeyType="send"
                    onSubmitEditing={() => void handleSubmit()}
                    accessibilityLabel="Correo electrónico"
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
                  accessibilityLabel="Enviar enlace"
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
                    <Text style={styles.primaryButtonText}>Enviar enlace</Text>
                  )}
                </Pressable>
              </View>
            </>
          ) : (
            <>
              <View style={styles.body}>
                <View style={styles.confirmationBox}>
                  <Text style={styles.confirmationText}>
                    Si el correo está registrado, recibirás un enlace para
                    restablecer tu contraseña. Revisa también tu carpeta de
                    correo no deseado.
                  </Text>
                </View>
              </View>

              <View style={styles.footer}>
                <Pressable
                  onPress={onClose}
                  accessibilityRole="button"
                  accessibilityLabel="Entendido"
                  style={({ pressed }) => [
                    styles.footerButton,
                    styles.primaryButton,
                    pressed && styles.primaryButtonPressed,
                  ]}
                >
                  <Text style={styles.primaryButtonText}>Entendido</Text>
                </Pressable>
              </View>
            </>
          )}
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
    helperText: {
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
    confirmationBox: {
      backgroundColor: colors.grantedSoft,
      borderColor: colors.grantedBorder,
      borderWidth: 1,
      borderRadius: radii.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
    },
    confirmationText: {
      fontSize: 13,
      lineHeight: 20,
      fontWeight: '500',
      color: colors.grantedText,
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
