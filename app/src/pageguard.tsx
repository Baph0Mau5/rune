// A page that throws while drawing shows the error in its own place instead of blanking all of Rune
// (React drops the whole tree on an uncaught render error, which looked like a black, frozen screen).
// The menus and keys keep working; going to another page (a new key) tries again.
import React from 'react';
import { Text, View } from 'react-native';
import { MONO, MONO_MED, useTheme } from './ui';

const said = (e: any) => (e && (e.stack || e.message)) || String(e);

export class PageGuard extends React.Component<{ children: React.ReactNode; quiet?: boolean }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: React.ErrorInfo) { console.error('Rune page error:', said(error), info?.componentStack || ''); }
  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    // An overlay (toasts, the level-up) just goes away: the page under it keeps running.
    if (this.props.quiet) return null;
    return (
      <View style={{ padding: 14, gap: 6, borderWidth: 1, borderColor: '#ff246e', margin: 4 }}>
        <Text style={{ fontFamily: MONO_MED, fontSize: 11, letterSpacing: 2, color: '#ff246e' }}>THIS PAGE HIT AN ERROR</Text>
        <Text style={{ fontFamily: MONO, fontSize: 12, color: '#E9E7EF' }}>{String(e.message || e)}</Text>
        <Text style={{ fontFamily: MONO, fontSize: 11, color: '#8C8A96' }}>The rest of Rune still works: pick another page and come back to try again.</Text>
      </View>
    );
  }
}

// Around the whole HUD: anything outside a page (the top bar, side menus, overlays) that throws
// would otherwise leave Rune black until it is restarted. This logs it, shows a line for a moment,
// then draws the HUD again. The capture, track and runs live outside React and keep going.
export class RootGuard extends React.Component<{ children: React.ReactNode }, { error: Error | null; n: number }> {
  state = { error: null as Error | null, n: 0 };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private recent: number[] = [];
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Rune screen error:', said(error), info?.componentStack || '');
    const now = Date.now();
    this.recent = this.recent.filter((t) => now - t < 60000).concat(now);
    // Throwing again straight away: wait longer so it doesn't spin.
    const wait = this.recent.length > 3 ? 15000 : 1500;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.setState((s) => ({ error: null, n: s.n + 1 })), wait);
  }
  componentWillUnmount() { if (this.timer) clearTimeout(this.timer); }
  render() {
    const e = this.state.error;
    if (!e) return <React.Fragment key={this.state.n}>{this.props.children}</React.Fragment>;
    return (
      <View style={{ flex: 1, padding: 18, gap: 6, backgroundColor: useTheme().bg, justifyContent: 'center' }}>
        <Text style={{ fontFamily: MONO_MED, fontSize: 11, letterSpacing: 2, color: '#ff246e' }}>RUNE HIT AN ERROR, REDRAWING</Text>
        <Text style={{ fontFamily: MONO, fontSize: 12, color: '#E9E7EF' }}>{String(e.message || e)}</Text>
        <Text style={{ fontFamily: MONO, fontSize: 11, color: '#8C8A96' }}>Capture keeps running. The screen comes back in a moment.</Text>
      </View>
    );
  }
}
