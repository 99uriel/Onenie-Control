import "../../global.css";
import { useCallback, useState } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useFonts, Montserrat_300Light, Montserrat_500Medium, Montserrat_600SemiBold, Montserrat_700Bold } from "@expo-google-fonts/montserrat";
import { OnenieSplash } from "../features/splash/OnenieSplash";
import { colors } from "../theme/tokens";

export default function RootLayout() {
  const [ready,setReady]=useState(false);
  const [fontsLoaded]=useFonts({Montserrat_300Light,Montserrat_500Medium,Montserrat_600SemiBold,Montserrat_700Bold});
  const finish=useCallback(()=>setReady(true),[]);
  if(!fontsLoaded)return null;
  if(!ready) return <><StatusBar style="light"/><OnenieSplash onFinish={finish}/></>;
  return <><StatusBar style="light"/><Stack screenOptions={{headerShown:false,contentStyle:{backgroundColor:colors.background}}}><Stack.Screen name="(tabs)"/><Stack.Screen name="settings" options={{presentation:"card"}}/><Stack.Screen name="invoice/[id]" options={{presentation:"card"}}/></Stack></>;
}
