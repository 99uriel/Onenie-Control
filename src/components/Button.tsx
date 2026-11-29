import { Pressable, StyleSheet, Text } from "react-native";
import { colors, radii, spacing } from "../theme/tokens";

type ButtonTone = "accent" | "outline" | "success" | "pending" | "link";
const fills: Partial<Record<ButtonTone, string>> = { accent: colors.accent, success: colors.success, pending: colors.pending };

export function Button({ label, onPress, disabled, tone, selected }: {
  label: string; onPress: () => void; disabled?: boolean; tone?: ButtonTone; selected?: boolean;
}) {
  const link = tone === "link";
  const boxed = Boolean(tone && !link);
  const fill = tone ? fills[tone] : undefined;
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress}
    style={[
      styles.button, link && styles.link, boxed && styles.boxed,
      boxed && { backgroundColor: fill ?? colors.surface, borderColor: selected ? colors.accent : fill ?? colors.border },
      disabled && (link ? styles.disabledLink : styles.disabled),
    ]}>
    <Text style={{
      color: fill ? colors.background : tone === "outline" && !selected ? colors.text : colors.accent,
      fontWeight: link ? undefined : "700",
      textAlign: link ? undefined : boxed ? "center" : "left",
    }}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  button: { minHeight: 48, justifyContent: "center" },
  link: { minHeight: 44 },
  boxed: { borderWidth: 1, borderRadius: radii.button, paddingHorizontal: spacing.md },
  disabled: { opacity: 0.45 },
  disabledLink: { opacity: 0.5 },
});
