import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import * as AuthSession from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";
import { Screen } from "../components/Screen";
import { Heading } from "../components/Heading";
import { colors } from "../theme/tokens";
import { runSyntheticGraphSmoke } from "../features/graph/syntheticSmoke";

WebBrowser.maybeCompleteAuthSession();

const tenant = process.env.EXPO_PUBLIC_ENTRA_TENANT_ID ?? "";
const clientId = process.env.EXPO_PUBLIC_ENTRA_CLIENT_ID ?? "";

export default function Settings() {
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState("Listo para iniciar sesión");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const exchangedCode = useRef<string | null>(null);
  const redirectUri = AuthSession.makeRedirectUri({ scheme: "oneniecontrol", path: "auth" });
  const issuer = tenant || "organizations";
  const endpoints = {
    authorizationEndpoint: `https://login.microsoftonline.com/${issuer}/oauth2/v2.0/authorize`,
    tokenEndpoint: `https://login.microsoftonline.com/${issuer}/oauth2/v2.0/token`,
  };
  const [request, response, promptAsync] = AuthSession.useAuthRequest({
    clientId,
    redirectUri,
    responseType: AuthSession.ResponseType.Code,
    scopes: ["User.Read", "Files.ReadWrite"],
    usePKCE: true,
  }, endpoints);

  useEffect(() => {
    if (!response) return;
    if (response.type === "cancel" || response.type === "dismiss") {
      setStatus("Inicio de sesión cancelado; OneDrive sigue desconectado");
      return;
    }
    if (response.type === "locked" || response.type === "opened") {
      setStatus("Completa el inicio de sesión en el navegador de Microsoft");
      return;
    }
    if (response.type === "error") {
      const detail = response.error?.message || response.params.error_description || response.errorCode || "Microsoft rechazó la solicitud";
      setStatus(`Error de Entra: ${detail}`);
      return;
    }
    if (response.type !== "success" || !request?.codeVerifier) return;

    const code = response.params.code;
    if (!code || exchangedCode.current === code) return;
    exchangedCode.current = code;
    setBusy(true);
    setStatus("Autenticación correcta; solicitando token delegado...");
    void AuthSession.exchangeCodeAsync({
      clientId,
      code,
      redirectUri,
      extraParams: { code_verifier: request.codeVerifier },
    }, endpoints).then((tokenResponse) => {
      setToken(tokenResponse.accessToken);
      setStatus("Conectado a Microsoft en esta sesión");
    }).catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : "No se pudo intercambiar el código de autorización";
      setStatus(`Error al obtener token: ${detail}`);
    }).finally(() => setBusy(false));
  }, [response, request, redirectUri]);

  const authReady = Boolean(clientId && tenant && request);

  const connect = async () => {
    setBusy(true);
    setStatus("Abriendo el inicio de sesión de Microsoft...");
    setResult("");
    try {
      const authResult = await promptAsync();
      if (authResult.type === "cancel" || authResult.type === "dismiss") {
        setStatus("Inicio de sesión cancelado; OneDrive sigue desconectado");
      } else if (authResult.type === "error") {
        const detail = authResult.error?.message || authResult.params.error_description || authResult.errorCode || "Microsoft rechazó la solicitud";
        setStatus(`Error de Entra: ${detail}`);
      }
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : "No se pudo abrir el navegador de Microsoft";
      setStatus(`Error de autenticación: ${detail}`);
    } finally {
      setBusy(false);
    }
  };

  const runSmoke = async () => {
    if (!token) return;
    setBusy(true);
    setStatus("Probando Graph con archivo sintético...");
    setResult("");
    try {
      const smokeResult = await runSyntheticGraphSmoke(token);
      setResult(JSON.stringify(smokeResult, null, 2));
      setStatus(smokeResult.verified ? "Prueba completada · SHA-256 coincide" : "La verificación no coincidió");
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : "Microsoft Graph rechazó la prueba";
      setStatus(`Prueba fallida: ${detail}`);
    } finally {
      setBusy(false);
    }
  };

  return <Screen>
    <Pressable accessibilityRole="button" onPress={() => router.back()}><Text style={{ color: colors.accent }}>‹ Volver</Text></Pressable>
    <Heading title="Configuración"/>
    <View style={{ padding: 16, borderRadius: 18, backgroundColor: colors.surface, gap: 12 }}>
      <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>OneDrive · prueba técnica</Text>
      <Text style={{ color: colors.secondary }}>Tenant: {tenant ? "configurado localmente" : "pendiente de configurar"}</Text>
      <Text style={{ color: colors.secondary }}>Client ID: {clientId ? "configurado localmente" : "pendiente de configurar"}</Text>
      <Text selectable style={{ color: colors.muted, fontSize: 12 }}>URI de redirección: {redirectUri}</Text>
      <Text style={{ color: colors.muted }}>Permisos solicitados: User.Read y Files.ReadWrite (delegados). Authorization Code + PKCE. El token vive solo en memoria y se descarta al cerrar la app; no se usa client secret.</Text>
      <Text style={{ color: colors.secondary }}>Estado: {status}</Text>
      {busy && <ActivityIndicator color={colors.accent}/>}
      <Pressable disabled={!authReady || busy} onPress={() => void connect()} style={{ padding: 12, borderRadius: 12, backgroundColor: authReady ? colors.accent : colors.surfaceAlt, opacity: busy ? 0.65 : 1 }}>
        <Text style={{ color: authReady ? colors.background : colors.muted, textAlign: "center" }}>{authReady ? "Conectar con Microsoft" : "Falta configuración Entra ID"}</Text>
      </Pressable>
      <Pressable disabled={!token || busy} onPress={() => void runSmoke()} style={{ padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.accent, opacity: token && !busy ? 1 : 0.5 }}>
        <Text style={{ color: colors.accent, textAlign: "center" }}>Subir, descargar y verificar archivo sintético</Text>
      </Pressable>
      {token && <Pressable disabled={busy} onPress={() => { setToken(null); setResult(""); setStatus("Token local descartado; el navegador Microsoft puede conservar su sesión"); }}><Text style={{ color: colors.muted, textAlign: "center" }}>Desconectar esta sesión</Text></Pressable>}
      {result !== "" && <Text selectable style={{ color: colors.secondary, fontSize: 11 }}>{result}</Text>}
      <Text style={{ color: colors.muted, fontSize: 11 }}>La prueba crea y conserva un TXT sintético en ONENIE CONTROL/_connectivity-test/. No se elimina automáticamente.</Text>
    </View>
  </Screen>;
}
