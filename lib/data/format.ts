// Date formatting in the same style as the Notion status comments ("28 Nov 2026, 08:05").

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function parts(iso: string) {
  const [date, time = ""] = iso.split("T")
  const [y, m, d] = date.split("-").map(Number)
  return { y, m, d, hm: time.slice(0, 5) }
}

/** "28 Nov" (or "28 Nov 2025" when the year differs from the reference year). */
export function formatDay(isoDate: string, referenceYear?: number): string {
  const { y, m, d } = parts(isoDate)
  const base = `${d} ${MONTHS[m - 1]}`
  return referenceYear !== undefined && y !== referenceYear ? `${base} ${y}` : base
}

/** "28 Nov 2026, 08:05", or "28 Nov 2026" for a date without a time. */
export function formatDateTime(isoDateTime: string): string {
  const { y, m, d, hm } = parts(isoDateTime)
  const day = `${d} ${MONTHS[m - 1]} ${y}`
  return hm ? `${day}, ${hm}` : day
}

/** "Status: todo → in progress · 28 Nov 2026, 08:05" */
export function statusCommentText(from: string, to: string, isoDateTime: string): string {
  return `Status: ${from} → ${to} · ${formatDateTime(isoDateTime)}`
}

/** Tracked time as Notion's Time spent shows it: "45 min", "2 h", "2 h 10 min". */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

/** "today", "tomorrow", "in 3 days", "yesterday", "3 days ago". */
export function relativeDay(isoDate: string, today: string): string {
  const a = parts(isoDate)
  const b = parts(today)
  const diff = Math.round((Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(b.y, b.m - 1, b.d)) / 86_400_000)
  if (diff === 0) return "today"
  if (diff === 1) return "tomorrow"
  if (diff === -1) return "yesterday"
  return diff > 0 ? `in ${diff} days` : `${-diff} days ago`
}

/** "just now", "1 min ago", "5 min ago", "2 h ago". */
export function relativeTime(fromMs: number, nowMs: number): string {
  const minutes = Math.floor((nowMs - fromMs) / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.floor(minutes / 60)} h ago`
}

/** Local date-time as YYYY-MM-DDTHH:MM:SS (no time zone), the shape of every date-time in lib/data/types.ts. */
export function toLocalISO(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** "18:06" when `ms` is on the same local day as `nowMs`, otherwise "29 Nov 2026, 18:06". */
export function timeOrDateTime(ms: number, nowMs: number): string {
  const at = toLocalISO(new Date(ms))
  return at.slice(0, 10) === toLocalISO(new Date(nowMs)).slice(0, 10) ? at.slice(11, 16) : formatDateTime(at)
}
