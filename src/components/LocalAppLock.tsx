import { useEffect, useRef, useState, type PropsWithChildren } from "react";
import { ActivityIndicator, AppState, Image, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";
import * as SplashScreen from "expo-splash-screen";
import { colors } from "../theme/tokens";

const relockAfterMs = 30_000;

function failureMessage(error: LocalAuthentication.LocalAuthenticationError) {
  switch (error) {
    case "user_cancel":
    case "app_cancel":
    case "system_cancel":
      return "Desbloquea Onenie para continuar.";
    case "not_enrolled":
    case "passcode_not_set":
      return "Configura un bloqueo de pantalla en Ajustes de Android para acceder a Onenie.";
    case "lockout":
      return "Android limitó los intentos. Usa el PIN, patrón o contraseña del dispositivo si Android lo ofrece.";
    default:
      return "No se pudo confirmar el acceso. Intenta de nuevo con el bloqueo de tu dispositivo.";
  }
}

export function LocalAppLock({ children }: PropsWithChildren) {
  const [locked, setLocked] = useState(true);
  const [foreground, setForeground] = useState(AppState.currentState !== "background");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Usa tu huella, rostro o el bloqueo de pantalla de Android.");
  const inFlight = useRef(false);
  const backgroundSince = useRef<number | null>(null);

  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      setForeground(state === "active");
      if (state === "background") {
        backgroundSince.current ??= Date.now();
      } else if (state === "active" && backgroundSince.current !== null) {
        if (Date.now() - backgroundSince.current >= relockAfterMs) {
          setLocked(true);
          setMessage("Usa tu huella, rostro o el bloqueo de pantalla de Android.");
        }
        backgroundSince.current = null;
      }
    });
    return () => listener.remove();
  }, []);

  const unlock = async () => {
    if (inFlight.current || AppState.currentState === "background") return;
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: "Desbloquear Onenie",
        biometricsSecurityLevel: "weak",
        disableDeviceFallback: false,
        requireConfirmation: true,
      });
      if (result.success) {
        setLocked(false);
        return;
      }
      setMessage(failureMessage(result.error));
    } catch {
      setMessage("No se pudo abrir el bloqueo de Android. Intenta de nuevo.");
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };

  const covered = locked || !foreground;
  return <View style={styles.root}>
    <View style={[styles.root, covered && styles.hidden]} importantForAccessibility={covered ? "no-hide-descendants" : "auto"}>
      {children}
    </View>
    <Modal visible={locked} animationType="none" onRequestClose={() => {}} onShow={() => {
      void SplashScreen.hideAsync().catch(() => {});
      void unlock();
    }}>
      <View style={styles.lock}>
        <Image accessibilityIgnoresInvertColors source={require("../../assets/splash-logo.png")} style={styles.logo} resizeMode="contain" />
        <Text accessibilityRole="header" style={styles.title}>Onenie bloqueada</Text>
        <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Desbloquear Onenie" disabled={busy}
          onPress={() => void unlock()} style={[styles.button, busy && styles.busy]}>
          {busy ? <ActivityIndicator color={colors.background} /> : <Text style={styles.buttonText}>Desbloquear Onenie</Text>}
        </Pressable>
      </View>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  hidden: { display: "none" },
  lock: { flex: 1, backgroundColor: colors.background, justifyContent: "center", alignItems: "center", padding: 28, gap: 14 },
  logo: { height: 88, width: 180 },
  title: { color: colors.text, fontSize: 23, fontWeight: "700", textAlign: "center" },
  message: { color: colors.secondary, fontSize: 14, lineHeight: 20, textAlign: "center", maxWidth: 320 },
  button: { backgroundColor: colors.accent, borderRadius: 14, minHeight: 48, minWidth: 196, alignItems: "center", justifyContent: "center", padding: 12 },
  buttonText: { color: colors.background, fontSize: 14, fontWeight: "700" },
  busy: { opacity: 0.7 },
});
