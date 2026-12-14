// Desktop/web: browser storage (the desktop shell keeps its own profile per user).
export async function getSecret(k: string): Promise<string | null> {
  try { return localStorage.getItem(k); } catch { return null; }
}
export async function setSecret(k: string, v: string): Promise<void> {
  try { localStorage.setItem(k, v); } catch { /* storage blocked: settings last for this session only */ }
}
