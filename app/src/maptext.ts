// Map tooltips as plain text. Leaflet treats a string tooltip as HTML, and these show names heard
// over the air (Wi-Fi networks, Bluetooth devices, LoRa nodes): a network named
// <img src=x onerror=...> would run inside Rune. Always pass tooltips through here: an element
// whose text is set as text, so nothing in a name is ever read as HTML.
export function textTip(s: string): HTMLElement {
  const el = document.createElement('span');
  el.textContent = s;
  return el;
}
