import "../../global.css";
import { useCallback, useState } from "react";
import { Stack } from "expo-router";
import { SQLiteProvider } from "expo-sqlite";
import { StatusBar } from "expo-status-bar";
import { useFonts, Montserrat_300Light, Montserrat_500Medium, Montserrat_600SemiBold, Montserrat_700Bold } from "@expo-google-fonts/montserrat";
import { OnenieSplash } from "../features/splash/OnenieSplash";
import { migrateDatabase } from "../features/database/migrations";
import { colors } from "../theme/tokens";

export default function RootLayout() {
  const [ready,setReady]=useState(false);
  const [fontsLoaded]=useFonts({Montserrat_300Light,Montserrat_500Medium,Montserrat_600SemiBold,Montserrat_700Bold});
  const finish=useCallback(()=>setReady(true),[]);
  if(!fontsLoaded)return null;
  return <SQLiteProvider databaseName="onenie-control.db" onInit={migrateDatabase}>
    <StatusBar style="light"/>
    {!ready
      ? <OnenieSplash onFinish={finish}/>
      : <Stack screenOptions={{headerShown:false,contentStyle:{backgroundColor:colors.background}}}><Stack.Screen name="(tabs)"/><Stack.Screen name="settings" options={{presentation:"card"}}/><Stack.Screen name="invoice/[id]" options={{presentation:"card"}}/></Stack>}
  </SQLiteProvider>;
}
