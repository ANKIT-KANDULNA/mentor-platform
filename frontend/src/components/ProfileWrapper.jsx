import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/useAuthStore';
import MentorOnboarding from '../pages/MentorOnboarding';
import StudentProfile from '../pages/StudentProfile';

/**
 * Role-aware profile wrapper.
 * Routes to appropriate profile component based on user role.
 * /onboarding → always goes to MentorOnboarding (mentor onboarding flow)
 * /profile → routes to MentorOnboarding for mentors, StudentProfile for students
 */
export default function ProfileWrapper({ isOnboarding = false }) {
  const { user } = useAuthStore();
  const navigate = useNavigate();

  // If onboarding route, always show mentor onboarding
  if (isOnboarding) {
    return <MentorOnboarding isOnboarding={true} />;
  }

  // For /profile route, route based on role
  if (!user) {
    // Should not happen due to ProtectedRoute, but handle gracefully
    navigate('/login');
    return null;
  }

  if (user.role === 'MENTOR') {
    return <MentorOnboarding isOnboarding={false} />;
  }

  if (user.role === 'STUDENT') {
    return <StudentProfile />;
  }

  // ADMIN role - redirect to dashboard (no profile management defined)
  navigate('/dashboard');
  return null;
}
