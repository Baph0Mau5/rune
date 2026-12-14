// A command for the person to type in a terminal, shown so it can be clicked: clicking (or A on
// the D-pad) copies the whole command to the clipboard, to paste into a terminal.
// SetupCommand adds, for Rune's own setup scripts, a button that opens the command in a terminal
// window that shows it and runs it on Enter (desktop/terminal.js).
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Body } from './hudkit';
import { MONO, useTheme } from './ui';

export type SetupName = 'install-adsb' | 'install-wifi' | 'install-lora';
type Desktop = {
  runSetup?(name: SetupName): Promise<{ terminal: string; command: string }>;
  setupCommand?(name: SetupName): Promise<string>;
  copy?(text: string): Promise<boolean>;
};
const desktop = (): Desktop | undefined => (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);
export const canRunSetup = () => !!desktop()?.runSetup;
const clean = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Copy text to the clipboard: through Rune's desktop app, else the browser's clipboard. */
export async function copyText(text: string) {
  const d = desktop();
  if (d?.copy) { await d.copy(text); return; }
  if (typeof navigator !== 'undefined' && navigator.clipboard) { await navigator.clipboard.writeText(text); return; }
  throw new Error('No clipboard here: select the command and copy it');
}

/** A command in a box: click it to copy it. */
export function CopyCommand({ command, after }: { command: string; after?: React.ReactNode }) {
  const t = useTheme();
  const [hover, setHover] = useState(false);
  const [copied, setCopied] = useState<boolean | string>(false);   // true, or why it failed
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try { await copyText(command); setCopied(true); } catch (e) { setCopied(clean(e)); }
    clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(false), 2500);
  };
  return (
    <View style={{ gap: 2, maxWidth: '100%' }}>
      <Pressable onPress={copy} onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
        accessibilityRole="button" accessibilityLabel={`Copy: ${command}`}
        style={({ focused }: any) => [s.box, { borderColor: hover || focused ? t.acc : t.line }]}>
        <Text style={[s.code, { color: t.acc }]}>{command}</Text>
        <Text style={[s.hint, { color: copied === true ? t.acc : typeof copied === 'string' ? t.bad : t.mute }]}>
          {copied === true ? '✓ copied: paste it in a terminal' : typeof copied === 'string' ? copied : '⧉ click to copy'}
        </Text>
      </Pressable>
      {after}
    </View>
  );
}

/** One of Rune's setup scripts: click to copy, or open it in a terminal. command: what to show
 *  until the desktop app has said the exact one (it knows where the scripts are). */
export function SetupCommand({ name, command }: { name: SetupName; command?: string }) {
  const t = useTheme();
  const [exact, setExact] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [hover, setHover] = useState(false);
  useEffect(() => { desktop()?.setupCommand?.(name).then(setExact, () => {}); }, [name]);
  const shown = exact ?? command ?? '';
  const open = async () => {
    setMsg(null);
    try {
      const r = await desktop()!.runSetup!(name);
      setMsg({ ok: true, text: `Opened in ${r.terminal}: press Enter there to run it.` });
    } catch (e: any) { setMsg({ ok: false, text: clean(e) }); }
  };
  if (!shown) return null;
  return (
    <CopyCommand command={shown} after={
      <>
        {canRunSetup() ? (
          <Pressable onPress={open} onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)} accessibilityRole="button" accessibilityLabel={`Open in a terminal: ${shown}`}
            style={({ focused }: any) => [s.open, { borderColor: hover || focused ? t.acc : t.line }]}>
            <Text style={[s.hint, { color: hover ? t.acc : t.fg }]}>▶ open in a terminal</Text>
          </Pressable>
        ) : null}
        {msg ? <Body small bad={!msg.ok} mute={msg.ok}>{msg.text}</Body> : null}
      </>
    } />
  );
}

const s = StyleSheet.create({
  box: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 6, gap: 2, alignSelf: 'flex-start', maxWidth: '100%' },
  open: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3, alignSelf: 'flex-start' },
  code: { fontFamily: MONO, fontSize: 13 },
  hint: { fontFamily: MONO, fontSize: 11 },
});
