import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import { router, useFocusEffect } from "expo-router";
import Svg, { Circle } from "react-native-svg";
import { Screen } from "../../components/Screen";
import { Heading } from "../../components/Heading";
import { countPendingClosingChecks } from "../../features/database/closingRepository";
import { getHomePeriod, listHomePeriods, type HomePeriod, type HomePeriodOption } from "../../features/database/homePeriodRepository";
import { pendingInvoiceFilters, type PendingInvoiceFilter } from "../../features/database/invoicePendingFilters";
import { periodLabel } from "../../features/database/periodLabels";
import { colors } from "../../theme/tokens";

const card = { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 18, padding: 16 } as const;
const ringLength = 2 * Math.PI * 44;

function periodKeyForDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function Label({children}:{children:string}) { return <Text style={{color:colors.muted,fontSize:11,fontWeight:"500",letterSpacing:1.5}}>{children}</Text>; }
function Dot({color}:{color:string}) { return <View style={{width:8,height:8,borderRadius:4,backgroundColor:color}}/>; }
function Shortcut({label,value,color,onPress}:{label:string;value:number | undefined;color:string;onPress:()=>void}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value ?? "sin datos"}`} onPress={onPress}
    style={[card,{flex:1,minHeight:110,gap:8}]}>
    <Label>{label.toLocaleUpperCase("es-MX")}</Label>
    <Text style={{color,fontSize:29,fontWeight:"700"}}>{value ?? "—"}</Text>
  </Pressable>;
}
function AlertRow({color,children,onPress}:{color:string;children:string;onPress:()=>void}) { return <Pressable accessibilityRole="button" accessibilityLabel={children} onPress={onPress} style={{minHeight:52,flexDirection:"row",alignItems:"center",gap:10,borderTopWidth:1,borderTopColor:colors.border}}><Dot color={color}/><Text style={{color:colors.secondary,fontSize:13,flex:1}}>{children}</Text><Text style={{color:colors.muted,fontSize:20}}>›</Text></Pressable>; }

export default function Home(){
  const db = useSQLiteContext();
  const [selectedPeriod, setSelectedPeriod] = useState(() => periodKeyForDate(new Date()));
  const [localPeriods, setLocalPeriods] = useState<HomePeriodOption[]>([]);
  const [loadedSummary, setLoadedSummary] = useState<HomePeriod>();
  const [periodPickerVisible, setPeriodPickerVisible] = useState(false);
  const [loadingPeriods, setLoadingPeriods] = useState(true);
  const [periodLoadError, setPeriodLoadError] = useState("");
  const [closingSummary, setClosingSummary] = useState<{ period: string; pending: number | undefined }>();
  const periodRequest = useRef(0);

  const loadPeriods = useCallback(async () => {
    const request = ++periodRequest.current;
    setLoadingPeriods(true);
    setPeriodLoadError("");
    try {
      const [rows, summary, pending] = await Promise.all([
        listHomePeriods(db),
        getHomePeriod(db, selectedPeriod),
        countPendingClosingChecks(db, selectedPeriod).catch(() => undefined),
      ]);
      if (request !== periodRequest.current) return;
      const currentPeriod = periodKeyForDate(new Date());
      const options = rows.some((row) => row.period === currentPeriod)
        ? rows
        : [{ period: currentPeriod, invoice_count: 0 }, ...rows];
      setLocalPeriods(options);
      setLoadedSummary(summary);
      setClosingSummary({ period: selectedPeriod, pending });
      setSelectedPeriod((previous) => options.some((option) => option.period === previous) ? previous : currentPeriod);
    } catch {
      if (request === periodRequest.current) setPeriodLoadError("No se pudieron consultar los periodos guardados en este dispositivo.");
    } finally {
      if (request === periodRequest.current) setLoadingPeriods(false);
    }
  }, [db, selectedPeriod]);

  useFocusEffect(useCallback(() => {
    void loadPeriods();
    return () => { periodRequest.current++; };
  }, [loadPeriods]));

  const summary = !loadingPeriods && !periodLoadError && loadedSummary?.period === selectedPeriod ? loadedSummary : undefined;
  const selectedPeriodCount = summary?.invoice_count;
  const accountingPercent = summary?.accounting_total ? Math.round(100 * summary.registered / summary.accounting_total) : undefined;
  const registeredArc = summary?.accounting_total ? ringLength * summary.registered / summary.accounting_total : 0;
  const missingXml = summary ? summary.invoice_count - summary.with_xml : 0;
  const closingCount = !loadingPeriods && closingSummary?.period === selectedPeriod ? closingSummary.pending : undefined;
  const openInvoices = (pending: PendingInvoiceFilter) => router.navigate({
    pathname: "/(tabs)/facturas",
    params: { periodo: selectedPeriod, pendiente: pending, acceso: String(Date.now()) },
  });
  let countLabel = "Cargando…";
  if (!loadingPeriods) {
    countLabel = periodLoadError || selectedPeriodCount === undefined
      ? "Consulta no disponible"
      : `${selectedPeriodCount} ${selectedPeriodCount === 1 ? "factura local" : "facturas locales"}`;
  }

  return <Screen>
    <Heading title="ONENIE CONTROL" settings/>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Cambiar periodo. ${periodLabel(selectedPeriod)}`} onPress={() => setPeriodPickerVisible(true)} style={{paddingHorizontal:16,height:44,borderRadius:22,borderWidth:1,borderColor:colors.border,backgroundColor:colors.surface,justifyContent:"center"}}>
        <Text style={{color:colors.text,fontSize:14,fontWeight:"500"}}>{periodLabel(selectedPeriod)}  ▾</Text>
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
      <Shortcut label={pendingInvoiceFilters.registro.label} value={summary ? summary.accounting_total - summary.registered : undefined} color={colors.pending} onPress={() => openInvoices("registro")}/>
      <Shortcut label={pendingInvoiceFilters.oc.label} value={summary?.pending_order} color={colors.pending} onPress={() => openInvoices("oc")}/>
    </View>
    <View style={{flexDirection:"row",gap:12}}>
      <Shortcut label={pendingInvoiceFilters.pago.label} value={summary?.in_payment} color={colors.success} onPress={() => openInvoices("pago")}/>
      <Shortcut label="Tareas pendientes de cierre" value={closingCount} color={colors.text} onPress={() => router.navigate({
        pathname: "/(tabs)/cierre", params: { periodo: selectedPeriod, pendientes: "1", acceso: String(Date.now()) },
      })}/>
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
                <Text style={{color:selected?colors.accent:colors.text,fontSize:14,fontWeight:selected?"600":"500"}}>{periodLabel(period.period)}</Text>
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
