import { useEffect, useState } from "react";
import { Animated, View, type ViewStyle } from "react-native";
import { colors } from "../theme/tokens";

export function useDelayedLoading(loading: boolean, delayMs = 180) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timeout = setTimeout(() => setVisible(loading), loading ? delayMs : 0);
    return () => clearTimeout(timeout);
  }, [delayMs, loading]);

  return visible;
}

function PulseBlock({ style }: { style: ViewStyle }) {
  const [opacity] = useState(() => new Animated.Value(0.48));

  useEffect(() => {
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 0.9, duration: 700, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0.48, duration: 700, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [opacity]);

  return <Animated.View style={[{ backgroundColor: colors.surfaceAlt, opacity }, style]} />;
}

function Line({ width, height = 12 }: { width: `${number}%`; height?: number }) {
  return <PulseBlock style={{ width, height, borderRadius: height / 2 }} />;
}

export function InvoiceListSkeleton() {
  return <View accessibilityLabel="Cargando facturas" style={{ gap: 12 }}>
    {[0, 1, 2].map((item) => <View key={item} style={{ padding: 16, minHeight: 132, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, justifyContent: "space-between" }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 16 }}><Line width="52%" height={16} /><Line width="24%" height={16} /></View>
      <Line width="42%" />
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}><Line width="34%" /><Line width="18%" /></View>
    </View>)}
  </View>;
}

export function InvoiceDetailSkeleton() {
  return <View accessibilityLabel="Cargando ficha de factura" style={{ gap: 14 }}>
    {[0, 1, 2].map((card) => <View key={card} style={{ padding: 16, minHeight: card === 0 ? 240 : 150, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, justifyContent: "space-around" }}>
      <Line width="45%" height={16} />
      <Line width="72%" />
      <Line width="88%" />
      <Line width="61%" />
      {card === 0 ? <Line width="54%" /> : null}
    </View>)}
  </View>;
}

export function ClosingChecklistSkeleton() {
  return <View accessibilityLabel="Cargando checklist de cierre" style={{ gap: 12 }}>
    <View style={{ padding: 16, minHeight: 88, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, justifyContent: "space-around" }}><Line width="46%" /><Line width="100%" height={7} /></View>
    {[0, 1, 2].map((item) => <View key={item} style={{ minHeight: 58, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: 1, borderBottomColor: colors.border }}>
      <PulseBlock style={{ width: 26, height: 26, borderRadius: 8 }} />
      <View style={{ flex: 1, gap: 8 }}><Line width="68%" /><Line width="32%" height={9} /></View>
    </View>)}
  </View>;
}
