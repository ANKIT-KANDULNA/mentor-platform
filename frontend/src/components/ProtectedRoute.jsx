import React, { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuthStore } from '../store/useAuthStore';
import { Loader2 } from 'lucide-react';

/**
 * Authenticated route guard.
 * Optionally restricts to specific roles.
 */
export default function ProtectedRoute({ children, allowedRoles = [] }) {
  const { accessToken, user, authChecked, checkAuth } = useAuthStore();

  useEffect(() => {
    if (accessToken && !authChecked) {
      checkAuth();
    }
  }, [accessToken, authChecked, checkAuth]);

  if (!accessToken) {
    return <Navigate to="/login" replace />;
  }

  if (!user) {
    return (
      <div style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Loader2 size={32} style={{ animation: 'spin 1s linear infinite', color: 'var(--color-primary)' }} />
      </div>
    );
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    return <Navigate to="/dashboard" replace />;
  }

  return children;
}
