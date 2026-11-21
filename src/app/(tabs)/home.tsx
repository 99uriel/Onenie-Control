import { Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { Screen } from "../../components/Screen";
import { Heading } from "../../components/Heading";
import { colors } from "../../theme/tokens";

const card = { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 18, padding: 16 } as const;
function Label({children}:{children:string}) { return <Text style={{color:colors.muted,fontSize:11,fontWeight:"500",letterSpacing:1.5}}>{children}</Text>; }
function Dot({color}:{color:string}) { return <View style={{width:8,height:8,borderRadius:4,backgroundColor:color}}/>; }
function Metric({label,value,status,color}:{label:string;value:string;status:string;color:string}) { return <View style={[card,{flex:1,minHeight:120,gap:8}]}><Label>{label}</Label><Text style={{color:colors.text,fontSize:29,fontWeight:"700"}}>{value}</Text><View style={{flexDirection:"row",alignItems:"center",gap:6}}><Dot color={color}/><Text style={{color:colors.muted,fontSize:12}}>{status}</Text></View></View>; }
function AlertRow({color,children}:{color:string;children:string}) { return <View style={{minHeight:48,flexDirection:"row",alignItems:"center",gap:10,borderTopWidth:1,borderTopColor:colors.border}}><Dot color={color}/><Text style={{color:colors.secondary,fontSize:13,flex:1}}>{children}</Text><Text style={{color:colors.muted,fontSize:20}}>›</Text></View>; }

export default function Home(){
  return <Screen>
    <Heading title="ONENIE CONTROL" settings/>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
      <View style={{paddingHorizontal:16,height:44,borderRadius:22,borderWidth:1,borderColor:colors.border,backgroundColor:colors.surface,justifyContent:"center"}}><Text style={{color:colors.text,fontSize:14,fontWeight:"500"}}>Periodo de consulta  ▾</Text></View>
      <View style={{alignItems:"flex-end",gap:4}}><Label>XML ACTUALIZADOS AL</Label><Text style={{color:colors.secondary,fontSize:13}}>Sin datos locales</Text></View>
    </View>
    <View style={[card,{flexDirection:"row",alignItems:"center",gap:18}]}>
      <View style={{width:104,height:104,alignItems:"center",justifyContent:"center"}}><Svg width={104} height={104} viewBox="0 0 104 104"><Circle cx={52} cy={52} r={44} fill="none" stroke={colors.border} strokeWidth={9}/><Circle cx={52} cy={52} r={44} fill="none" stroke={colors.accent} strokeWidth={9} strokeLinecap="round" strokeDasharray="0 276.5" transform="rotate(-90 52 52)"/></Svg><Text style={{position:"absolute",color:colors.text,fontSize:22,fontWeight:"700"}}>—</Text></View>
      <View style={{flex:1,gap:10}}><Label>AVANCE DEL PERIODO</Label><Text style={{color:colors.secondary,fontSize:13,lineHeight:19}}>Los indicadores aparecerán al importar información local.</Text><View style={{flexDirection:"row",alignItems:"center",gap:8}}><Dot color={colors.pending}/><Text style={{color:colors.muted,fontSize:12}}>Cierre mensual configurable</Text></View></View>
    </View>
    <View style={{flexDirection:"row",gap:12}}><Metric label="PENDIENTE DE REGISTRO CONTABLE" value="—" status="Sin datos" color={colors.pending}/><Metric label="PENDIENTES PARA PROCESAR A PAGO" value="—" status="Sin datos" color={colors.pending}/></View>
    <View style={{flexDirection:"row",gap:12}}><Metric label="PAGADAS" value="—" status="Sin datos" color={colors.success}/><Metric label="CON XML" value="—" status="Sin datos" color={colors.pending}/></View>
    <View style={[card,{paddingHorizontal:12,paddingBottom:8,gap:4}]}><View style={{height:34,flexDirection:"row",alignItems:"center",justifyContent:"space-between",paddingHorizontal:8}}><Label>REQUIERE ATENCIÓN</Label><Text style={{color:colors.muted,fontSize:12}}>Sin alertas locales</Text></View><AlertRow color={colors.pending}>Importa archivos para consultar alertas</AlertRow></View>
    <Text style={{color:colors.muted,fontSize:11,textAlign:"center"}}>La información se administra localmente en el dispositivo.</Text>
  </Screen>;
}
