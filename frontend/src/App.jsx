import { useEffect } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import PageErrorBoundary from './components/PageErrorBoundary';
import ProtectedRoute from './components/ProtectedRoute';
import LandingPage from './pages/LandingPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import DriverDashboardPage from './pages/DriverDashboardPage';
import StationDashboardPage from './pages/StationDashboardPage';
import StationsPage from './pages/StationsPage';
import ReportsPage from './pages/ReportsPage';
import InfoPlaceholderPage from './pages/InfoPlaceholderPage';
import NotFoundPage from './pages/NotFoundPage';
import PaymentResultPage from './pages/PaymentResultPage';
import AdminUsersPage from './pages/AdminUsersPage';
import AdminStationsPage from './pages/AdminStationsPage';
import ChargeCodePage from './pages/ChargeCodePage';
import ChargePage from './pages/ChargePage';
import WalletPage from './pages/WalletPage';
import SessionHistoryPage from './pages/SessionHistoryPage';
import AccountPage from './pages/AccountPage';
import { useAuth } from './context/AuthContext';
import { pageTitle } from './utils/pageTitle';

const HOME_TITLE = document.title;

export default function App() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const title = pageTitle(pathname, user?.role) ?? HOME_TITLE;

  useEffect(() => {
    document.title = title;
  }, [title]);

  return (
    <PageErrorBoundary standalone resetKey={pathname}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/gioi-thieu" element={<InfoPlaceholderPage title="Giới thiệu" />} />
        <Route path="/tin-tuc" element={<InfoPlaceholderPage title="Tin tức" />} />
        <Route path="/ho-tro" element={<InfoPlaceholderPage title="Hỗ trợ" />} />
        <Route path="/payment-result" element={<PaymentResultPage />} />

        <Route element={<Layout />}>
          <Route element={<ProtectedRoute allowedRoles={['driver']} />}>
            <Route path="/driver-dashboard" element={<DriverDashboardPage />} />
            <Route path="/sac" element={<ChargeCodePage />} />
            <Route path="/sac/:code" element={<ChargePage />} />
            <Route path="/vi" element={<WalletPage />} />
            <Route path="/lich-su" element={<SessionHistoryPage />} />
          </Route>
          <Route element={<ProtectedRoute allowedRoles={['owner', 'admin']} />}>
            <Route path="/station-dashboard" element={<StationDashboardPage />} />
          </Route>
          <Route element={<ProtectedRoute allowedRoles={['admin']} />}>
            <Route path="/admin/users" element={<AdminUsersPage />} />
            <Route path="/admin/stations" element={<AdminStationsPage />} />
          </Route>
          <Route element={<ProtectedRoute />}>
            <Route path="/stations" element={<StationsPage />} />
            <Route path="/tai-khoan" element={<AccountPage />} />
          </Route>
          <Route element={<ProtectedRoute allowedRoles={['owner', 'admin']} />}>
            <Route path="/reports" element={<ReportsPage />} />
          </Route>
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </PageErrorBoundary>
  );
}
