// SIGINT > Sources: which group a source label (desktop/osint.js) is counted under.
export function sourceGroup(label: string): string {
  if (label.split(' ')[0] === 'master') return 'Master log';
  if (label.startsWith('Rune drive')) return 'Rune drive logs';
  if (label.startsWith('Sub-GHz')) return 'Sub-GHz logs';
  if (label.startsWith('track ')) return 'Tracks (routes)';
  if (label.startsWith('ADS-B')) return 'ADS-B log';
  if (label.startsWith('LoRa')) return 'LoRa nodes';
  if (label.startsWith('UMBRAVOX track ')) return 'UMBRAVOX tracks (routes)';
  if (label.startsWith('UMBRAVOX ')) return 'UMBRAVOX handheld logs';
  if (label.startsWith('cells ')) return 'Cell logs';
  return 'Other';
}
