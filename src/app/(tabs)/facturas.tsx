import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Screen } from "../../components/Screen";
import { Heading } from "../../components/Heading";
import { colors } from "../../theme/tokens";

const segments=["Mías","Otras áreas","Por clasificar"];
const filters=["Todas","Para enviar a pago","Esperando pago","Sin póliza","Sin XML","Canceladas"];
export default function Facturas(){
  const [segment,setSegment]=useState("Mías");const [filter,setFilter]=useState("Todas");
  return <Screen><Heading title="Facturas"/>
    <View style={{flexDirection:"row",padding:4,borderRadius:14,backgroundColor:colors.surface,gap:4}}>{segments.map(item=><Pressable key={item} onPress={()=>setSegment(item)} style={{flex:1,minHeight:44,alignItems:"center",justifyContent:"center",borderRadius:11,backgroundColor:segment===item?colors.surfaceAlt:"transparent"}}><Text style={{color:segment===item?colors.accent:colors.muted,fontSize:12,fontWeight:segment===item?"600":"500"}}>{item} · —</Text></Pressable>)}</View>
    <View style={{flexDirection:"row",gap:8,alignItems:"center"}}><View style={{flex:1,height:48,paddingHorizontal:14,borderRadius:16,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.border,flexDirection:"row",alignItems:"center",gap:8}}><Text style={{color:colors.muted,fontSize:18}}>⌕</Text><TextInput placeholder="Buscar proveedor, concepto, UUID…" placeholderTextColor={colors.muted} style={{flex:1,color:colors.text,fontSize:13}}/></View><Pressable accessibilityRole="button" accessibilityLabel="Filtros" style={{width:48,height:48,alignItems:"center",justifyContent:"center",borderRadius:14,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.border}}><Text style={{color:colors.secondary,fontSize:20}}>☷</Text></Pressable></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}}>{filters.map(item=><Pressable key={item} onPress={()=>setFilter(item)} style={{height:38,paddingHorizontal:14,justifyContent:"center",borderRadius:19,borderWidth:1,borderColor:filter===item?colors.accent:colors.border,backgroundColor:filter===item?colors.surfaceAlt:colors.surface}}><Text style={{color:filter===item?colors.accent:colors.secondary,fontSize:12}}>{item}</Text></Pressable>)}</ScrollView>
    <View style={{flexDirection:"row",justifyContent:"space-between",alignItems:"center",paddingVertical:4}}><Text style={{color:colors.secondary,fontSize:13}}>— facturas · periodo local</Text><Text style={{color:colors.muted,fontSize:12}}>Orden: recientes ▾</Text></View>
    <View style={{minHeight:190,borderRadius:18,borderWidth:1,borderColor:colors.border,backgroundColor:colors.surface,alignItems:"center",justifyContent:"center",padding:22,gap:10}}><Text style={{fontSize:24,color:colors.muted}}>▤</Text><Text style={{color:colors.text,fontSize:15,fontWeight:"600"}}>Sin facturas locales</Text><Text style={{color:colors.muted,fontSize:13,textAlign:"center",lineHeight:19}}>La lista se llenará al importar los archivos del periodo. Podrás consultar estos datos sin conexión.</Text></View>
  </Screen>;
}
