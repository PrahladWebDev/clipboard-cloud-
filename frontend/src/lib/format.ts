export function timeAgo(ts: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s} sec ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} hr ago`;
  const days = Math.floor(s / 86_400);
  return `${days} day${days > 1 ? 's' : ''} ago`;
}

/** Time until something ends, e.g. "6 days", "23 hr 10 min", "4:09". */
export function timeLeft(until: number, now = Date.now()): string {
  const s = Math.max(0, Math.ceil((until - now) / 1000));
  if (s >= 2 * 86_400) return `${Math.floor(s / 86_400)} days`;
  if (s >= 3600) return `${Math.floor(s / 3600)} hr ${Math.floor((s % 3600) / 60)} min`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1000 && unit < 2) { value /= 1024; unit++; }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

const URL_PATTERN = /^(https?:\/\/|www\.)\S+$/i;
export const kindOf = (text: string): 'url' | 'text' => (URL_PATTERN.test(text.trim()) ? 'url' : 'text');
export const hrefOf = (link: string) => (/^https?:\/\//i.test(link.trim()) ? link.trim() : `https://${link.trim()}`);

/** Whether text looks like source code, which is shown with colours. */
export function looksLikeCode(text: string): boolean {
  if (text.length < 40 && !text.includes('\n')) return false;
  const signals = [
    /[{};]\s*$/m,
    /^[\t ]{2,}\S/m,
    /\b(function|const|let|var|import|export|class|def|public|private|static|return|#include|package\s)\b|=>/,
    /^\s*(if|for|while|switch)\s*\(/m,
    /<\/?[a-zA-Z][^>]*>/,
  ];
  return signals.filter((r) => r.test(text)).length >= 2;
}
