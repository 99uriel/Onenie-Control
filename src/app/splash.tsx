import { useCallback, useEffect, useRef } from "react";
import { router } from "expo-router";
import { OnenieSplash } from "../features/splash/OnenieSplash";

const FALLBACK_DURATION_MS = 3200;

export default function SplashRoute() {
  const completed = useRef(false);
  const continueToHome = useCallback(() => {
    if (completed.current) return;
    completed.current = true;
    router.replace("/(tabs)/home");
  }, []);

  useEffect(() => {
    const timeout = setTimeout(continueToHome, FALLBACK_DURATION_MS);
    return () => clearTimeout(timeout);
  }, [continueToHome]);

  return <OnenieSplash onFinish={continueToHome} />;
}
