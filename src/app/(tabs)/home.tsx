import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import { router, useFocusEffect } from "expo-router";
import Svg, { Circle } from "react-native-svg";
import { Screen } from "../../components/Screen";
import { Heading } from "../../components/Heading";
import { emptyHomePeriod, listHomePeriods, type HomePeriod } from "../../features/database/homePeriodRepository";
import { colors } from "../../theme/tokens";

const card = { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 18, padding: 16 } as const;
const ringLength = 2 * Math.PI * 44;

function periodKeyForDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function formatPeriod(period: string) {
  const [year, month] = period.split("-").map(Number);
  const label = new Date(year, month - 1, 1).toLocaleDateString("es-MX", { month: "long", year: "numeric" });
  return label.charAt(0).toLocaleUpperCase("es-MX") + label.slice(1);
}

function Label({children}:{children:string}) { return <Text style={{color:colors.muted,fontSize:11,fontWeight:"500",letterSpacing:1.5}}>{children}</Text>; }
function Dot({color}:{color:string}) { return <View style={{width:8,height:8,borderRadius:4,backgroundColor:color}}/>; }
function Metric({label,value,color}:{label:string;value:number | undefined;color:string}) {
  return <View accessible accessibilityLabel={`${label}: ${value ?? "sin datos"}`} style={[card,{flex:1,minHeight:110,gap:8}]}>
    <Label>{label}</Label>
    <Text style={{color,fontSize:29,fontWeight:"700"}}>{value ?? "—"}</Text>
  </View>;
}
function AlertRow({color,children,onPress}:{color:string;children:string;onPress:()=>void}) { return <Pressable accessibilityRole="button" accessibilityLabel={children} onPress={onPress} style={{minHeight:52,flexDirection:"row",alignItems:"center",gap:10,borderTopWidth:1,borderTopColor:colors.border}}><Dot color={color}/><Text style={{color:colors.secondary,fontSize:13,flex:1}}>{children}</Text><Text style={{color:colors.muted,fontSize:20}}>›</Text></Pressable>; }

export default function Home(){
  const db = useSQLiteContext();
  const [selectedPeriod, setSelectedPeriod] = useState(() => periodKeyForDate(new Date()));
  const [localPeriods, setLocalPeriods] = useState<HomePeriod[]>([]);
  const [periodPickerVisible, setPeriodPickerVisible] = useState(false);
  const [loadingPeriods, setLoadingPeriods] = useState(true);
  const [periodLoadError, setPeriodLoadError] = useState("");
  const periodRequest = useRef(0);

  const loadPeriods = useCallback(async () => {
    const request = ++periodRequest.current;
    setLoadingPeriods(true);
    setPeriodLoadError("");
    try {
      const rows = await listHomePeriods(db);
      if (request !== periodRequest.current) return;
      const currentPeriod = periodKeyForDate(new Date());
      const options = rows.some((row) => row.period === currentPeriod)
        ? rows
        : [emptyHomePeriod(currentPeriod), ...rows];
      setLocalPeriods(options);
      setSelectedPeriod((previous) => options.some((option) => option.period === previous) ? previous : currentPeriod);
    } catch {
      if (request === periodRequest.current) setPeriodLoadError("No se pudieron consultar los periodos guardados en este dispositivo.");
    } finally {
      if (request === periodRequest.current) setLoadingPeriods(false);
    }
  }, [db]);

  useFocusEffect(useCallback(() => {
    void loadPeriods();
    return () => { periodRequest.current++; };
  }, [loadPeriods]));

  const summary = loadingPeriods || periodLoadError ? undefined : localPeriods.find((period) => period.period === selectedPeriod);
  const selectedPeriodCount = summary?.invoice_count;
  const accountingPercent = summary?.accounting_total ? Math.round(100 * summary.registered / summary.accounting_total) : undefined;
  const registeredArc = summary?.accounting_total ? ringLength * summary.registered / summary.accounting_total : 0;
  const missingXml = summary ? summary.invoice_count - summary.with_xml : 0;
  let countLabel = "Cargando…";
  if (!loadingPeriods) {
    countLabel = periodLoadError || selectedPeriodCount === undefined
      ? "Consulta no disponible"
      : `${selectedPeriodCount} ${selectedPeriodCount === 1 ? "factura local" : "facturas locales"}`;
  }

  return <Screen>
    <Heading title="ONENIE CONTROL" settings/>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Cambiar periodo. ${formatPeriod(selectedPeriod)}`} onPress={() => setPeriodPickerVisible(true)} style={{paddingHorizontal:16,height:44,borderRadius:22,borderWidth:1,borderColor:colors.border,backgroundColor:colors.surface,justifyContent:"center"}}>
        <Text style={{color:colors.text,fontSize:14,fontWeight:"500"}}>{formatPeriod(selectedPeriod)}  ▾</Text>
      </Pressable>
      <View style={{alignItems:"flex-end",gap:4}}><Label>FACTURAS DEL PERIODO</Label><Text style={{color:colors.secondary,fontSize:13}}>{countLabel}</Text></View>
    </View>
    <View style={[card,{flexDirection:"row",alignItems:"center",gap:18}]}>
      <View accessible accessibilityLabel={accountingPercent === undefined ? "Sin porcentaje de avance contable" : `${accountingPercent}% de avance contable`}
        style={{width:104,height:104,alignItems:"center",justifyContent:"center"}}>
        <Svg width={104} height={104} viewBox="0 0 104 104">
          <Circle cx={52} cy={52} r={44} fill="none" stroke={colors.border} strokeWidth={9}/>
          {registeredArc > 0 ? <Circle cx={52} cy={52} r={44} fill="none" stroke={colors.accent} strokeWidth={9} strokeLinecap="round"
            strokeDasharray={[registeredArc, ringLength]} transform="rotate(-90 52 52)"/> : null}
        </Svg>
        <Text style={{position:"absolute",color:colors.text,fontSize:22,fontWeight:"700"}}>{accountingPercent === undefined ? "—" : `${accountingPercent}%`}</Text>
      </View>
      <View style={{flex:1,gap:10}}>
        <Label>AVANCE CONTABLE</Label>
        <Text style={{color:colors.secondary,fontSize:13,lineHeight:19}}>{summary
          ? summary.accounting_total ? `${summary.registered} de ${summary.accounting_total} con póliza registrada` : "Sin facturas para registro contable"
          : loadingPeriods ? "Consultando el periodo…" : "Consulta no disponible"}</Text>
      </View>
    </View>
    <View style={{flexDirection:"row",gap:12}}>
      <Metric label="PENDIENTES DE REGISTRO CONTABLE" value={summary ? summary.accounting_total - summary.registered : undefined} color={colors.pending}/>
      <Metric label="POR ENVIAR A PAGO" value={summary?.pending_payment} color={colors.pending}/>
    </View>
    <View style={{flexDirection:"row",gap:12}}>
      <Metric label="PAGADAS" value={summary?.paid} color={colors.success}/>
      <Metric label="CON XML" value={summary?.with_xml} color={colors.text}/>
    </View>
    {missingXml > 0 ? <View style={[card,{paddingHorizontal:12,paddingBottom:8,gap:4}]}>
      <View style={{height:34,justifyContent:"center",paddingHorizontal:8}}><Label>REQUIERE ATENCIÓN</Label></View>
      <AlertRow color={colors.pending} onPress={() => router.navigate("/(tabs)/importar")}>
        {`${missingXml} ${missingXml === 1 ? "factura sin XML" : "facturas sin XML"}`}
      </AlertRow>
    </View> : null}
    <Text style={{color:colors.muted,fontSize:11,textAlign:"center"}}>La información se administra localmente en el dispositivo.</Text>

    <Modal visible={periodPickerVisible} animationType="slide" transparent onRequestClose={() => setPeriodPickerVisible(false)}>
      <View style={{flex:1,justifyContent:"flex-end",backgroundColor:"rgba(0,0,0,0.58)"}}>
        <Pressable accessibilityRole="button" accessibilityLabel="Cerrar selección de periodo" onPress={() => setPeriodPickerVisible(false)} style={{position:"absolute",top:0,right:0,bottom:0,left:0}} />
        <View style={{maxHeight:"72%",padding:20,paddingBottom:28,borderTopLeftRadius:24,borderTopRightRadius:24,backgroundColor:colors.surface,gap:14}}>
          <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
            <View style={{gap:4}}><Text style={{color:colors.text,fontSize:18,fontWeight:"700"}}>Periodo de consulta</Text><Text style={{color:colors.muted,fontSize:12}}>Meses con facturas guardadas localmente</Text></View>
            <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" onPress={() => setPeriodPickerVisible(false)} style={{width:40,height:40,alignItems:"center",justifyContent:"center",borderRadius:20,backgroundColor:colors.surfaceAlt}}><Text style={{color:colors.text,fontSize:20}}>×</Text></Pressable>
          </View>
          {loadingPeriods ? <ActivityIndicator color={colors.accent}/> : null}
          {periodLoadError ? <View style={{gap:8}}><Text accessibilityRole="alert" style={{color:colors.pending,fontSize:13}}>{periodLoadError}</Text><Pressable accessibilityRole="button" onPress={() => void loadPeriods()} style={{minHeight:44,justifyContent:"center"}}><Text style={{color:colors.accent}}>Reintentar consulta</Text></Pressable></View> : null}
          {!loadingPeriods && !periodLoadError ? <ScrollView style={{maxHeight:420}} contentContainerStyle={{gap:8}}>
            {localPeriods.map((period) => {
              const selected = selectedPeriod === period.period;
              return <Pressable key={period.period} accessibilityRole="button" accessibilityState={{selected}} onPress={() => { setSelectedPeriod(period.period); setPeriodPickerVisible(false); }} style={{minHeight:56,paddingHorizontal:14,borderRadius:14,borderWidth:1,borderColor:selected?colors.accent:colors.border,backgroundColor:selected?colors.surfaceAlt:"transparent",flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
                <Text style={{color:selected?colors.accent:colors.text,fontSize:14,fontWeight:selected?"600":"500"}}>{formatPeriod(period.period)}</Text>
                <Text style={{color:colors.muted,fontSize:12}}>{period.invoice_count} {period.invoice_count === 1 ? "factura" : "facturas"}</Text>
              </Pressable>;
            })}
            {localPeriods.every((period) => period.invoice_count === 0) ? <Text style={{paddingVertical:12,color:colors.muted,fontSize:13,textAlign:"center"}}>Todavía no hay facturas guardadas. El periodo actual está disponible para consulta.</Text> : null}
          </ScrollView> : null}
        </View>
      </View>
    </Modal>
  </Screen>;
}
