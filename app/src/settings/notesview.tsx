// Release notes drawn formatted in the Updates tab (parsed by ./notes: no HTML, web links only).
import React from 'react';
import { Linking, Text, View } from 'react-native';
import { Body, Heading, Rule } from '../hudkit';
import { MONO_BOLD, useTheme } from '../ui';
import { Block, inline, parseNotes, Span } from './notes';

function Spans({ spans }: { spans: Span[] }) {
  const t = useTheme();
  return (
    <>
      {spans.map((sp, i) => {
        if (sp.k === 'b') return <Text key={i} style={{ fontFamily: MONO_BOLD, color: t.fg }}><Spans spans={inline(sp.s)} /></Text>;
        if (sp.k === 'i') return <Text key={i} style={{ fontStyle: 'italic', color: t.acc2 }}><Spans spans={inline(sp.s)} /></Text>;
        if (sp.k === 'code') return <Text key={i} style={{ backgroundColor: t.chip, color: t.fg }}>{` ${sp.s} `}</Text>;
        if (sp.k === 'link') return <Text key={i} style={{ color: t.acc, textDecorationLine: 'underline' }} accessibilityRole="link" onPress={() => Linking.openURL(sp.href)}>{sp.s}</Text>;
        return <React.Fragment key={i}>{sp.s}</React.Fragment>;
      })}
    </>
  );
}

function NoteBlock({ b }: { b: Block }) {
  const t = useTheme();
  switch (b.k) {
    case 'h':
      return b.level <= 2
        ? <View style={{ marginTop: 6 }}><Heading><Spans spans={b.spans} /></Heading></View>
        : <Body style={{ fontFamily: MONO_BOLD, marginTop: 4 }}><Spans spans={b.spans} /></Body>;
    case 'p': return <Body small><Spans spans={b.spans} /></Body>;
    case 'li':
      return (
        <View style={{ flexDirection: 'row', gap: 8, paddingLeft: 4 + b.depth * 16 }}>
          <Body small style={{ color: t.acc }}>{b.n != null ? `${b.n}.` : '›'}</Body>
          <Body small style={{ flex: 1 }}><Spans spans={b.spans} /></Body>
        </View>
      );
    case 'quote':
      return (
        <View style={{ borderLeftWidth: 3, borderLeftColor: t.acc2, paddingLeft: 10, gap: 4 }}>
          {b.blocks.map((x, i) => <NoteBlock key={i} b={x} />)}
        </View>
      );
    case 'table':
      return (
        <View style={{ borderWidth: 1, borderColor: t.line }}>
          {[b.head, ...b.rows].map((row, r) => (
            <View key={r} style={{ flexDirection: 'row', borderTopWidth: r ? 1 : 0, borderColor: t.line, backgroundColor: r ? undefined : t.chip }}>
              {row.map((c, j) => (
                <View key={j} style={{ flex: j ? 2 : 1, padding: 6, borderLeftWidth: j ? 1 : 0, borderColor: t.line }}>
                  <Body small style={r ? undefined : { fontFamily: MONO_BOLD }}><Spans spans={c} /></Body>
                </View>
              ))}
            </View>
          ))}
        </View>
      );
    case 'hr': return <Rule />;
  }
}

/** A release's notes, formatted. */
export function ReleaseNotes({ md }: { md: string }) {
  const blocks = parseNotes(md);
  return <View style={{ gap: 8 }}>{blocks.map((b, i) => <NoteBlock key={i} b={b} />)}</View>;
}
