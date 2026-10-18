import { createContext, useContext, useState } from 'react'
import api, { session } from './api'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => session.user)

  const login = async (username, password, remember) => {
    const { data } = await api.post('/login', { username, password, remember })
    session.save(data.token, data.user, remember)
    setUser(data.user)
    return data.user
  }

  const logout = async () => {
    try { await api.post('/logout') } catch { /* token may already be gone */ }
    session.clear()
    setUser(null)
  }

  return <AuthContext.Provider value={{ user, login, logout }}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)
