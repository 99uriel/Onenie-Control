import { Text, View, Pressable, StyleSheet } from "react-native";
import { router } from "expo-router";
import { colors } from "../theme/tokens";
export function Heading({title,settings=false}:{title:string;settings?:boolean}){return <View style={s.row}><Text style={s.title}>{title}</Text>{settings&&<Pressable accessibilityRole="button" accessibilityLabel="Configuración" onPress={()=>router.push("/settings")}><Text style={s.gear}>⚙</Text></Pressable>}</View>}
const s=StyleSheet.create({row:{height:48,flexDirection:"row",alignItems:"center",justifyContent:"space-between"},title:{fontSize:24,fontWeight:"700",color:colors.text},gear:{fontSize:22,color:colors.muted,padding:8}});
