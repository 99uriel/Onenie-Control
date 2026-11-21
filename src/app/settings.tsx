import { useEffect, useRef, useState } from "react";
import { Text, Pressable, View, ActivityIndicator } from "react-native";
import { router } from "expo-router";
import * as AuthSession from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";
import { Screen } from "../components/Screen";
import { Heading } from "../components/Heading";
import { colors } from "../theme/tokens";
import { runSyntheticGraphSmoke } from "../features/graph/syntheticSmoke";

WebBrowser.maybeCompleteAuthSession();

const tenant=process.env.EXPO_PUBLIC_ENTRA_TENANT_ID??"";
const clientId=process.env.EXPO_PUBLIC_ENTRA_CLIENT_ID??"";
export default function Settings(){
  const [token,setToken]=useState<string|null>(null);
  const [status,setStatus]=useState("Sin conexión");
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState("");
  const exchangedCode=useRef<string|null>(null);
  const redirectUri=AuthSession.makeRedirectUri({scheme:"oneniecontrol",path:"auth"});
  const issuer=tenant||"organizations";
  const endpoints={authorizationEndpoint:`https://login.microsoftonline.com/${issuer}/oauth2/v2.0/authorize`,tokenEndpoint:`https://login.microsoftonline.com/${issuer}/oauth2/v2.0/token`};
  const [request,response,promptAsync]=AuthSession.useAuthRequest({clientId,redirectUri,responseType:AuthSession.ResponseType.Code,scopes:["User.Read","Files.ReadWrite"],usePKCE:true},endpoints);
  useEffect(()=>{
    if(response?.type!=="success"||!request?.codeVerifier)return;
    const code=response.params.code;
    if(!code||exchangedCode.current===code)return;
    exchangedCode.current=code;
    void AuthSession.exchangeCodeAsync({clientId,code,redirectUri,extraParams:{code_verifier:request.codeVerifier}},endpoints).then(r=>{setToken(r.accessToken);setStatus("Autenticado en memoria · delegated");}).catch(e=>setStatus(`Error de token: ${String(e)}`));
  },[response,request,redirectUri]);
  const authReady=Boolean(clientId&&tenant&&request);
  const connect=async()=>{setBusy(true);setStatus("Abriendo inicio de sesión...");try{await promptAsync();}catch(e){setStatus(`Error de autenticación: ${String(e)}`);}finally{setBusy(false);}};
  const smoke=async()=>{if(!token)return;setBusy(true);setStatus("Probando Graph con archivo sintético...");try{const result=await runSyntheticGraphSmoke(token);setResult(JSON.stringify(result,null,2));setStatus(result.verified?"Prueba completada · SHA-256 coincide":"La verificación no coincidió");}catch(e){setStatus(`Prueba fallida: ${String(e)}`);}finally{setBusy(false);}};
  return <Screen><Pressable accessibilityRole="button" onPress={()=>router.back()}><Text style={{color:colors.accent}}>‹ Volver</Text></Pressable><Heading title="Configuración"/><View style={{padding:16,borderRadius:18,backgroundColor:colors.surface,gap:12}}><Text style={{color:colors.text,fontSize:16,fontWeight:"700"}}>OneDrive · prueba técnica</Text><Text style={{color:colors.secondary}}>Tenant: {tenant||"pendiente de TI"}</Text><Text style={{color:colors.secondary}}>Client ID: {clientId?"configurado":"pendiente de registro Entra ID"}</Text><Text style={{color:colors.muted}}>Permisos solicitados: User.Read y Files.ReadWrite (delegados). El token se mantiene solo en memoria y se descarta al cerrar la app. No se usa client secret.</Text><Text style={{color:colors.secondary}}>Estado: {status}</Text>{busy&&<ActivityIndicator color={colors.accent}/>}<Pressable disabled={!authReady||busy} onPress={connect} style={{padding:12,borderRadius:12,backgroundColor:authReady?colors.accent:colors.surfaceAlt}}><Text style={{color:authReady?colors.background:colors.muted,textAlign:"center"}}>Conectar con Microsoft</Text></Pressable><Pressable disabled={!token||busy} onPress={smoke} style={{padding:12,borderRadius:12,borderWidth:1,borderColor:colors.accent}}><Text style={{color:colors.accent,textAlign:"center"}}>Subir, descargar y verificar archivo sintético</Text></Pressable>{token&&<Pressable onPress={()=>{setToken(null);setResult("");setStatus("Token local descartado; el navegador Microsoft puede conservar su sesión");}}><Text style={{color:colors.muted,textAlign:"center"}}>Descartar token local</Text></Pressable>}{result!==""&&<Text selectable style={{color:colors.secondary,fontSize:11}}>{result}</Text>}</View></Screen>
}
