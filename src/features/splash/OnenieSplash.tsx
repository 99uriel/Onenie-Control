import React, { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { colors } from "../../theme/tokens";

const AP = Animated.createAnimatedComponent(Path);
const one = "M 23.3 62.3 L 47.1 23.3 L 82.5 23.3 L 82.5 104.8 L 56.8 151 L 56.3 62.3 Z";
const w = "M 60.7 176.3 L 93.3 176.3 L 134.5 108.1 L 175.2 175.7 L 236.9 70.6 L 256.7 85 L 253.4 23.3 L 196.1 42.7 L 215.3 54.6 L 175.2 120.2 L 134.5 52.6 Z";
const W_LENGTH = 782.25;

export function OnenieSplash({ onFinish }: { onFinish: () => void }) {
  const [oneX] = useState(() => new Animated.Value(-26));
  const [oneOpacityAnim] = useState(() => new Animated.Value(0));
  const [wDraw] = useState(() => new Animated.Value(W_LENGTH));
  const [wY] = useState(() => new Animated.Value(10));
  const [titleY] = useState(() => new Animated.Value(12));
  const [titleOpacity] = useState(() => new Animated.Value(0));
  const [taglineY] = useState(() => new Animated.Value(8));
  const [taglineOpacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const delayed = (delay:number, animation:Animated.CompositeAnimation) => Animated.sequence([Animated.delay(delay),animation]);
    const animations = Animated.parallel([
      delayed(100,Animated.parallel([Animated.timing(oneX,{toValue:0,duration:800,easing:Easing.out(Easing.cubic),useNativeDriver:true}),Animated.timing(oneOpacityAnim,{toValue:1,duration:800,useNativeDriver:true})])),
      delayed(550,Animated.parallel([Animated.timing(wDraw,{toValue:0,duration:1050,easing:Easing.out(Easing.cubic),useNativeDriver:false}),Animated.timing(wY,{toValue:0,duration:1050,easing:Easing.out(Easing.cubic),useNativeDriver:true})])),
      delayed(1500,Animated.parallel([Animated.timing(titleY,{toValue:0,duration:700,useNativeDriver:true}),Animated.timing(titleOpacity,{toValue:1,duration:700,useNativeDriver:true})])),
      delayed(1800,Animated.parallel([Animated.timing(taglineY,{toValue:0,duration:700,useNativeDriver:true}),Animated.timing(taglineOpacity,{toValue:1,duration:700,useNativeDriver:true})]))
    ]);
    animations.start(({finished})=>{if(finished)onFinish();});
    return () => animations.stop();
  }, [onFinish, oneX, oneOpacityAnim, wDraw, wY, titleY, titleOpacity, taglineY, taglineOpacity]);

  return <View style={styles.root}>
    <View style={styles.mark}>
      <Animated.View style={[styles.markLayer,{opacity:oneOpacityAnim,transform:[{translateX:oneX}]}]}><Svg width="100%" height="100%" viewBox="0 0 280 200"><AP d={one} fill="none" stroke={colors.text} strokeWidth={5} strokeLinejoin="miter" /></Svg></Animated.View>
      <Animated.View style={[styles.markLayer,{transform:[{translateY:wY}]}]}><Svg width="100%" height="100%" viewBox="0 0 280 200"><AP d={w} fill="none" stroke={colors.text} strokeWidth={5} strokeLinejoin="miter" strokeDasharray={W_LENGTH} strokeDashoffset={wDraw} /></Svg></Animated.View>
    </View>
    <Animated.View style={{ transform: [{ translateY: titleY }], opacity: titleOpacity, flexDirection: "row", marginTop: 20 }}><Text style={styles.onenie}>ONENIE </Text><Text style={styles.control}>CONTROL</Text></Animated.View>
    <Animated.Text style={[styles.tagline,{transform:[{translateY:taglineY}],opacity:taglineOpacity}]}>ACCOUNTING · DOCUMENTS · CONTROL</Animated.Text>
  </View>;
}
const styles=StyleSheet.create({root:{flex:1,backgroundColor:colors.background,alignItems:"center",justifyContent:"center"},mark:{width:220,height:157,position:"relative"},markLayer:{position:"absolute",width:"100%",height:"100%",left:0,top:0},onenie:{fontFamily:"Montserrat_700Bold",color:"white",fontSize:32,letterSpacing:1.92},control:{fontFamily:"Montserrat_300Light",color:"white",fontSize:32,letterSpacing:1.92},tagline:{color:colors.muted,fontSize:12,letterSpacing:2.16,marginTop:8}});
