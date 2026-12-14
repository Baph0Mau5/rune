import React, { useEffect } from 'react';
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

export default function App() {
  const t = useTheme();
  const [fontsLoaded] = useFonts({
    PlexMono: IBMPlexMono_400Regular, PlexMonoMedium: IBMPlexMono_500Medium,
    PlexMonoSemiBold: IBMPlexMono_600SemiBold, PlexSerifBold: IBMPlexSerif_700Bold,
    SpaceGrotesk: SpaceGrotesk_400Regular, SpaceGroteskMedium: SpaceGrotesk_500Medium, SpaceGroteskBold: SpaceGrotesk_700Bold,
    Silkscreen: Silkscreen_400Regular,
  });

  useEffect(() => { autoStartDongle(); }, []); // desktop: reopen last GPS dongle

  // Desktop: thin dark scrollbars instead of Chromium's white ones (lime while dragged/hovered).
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined' || document.getElementById('rune-scrollbars')) return;
    const el = document.createElement('style');
    el.id = 'rune-scrollbars';
    el.textContent = `* { scrollbar-width: thin; scrollbar-color: ${t.mute} transparent; }
::-webkit-scrollbar { width: 6px; height: 6px; } ::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: ${t.mute}; } ::-webkit-scrollbar-thumb:hover { background: ${t.acc}; }`;
    document.head.appendChild(el);
  }, []);

  if (!fontsLoaded) return <View style={{ flex: 1, backgroundColor: t.bg }} />;

  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={['top', 'left', 'right', 'bottom']}>
        <StatusBar style="light" />
        <RootGuard><Hud /></RootGuard>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
