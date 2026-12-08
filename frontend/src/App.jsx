import React, { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar';
import ProtectedRoute from './components/ProtectedRoute';
import ProfileWrapper from './components/ProfileWrapper';
import VideoCall from './components/VideoCall';
import Login from './pages/auth/Login';
import Signup from './pages/auth/Signup';
import Dashboard from './pages/Dashboard';
import MentorList from './pages/MentorList';
import MentorProfile from './pages/MentorProfile';
import Session from './pages/Session';
import Chat from './pages/Chat';
import Communities from './pages/Communities';
import { useSocket } from './hooks/useScoket';
import { getSocket } from './socket/socket';

function GlobalCallOverlay() {
  const location = useLocation();
  const socket = useSocket();
  const [incomingCall, setIncomingCall] = useState(null);
  const [activeCall, setActiveCall] = useState(null);

  const pageHandlesCalls =
    location.pathname.startsWith('/sessions') || location.pathname.startsWith('/chat');

  useEffect(() => {
    if (!socket || pageHandlesCalls) {
      setIncomingCall(null);
      return;
    }

    const onIncoming = ({ callId, callerId, callerName, sessionId, callerSocketId }) => {
      setIncomingCall({ callId, callerId, callerName, sessionId, callerSocketId });
    };
    const onCancelled = ({ callId }) => {
      setIncomingCall((prev) => (prev && prev.callId === callId ? null : prev));
    };
    const onEnded = ({ callId }) => {
      setActiveCall((prev) => (prev && prev.callId === callId ? null : prev));
    };

    socket.on('webrtc:incoming-call', onIncoming);
    socket.on('webrtc:incoming-call-cancelled', onCancelled);
    socket.on('webrtc:call-ended', onEnded);

    return () => {
      socket.off('webrtc:incoming-call', onIncoming);
      socket.off('webrtc:incoming-call-cancelled', onCancelled);
      socket.off('webrtc:call-ended', onEnded);
    };
  }, [socket, pageHandlesCalls]);

  if (pageHandlesCalls && !activeCall) return null;

  return (
    <>
      {incomingCall && !activeCall && (
        <div
          style={{
            position: 'fixed',
            top: '80px',
            right: '24px',
            zIndex: 10001,
            background: 'var(--bg-surface)',
            border: '1px solid var(--color-primary)',
            borderRadius: '16px',
            padding: '20px 24px',
            boxShadow: 'var(--shadow-lg)',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            minWidth: '300px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              className="avatar"
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.2rem',
                fontWeight: 700,
              }}
            >
              {incomingCall.callerName?.charAt(0) || '?'}
            </div>
            <div>
              <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.95rem' }}>
                Incoming Call
              </div>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                {incomingCall.callerName} is calling...
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '10px' }}>
            <button
              onClick={() => {
                setActiveCall({
                  session: incomingCall.sessionId ? { id: incomingCall.sessionId } : null,
                  targetUserId: incomingCall.callerId,
                  targetName: incomingCall.callerName,
                  callId: incomingCall.callId,
                  callerSocketId: incomingCall.callerSocketId,
                });
                setIncomingCall(null);
              }}
              className="btn-primary"
              style={{ flex: 1, padding: '8px' }}
            >
              Accept
            </button>
            <button
              onClick={() => {
                getSocket()?.emit('webrtc:call-rejected', { callId: incomingCall.callId });
                setIncomingCall(null);
              }}
              className="btn-secondary"
              style={{ flex: 1, padding: '8px', color: 'var(--status-danger)' }}
            >
              Decline
            </button>
          </div>
        </div>
      )}

      {activeCall && (
        <VideoCall
          session={activeCall.session}
          targetUserId={activeCall.targetUserId}
          targetName={activeCall.targetName}
          isInitiator={false}
          incomingCallId={activeCall.callId}
          onClose={() => setActiveCall(null)}
        />
      )}
    </>
  );
}

/**
 * Main application routing — public auth routes + protected app layout.
 */
export default function App() {
  return (
    <Routes>
      {/* Public Auth Views */}
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />

      {/* Protected Application Views */}
      <Route
        path="/*"
        element={
          <ProtectedRoute>
            <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
              <Navbar />
              <GlobalCallOverlay />
              <main className="main-content" style={{ flex: 1, overflowY: 'auto' }}>
                <Routes>
                  <Route path="/" element={<Navigate to="/dashboard" replace />} />
                  <Route path="/dashboard" element={<Dashboard />} />
                  <Route path="/mentors" element={<MentorList />} />
                  <Route path="/mentors/:id" element={<MentorProfile />} />
                  <Route path="/sessions" element={<Session />} />
                  <Route path="/chat" element={<Chat />} />
                  <Route path="/community" element={<Communities />} />
                  <Route
                    path="/onboarding"
                    element={
                      <ProtectedRoute allowedRoles={['MENTOR']}>
                        <ProfileWrapper isOnboarding={true} />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/profile" element={<ProfileWrapper isOnboarding={false} />} />
                  <Route path="*" element={<Navigate to="/dashboard" replace />} />
                </Routes>
              </main>
            </div>
          </ProtectedRoute>
        }
      />
    </Routes>
  );
}
