export const colors = {
  background: "#0E111E", surface: "#151A2C", border: "#232A42", surfaceAlt: "#1C2340",
  tabBar: "#121729", text: "#FFFFFF", secondary: "#C8CFE3", muted: "#8C96B2",
  accent: "#4FC3F7", success: "#5FD4A0", pending: "#F5C451", attention: "#FF7A7A", checkbox: "#6B7699"
} as const;
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, screen: 16 } as const;

export const radii = { card: 18, button: 14, input: 10, inventoryCard: 16 } as const;

export const card = {
  padding: spacing.lg, borderRadius: radii.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
} as const;
export const stackedCard = { ...card, gap: spacing.md } as const;
export const compactCard = { ...card, gap: 10 } as const;
export const inventoryCard = { ...compactCard, borderRadius: radii.inventoryCard } as const;
export const input = {
  color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: radii.input, padding: spacing.md,
} as const;
export const inventoryInput = { ...input, minHeight: 44 } as const;

export const inventoryLayout = {
  sectionTitle: { color: colors.text, fontWeight: "700", fontSize: 16 },
  button: { minHeight: 48, justifyContent: "center" },
  boxed: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.button, paddingHorizontal: spacing.md },
  actions: { flexDirection: "row", gap: 10, marginTop: 4 },
  action: { flex: 1 },
} as const;
