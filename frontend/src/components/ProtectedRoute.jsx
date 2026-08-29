import React, { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuthStore } from '../store/useAuthStore';

/**
 * Authenticated route guard.
 * Optionally restricts to specific roles.
 */
export default function ProtectedRoute({ children, allowedRoles = [] }) {
  const { accessToken, user, checkAuth } = useAuthStore();

  useEffect(() => {
    if (accessToken && !user) {
      checkAuth();
    }
  }, [accessToken, user, checkAuth]);

  if (!accessToken) {
    return <Navigate to="/login" replace />;
  }

  // If roles are specified, check user role
  if (allowedRoles.length > 0 && user) {
    if (!allowedRoles.includes(user.role)) {
      return <Navigate to="/dashboard" replace />;
    }
  }

  return children;
}
