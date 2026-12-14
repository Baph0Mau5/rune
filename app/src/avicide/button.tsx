// The AVICIDE button: red, glowing, breathing.
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text } from 'react-native';
import { MONO_BOLD } from '../ui';

export const AVICIDE_RED = '#ff1a3c';

export function AvicideButton({ onPress, count, label = 'AVICIDE' }: { onPress: () => void; count?: number; label?: string }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.sin), useNativeDriver: false }),
      Animated.timing(v, { toValue: 0, duration: 1400, easing: Easing.inOut(Easing.sin), useNativeDriver: false }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [v]);
  const glow = v.interpolate({ inputRange: [0, 1], outputRange: [6, 26] });
  const bg = v.interpolate({ inputRange: [0, 1], outputRange: ['rgba(120,0,18,0.95)', 'rgba(255,26,60,0.95)'] });
  const op = v.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] });
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}${count != null ? `, ${count} cameras` : ''}`}>
      <Animated.View style={[s.btn, { backgroundColor: bg, shadowRadius: glow, shadowOpacity: op }]}>
        <Text style={s.text}>{label}{count != null ? `  ·  ${count}` : ''}</Text>
      </Animated.View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  btn: { borderWidth: 2, borderColor: AVICIDE_RED, paddingHorizontal: 18, paddingVertical: 10, alignItems: 'center', shadowColor: AVICIDE_RED, shadowOffset: { width: 0, height: 0 } },
  text: { fontFamily: MONO_BOLD, fontSize: 15, letterSpacing: 3, color: '#fff' },
});
