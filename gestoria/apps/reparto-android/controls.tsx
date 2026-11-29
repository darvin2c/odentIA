import { useRef, useState } from "react"
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native"

export function Action({
  label,
  onPress,
  secondary,
  disabled,
}: {
  label: string
  onPress: () => void | Promise<void>
  secondary?: boolean
  disabled?: boolean
}) {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function run() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError("")
    try {
      await onPress()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Vuelve a intentarlo.")
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled || busy}
        onPress={() => void run()}
        style={({ pressed }) => [
          styles.button,
          secondary && styles.secondary,
          (disabled || pressed) && { opacity: 0.55 },
        ]}
      >
        {busy ? (
          <ActivityIndicator color={secondary ? "#31251e" : "white"} />
        ) : (
          <Text style={[styles.label, secondary && { color: "#433126" }]}>{label}</Text>
        )}
      </Pressable>
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  )
}
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor="#70675f"
        style={styles.input}
        {...props}
      />
    </View>
  )
}
export const styles = StyleSheet.create({
  page: { flexGrow: 1, backgroundColor: "#f8f6f3", padding: 18, gap: 16 },
  title: { fontSize: 27, fontWeight: "700", color: "#261e19" },
  heading: { fontSize: 20, fontWeight: "700", color: "#261e19" },
  card: {
    backgroundColor: "white",
    borderColor: "#ded9d5",
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 12,
  },
  body: { fontSize: 16, color: "#433c37", lineHeight: 23 },
  error: { color: "#9e271d", fontSize: 15, marginTop: 6 },
  button: {
    minHeight: 48,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#a63e10",
    borderRadius: 10,
    padding: 10,
  },
  secondary: { backgroundColor: "#f0e7de" },
  label: { fontSize: 16, color: "white", fontWeight: "600" },
  fieldLabel: { fontSize: 15, fontWeight: "600", color: "#352c26" },
  input: {
    borderWidth: 1,
    borderColor: "#978d84",
    borderRadius: 8,
    minHeight: 48,
    paddingHorizontal: 12,
    color: "#201b16",
    fontSize: 16,
    backgroundColor: "white",
  },
})
