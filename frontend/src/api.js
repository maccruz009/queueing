import axios from 'axios'

const TOKEN = 'mmg-token'
const USER = 'mmg-user'

// Token lives in localStorage when "Keep me signed in" is ticked, otherwise sessionStorage.
export const session = {
  get token() { return localStorage.getItem(TOKEN) || sessionStorage.getItem(TOKEN) },
  get user() {
    const raw = localStorage.getItem(USER) || sessionStorage.getItem(USER)
    return raw ? JSON.parse(raw) : null
  },
  save(token, user, remember) {
    this.clear()
    const store = remember ? localStorage : sessionStorage
    store.setItem(TOKEN, token)
    store.setItem(USER, JSON.stringify(user))
  },
  clear() {
    for (const s of [localStorage, sessionStorage]) { s.removeItem(TOKEN); s.removeItem(USER) }
  },
}

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || `${window.location.protocol}//${window.location.hostname}:8023/api`,
  headers: { Accept: 'application/json' },
})

// TV board calls (/device/*) use their own display token. A 401 there means the display was
// removed, which the board handles itself; it must not log out an admin signed in on the same PC.
const isDeviceCall = (config) => /^\/?device\//.test(config?.url || '')

api.interceptors.request.use((config) => {
  const token = session.token
  if (token && !isDeviceCall(config)) config.headers.Authorization = `Bearer ${token}`
  return config
})

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && session.token && !isDeviceCall(err.config)) {
      session.clear()
      window.location.href = '/login'
    }
    return Promise.reject(err)
  },
)

/** First human-readable message from a Laravel error response. */
export function errorMessage(err, fallback = 'Something went wrong. Please try again.') {
  const data = err?.response?.data
  const first = data?.errors && Object.values(data.errors)[0]?.[0]
  if (first) return first
  if (data?.message) return data.message
  if (!err?.response) return 'Cannot reach the server. Check your connection.'
  return fallback
}

export default api
