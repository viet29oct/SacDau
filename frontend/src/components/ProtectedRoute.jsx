import { useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Mascot from './mascot/Mascot';
import Card from './ui/Card';

export default function ProtectedRoute({ allowedRoles }) {
  const { user, loading, authError, checkSession, loggedOut } = useAuth();
  const location = useLocation();
  const [checking, setChecking] = useState(false);

  async function handleRetry() {
    setChecking(true);
    await checkSession();
    setChecking(false);
  }

  if (loading) {
    return (
      <p className="loading" role="status">
        Đang tải…
      </p>
    );
  }

  // Chưa hỏi được server thì chưa biết có đăng nhập không, đừng đẩy sang /login
  if (!user && authError) {
    return (
      <div className="app-stack">
        <Card className="app-head">
          <Mascot pose="oops" className="-ml-4" />
          <h1 className="app-title">Không tải được dữ liệu</h1>
          <p className="form-error" role="alert">
            {authError.message}
          </p>
          <div>
            <button type="button" className="btn btn--primary" disabled={checking} aria-busy={checking || undefined} onClick={handleRetry}>
              Thử lại
            </button>
          </div>
        </Card>
      </div>
    );
  }

  if (!user) {
    if (loggedOut) return <Navigate to="/login" replace />;
    return <Navigate to="/login" state={{ from: location, roles: allowedRoles }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}
