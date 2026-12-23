import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function ProtectedRoute({ allowedRoles }) {
  const { user, loading, loggedOut } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <p className="loading" role="status">
        Đang tải…
      </p>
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
