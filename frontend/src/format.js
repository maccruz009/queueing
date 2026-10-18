export const initials = (name) => name.split(' ').filter(Boolean).map((x) => x[0]).slice(0, 2).join('').toUpperCase()

export const longDate = (d = new Date()) =>
  d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })

export const timeOf = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

/** "Today, 7:02 AM" · "Yesterday, 5:40 PM" · "Sep 24, 4:12 PM" · "Never" */
export function lastLogin(iso) {
  if (!iso) return 'Never'
  const d = new Date(iso)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const day = new Date(d); day.setHours(0, 0, 0, 0)
  const diff = Math.round((today - day) / 86400000)
  const prefix = diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return `${prefix}, ${timeOf(d)}`
}

/** Server sends "YYYY-MM-DD HH:MM:SS" in hospital local time. */
export const parseLocal = (s) => (s ? new Date(s.replace(' ', 'T')) : null)

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
