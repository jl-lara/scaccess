import type { MyCredentialSummaryDto } from '@scaccess/shared'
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

import { reportMyCredentialLost } from '../api/meApi'
import { useTheme } from '../context/ThemeContext'
import { radii, spacing, type ThemeColors } from '../theme/colors'
import { toReportLostCredentialError } from '../utils/errorMessages'
import { formatCardUid } from '../utils/formatters'
import { MAX_LOST_REASON_LENGTH, validateLostReason } from '../utils/validation'

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
})

interface ReportLostCardModalProps {
  visible: boolean
  credential: MyCredentialSummaryDto | null
  onClose: () => void
  onReported: (updated: MyCredentialSummaryDto) => void
}

/**
 * Modal de confirmación para que el empleado reporte el extravío de una
 * tarjeta RFID activa y la desactive de inmediato en el sistema.
 */
export function ReportLostCardModal({
  visible,
  credential,
  onClose,
  onReported,
}: ReportLostCardModalProps) {
  const { colors } = useTheme()
  const styles = useMemo(() => createStyles(colors), [colors])

  const [reason, setReason] = useState('')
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
    setReason('')
    setError(null)
    setSubmitting(false)
  }, [visible, credential?.id])

  const handleClose = () => {
    if (!submitting) {
      onClose()
    }
  }

  const handleReasonChange = (value: string) => {
    setReason(value)
    if (error !== null) {
      setError(null)
    }
  }

  const handleSubmit = async () => {
    if (!credential || submitting) {
      return
    }

    const validationError = validateLostReason(reason)
    if (validationError !== null) {
      setError(validationError)
      return
    }

    setError(null)
    setSubmitting(true)
    try {
      const res = await reportMyCredentialLost(credential.id, { reason })
      if (!isMountedRef.current) {
        return
      }
      setSubmitting(false)
      onReported(res.credential)
      onClose()
    } catch (err) {
      if (!isMountedRef.current) {
        return
      }
      setSubmitting(false)
      setError(toReportLostCredentialError(err))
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
              Reportar tarjeta extraviada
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

          {credential !== null ? (
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.body}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.credentialBox}>
                <Text style={styles.credentialLabel}>
                  {credential.label ?? 'Tarjeta RFID'}
                </Text>
                <Text style={styles.credentialUid}>
                  {formatCardUid(credential.cardUid) || credential.cardUid}
                </Text>
              </View>

              <View style={styles.warningBanner}>
                <Text style={styles.warningText}>
                  Al confirmar, esta tarjeta se desactivará de inmediato en los
                  lectores y deberás acudir con un administrador para su
                  reposición.
                </Text>
              </View>

              <View style={styles.fieldGroup}>
                <View style={styles.labelRow}>
                  <Text style={styles.label}>Motivo (opcional)</Text>
                  <Text style={styles.counter}>
                    {`${reason.length}/${MAX_LOST_REASON_LENGTH}`}
                  </Text>
                </View>
                <TextInput
                  style={styles.textArea}
                  value={reason}
                  onChangeText={handleReasonChange}
                  placeholder="Ej. Extraviada en el campus"
                  placeholderTextColor={colors.textMuted}
                  multiline
                  numberOfLines={3}
                  textAlignVertical="top"
                  maxLength={MAX_LOST_REASON_LENGTH}
                  editable={!submitting}
                  accessibilityLabel="Motivo (opcional)"
                />
              </View>

              {error !== null ? (
                <View style={styles.errorBox} role="alert">
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}
            </ScrollView>
          ) : null}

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
              disabled={submitting || credential === null}
              accessibilityRole="button"
              accessibilityLabel="Confirmar extravío"
              accessibilityState={{
                disabled: submitting || credential === null,
                busy: submitting,
              }}
              style={({ pressed }) => [
                styles.footerButton,
                styles.confirmButton,
                pressed && !submitting && styles.confirmButtonPressed,
                (submitting || credential === null) && styles.buttonDisabled,
              ]}
            >
              {submitting ? (
                <ActivityIndicator color={colors.white} />
              ) : (
                <Text style={styles.confirmButtonText}>Confirmar extravío</Text>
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
    credentialBox: {
      backgroundColor: colors.surfaceElevated,
      borderColor: colors.borderSubtle,
      borderWidth: 1,
      borderRadius: radii.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
      gap: 2,
    },
    credentialLabel: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    credentialUid: {
      fontFamily: MONO_FONT,
      fontSize: 12,
      color: colors.textMuted,
    },
    warningBanner: {
      backgroundColor: colors.warningSoft,
      borderColor: colors.warningBorder,
      borderWidth: 1,
      borderRadius: radii.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
    },
    warningText: {
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '500',
      color: colors.warningText,
    },
    fieldGroup: {
      gap: spacing.xs,
    },
    labelRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    label: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    counter: {
      fontSize: 11,
      fontWeight: '500',
      color: colors.textMuted,
    },
    textArea: {
      minHeight: 88,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: radii.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm + 2,
      fontSize: 15,
      lineHeight: 21,
      color: colors.textPrimary,
      backgroundColor: colors.surfaceElevated,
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
    confirmButton: {
      backgroundColor: colors.denied,
    },
    confirmButtonPressed: {
      opacity: 0.88,
    },
    confirmButtonText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.white,
    },
    buttonDisabled: {
      opacity: 0.6,
    },
  })
}
