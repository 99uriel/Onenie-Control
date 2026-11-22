import { PropsWithChildren } from "react";
import { SafeAreaView, ScrollView, StyleSheet } from "react-native";
import { colors } from "../theme/tokens";
export function Screen({children}:PropsWithChildren){return <SafeAreaView style={s.safe}><ScrollView contentContainerStyle={s.content}>{children}</ScrollView></SafeAreaView>}
const s=StyleSheet.create({safe:{flex:1,backgroundColor:colors.background},content:{paddingHorizontal:16,paddingTop:28,paddingBottom:16,gap:14}});
