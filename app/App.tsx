import React, { useEffect, useLayoutEffect } from 'react';
import { Platform, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import { IBMPlexMono_400Regular, IBMPlexMono_500Medium, IBMPlexMono_600SemiBold } from '@expo-google-fonts/ibm-plex-mono';
import { IBMPlexSerif_700Bold } from '@expo-google-fonts/ibm-plex-serif';
import { SpaceGrotesk_400Regular, SpaceGrotesk_500Medium, SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk';
import { Silkscreen_400Regular } from '@expo-google-fonts/silkscreen';
import { useTheme } from './src/ui';
import { autoStartDongle } from './src/dongle';
import { Hud } from './src/hud';
import { RootGuard } from './src/pageguard';
import { getTheme, useThemeVersion } from './src/theme/store';
import { Flare } from './src/theme/backdrop';
import { applyFont } from './src/theme/fonts';
import { startMotionGate } from './src/rites/motion';
import { RitesSampler, SAMPLER } from './src/rites/sampler';

export default function App() {
  useThemeVersion(); // a new theme re-renders everything (nothing below is memoised)
  const t = useTheme();
  const [fontsLoaded] = useFonts({
    PlexMono: IBMPlexMono_400Regular, PlexMonoMedium: IBMPlexMono_500Medium,
    PlexMonoSemiBold: IBMPlexMono_600SemiBold, PlexSerifBold: IBMPlexSerif_700Bold,
    SpaceGrotesk: SpaceGrotesk_400Regular, SpaceGroteskMedium: SpaceGrotesk_500Medium, SpaceGroteskBold: SpaceGrotesk_700Bold,
    Silkscreen: Silkscreen_400Regular,
    UmbravoxPixel: require('./assets/fonts/UmbravoxPixel.ttf'), // UMBRAVOX's pixel font and runes (tools/make-pixel-font.py)
  });
  // The theme's font, put in place once Rune's own have loaded (so its rules come after theirs).
  const font = getTheme().font;
  const fontKey = font ? `${font.kind}:${font.name ?? ''}:${font.data?.length ?? 0}` : 'stock';
  useLayoutEffect(() => { if (fontsLoaded) applyFont(getTheme().font); }, [fontsLoaded, fontKey]);

  useEffect(() => { startMotionGate(); }, []); // the rites' stylesheet and the pause gate (web)
  useEffect(() => { autoStartDongle(); }, []); // desktop: reopen last GPS dongle

  // Desktop: thin dark scrollbars instead of Chromium's white ones (lime while dragged/hovered).
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.getElementById('rune-scrollbars')?.remove();
    const el = document.createElement('style');
    el.id = 'rune-scrollbars';
    el.textContent = `* { scrollbar-width: thin; scrollbar-color: ${t.mute} transparent; }
::-webkit-scrollbar { width: 6px; height: 6px; } ::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: ${t.mute}; } ::-webkit-scrollbar-thumb:hover { background: ${t.acc}; }`;
    document.head.appendChild(el);
  }, [t.mute, t.acc]);

  if (!fontsLoaded) return <View style={{ flex: 1, backgroundColor: t.bg }} />;
  if (SAMPLER) return <RitesSampler />; // dev: ?rites=1

  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={['top', 'left', 'right', 'bottom']}>
        <StatusBar style="light" />
        <RootGuard><Hud /></RootGuard>
        <Flare />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
