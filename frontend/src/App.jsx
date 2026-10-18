import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth'
import AdminLayout from './components/AdminLayout'
import AboutPage from './pages/AboutPage'
import BoardPage from './pages/BoardPage'
import DashboardPage from './pages/DashboardPage'
import DepartmentsPage from './pages/DepartmentsPage'
import DisplaysPage from './pages/DisplaysPage'
import FlowPage from './pages/FlowPage'
import KiosksPage from './pages/KiosksPage'
import KioskPage from './pages/KioskPage'
import LoginPage from './pages/LoginPage'
import ReportsPage from './pages/ReportsPage'
import StaffPage from './pages/StaffPage'
import UsersPage from './pages/UsersPage'

const home = (user) => (user.role === 'admin' ? '/dashboard' : '/staff')

function RequireRole({ role, children }) {
  const { user } = useAuth()
  if (!user) return <Navigate to="/login" replace />
  if (user.role !== role) return <Navigate to={home(user)} replace />
  return children
}

export default function App() {
  const { user } = useAuth()

  return (
    <Routes>
      <Route path="/kiosk" element={<KioskPage />} />
      <Route path="/board" element={<BoardPage />} />
      <Route path="/flow" element={<FlowPage />} />
      <Route path="/login" element={user ? <Navigate to={home(user)} replace /> : <LoginPage />} />
      <Route element={<RequireRole role="admin"><AdminLayout /></RequireRole>}>
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/departments" element={<DepartmentsPage />} />
        <Route path="/displays" element={<DisplaysPage />} />
        <Route path="/kiosks" element={<KiosksPage />} />
        <Route path="/users" element={<UsersPage />} />
        <Route path="/about" element={<AboutPage />} />
      </Route>
      <Route path="/staff" element={<RequireRole role="staff"><StaffPage /></RequireRole>} />
      <Route path="*" element={<Navigate to={user ? home(user) : '/login'} replace />} />
    </Routes>
  )
}
