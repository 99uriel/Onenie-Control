import { Tabs } from "expo-router";
import { View, ColorValue } from "react-native";
import Svg,{Path,Rect} from "react-native-svg";
import { colors } from "../../theme/tokens";
const labels:Record<string,string>={home:"Inicio",importar:"Importar",facturas:"Facturas",inventario:"Inventario",cierre:"Cierre"};
function Icon({name,color}:{name:string;color:ColorValue}){return <View style={{width:24,height:24}}><Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">{name==="home"?<Path d="M3 11l9-8 9 8v10H3z"/>:name==="facturas"?<><Path d="M14 3H6v18h12V7z"/><Path d="M14 3v4h4M9 13h6M9 17h6"/></>:name==="importar"?<><Path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></>:name==="inventario"?<><Path d="m3 7 9-4 9 4-9 4-9-4Z"/><Path d="M3 7v10l9 4 9-4V7M12 11v10"/></>:<><Rect x={4} y={4} width={16} height={16} rx={3}/><Path d="M8 12l3 3 5-6"/></>}</Svg></View>}
export default function TabLayout(){return <Tabs initialRouteName="home" screenOptions={({route})=>({headerShown:false,tabBarActiveTintColor:colors.accent,tabBarInactiveTintColor:colors.muted,tabBarStyle:{height:76,backgroundColor:colors.tabBar,borderTopColor:colors.border,paddingTop:8,paddingBottom:8},tabBarLabel:labels[route.name],tabBarLabelStyle:{fontSize:10.5},tabBarIcon:({color})=><Icon name={route.name} color={color}/ >})}>
  <Tabs.Screen name="home" />
  <Tabs.Screen name="importar" />
  <Tabs.Screen name="facturas" />
  <Tabs.Screen name="inventario" />
  <Tabs.Screen name="cierre" />
</Tabs>}
