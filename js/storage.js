const KEY = 'arclab.sessions.v1';
export function readHistory() {
  try {
    const x = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(x)
      ? x.filter((s) => s && typeof s.id === 'string' && Array.isArray(s.shots))
      : [];
  } catch {
    return [];
  }
}
export function writeSession(session) {
  const items = readHistory().filter((s) => s.id !== session.id);
  if (session.shots.length) items.unshift(session);
  localStorage.setItem(KEY, JSON.stringify(items.slice(0, 100)));
}
export function clearHistory() {
  localStorage.removeItem(KEY);
}
export function download(data, name, type = 'application/json') {
  const blob =
    data instanceof Blob
      ? data
      : new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
