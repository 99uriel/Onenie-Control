import "../../global.css";
import { Stack } from "expo-router";
import { SQLiteProvider, type SQLiteDatabase } from "expo-sqlite";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useFonts, Montserrat_300Light, Montserrat_500Medium, Montserrat_600SemiBold, Montserrat_700Bold } from "@expo-google-fonts/montserrat";
import { migrateDatabase } from "../features/database/migrations";
import { colors } from "../theme/tokens";

void SplashScreen.preventAutoHideAsync();

async function initializeDatabase(db: SQLiteDatabase): Promise<void> {
  await migrateDatabase(db);
  await SplashScreen.hideAsync();
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ Montserrat_300Light, Montserrat_500Medium, Montserrat_600SemiBold, Montserrat_700Bold });
  if (!fontsLoaded) return null;

  return <SQLiteProvider databaseName="onenie-control.db" onInit={initializeDatabase}>
    <StatusBar style="light" />
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="index" options={{ animation: "none" }} />
      <Stack.Screen name="splash" options={{ animation: "none" }} />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="settings" options={{ presentation: "card" }} />
      <Stack.Screen name="invoice/[id]" options={{ presentation: "card" }} />
    </Stack>
  </SQLiteProvider>;
}
