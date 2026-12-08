import React, { useState, useEffect, useRef, useCallback } from 'react';
import { getSessions, updateSessionStatus } from '../api/session.api';
import { Calendar, Video, Clock, CheckCircle2, XCircle, AlertCircle, Loader2, ChevronRight, Users, Play, Clock3 } from 'lucide-react';
import { useAuthStore } from '../store/useAuthStore';
import { Link } from 'react-router-dom';
import VideoCall from '../components/VideoCall';
import { getSocket, connectSocket } from '../socket/socket';

export default function Session() {
  const { user } = useAuthStore();
  const isMentor = user?.role === 'MENTOR';
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeCall, setActiveCall] = useState(null);
  const [incomingCall, setIncomingCall] = useState(null);
  const [updatingId, setUpdatingId] = useState(null);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState(user?.role === 'MENTOR' ? 'requests' : 'upcoming');
  const [currentTime, setCurrentTime] = useState(new Date());

  useEffect(() => {
    if (user?.role === 'MENTOR') {
      setActiveTab((prev) => (prev === 'upcoming' ? 'requests' : prev));
    } else if (user?.role === 'STUDENT') {
      setActiveTab((prev) => (prev === 'requests' ? 'upcoming' : prev));
    }
  }, [user?.role]);

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await getSessions();
      setSessions(data.data || []);
    } catch (err) {
      console.error('Failed to fetch sessions:', err.message);
      setError(err.response?.data?.message || 'Failed to load sessions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSessions();
    connectSocket();

    const socket = getSocket();
    
    const handleIncomingCall = ({ callId, callerId, callerName, sessionId, callerSocketId }) => {
      setIncomingCall({ callId, callerId, callerName, sessionId, callerSocketId });
    };

    const handleIncomingCallCancelled = ({ callId }) => {
      setIncomingCall(prev => (prev && prev.callId === callId ? null : prev));
    };

    const handleCallEnded = ({ callId }) => {
      setActiveCall(prev => (prev && prev.callId === callId ? null : prev));
    };

    const handleCallRestore = ({ callId, role, partnerId, partnerSocketId, session }) => {
      console.log('[WebRTC] Restoring call from reload:', callId);
      setActiveCall({
        session,
        targetUserId: partnerId,
        targetName: 'Participant',
        callId,
        callerSocketId: role === 'callee' ? partnerSocketId : null,
        mode: role,
      });
    };

    if (socket) {
      socket.on('webrtc:incoming-call', handleIncomingCall);
      socket.on('webrtc:incoming-call-cancelled', handleIncomingCallCancelled);
      socket.on('webrtc:call-ended', handleCallEnded);
      socket.on('webrtc:call-restore', handleCallRestore);
    }

    return () => {
      const s = getSocket();
      if (s) {
        s.off('webrtc:incoming-call', handleIncomingCall);
        s.off('webrtc:incoming-call-cancelled', handleIncomingCallCancelled);
        s.off('webrtc:call-ended', handleCallEnded);
        s.off('webrtc:call-restore', handleCallRestore);
      }
    };
  }, [fetchSessions]);

  const handleStatusUpdate = async (sessionId, status) => {
    setUpdatingId(sessionId);
    setError('');
    try {
      await updateSessionStatus(sessionId, status);
      await fetchSessions();
    } catch (err) {
      console.error('Failed to update session status:', err.message);
      setError(err.response?.data?.message || 'Failed to update session status');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleJoinCall = (session) => {
    const isMentor = user.role === 'MENTOR';
    const targetUser = isMentor ? session.creator : session.mentorProfile?.user;
    const targetUserId = targetUser?.id;
    const targetName = targetUser?.fullName || 'Participant';

    // Clear any stale incoming call state when starting a new call
    if (incomingCall) {
      setIncomingCall(null);
    }

    setActiveCall({ session, targetUserId, targetName, mode: "caller" });
  };

  const handleAcceptIncomingCall = () => {
    const socket = getSocket();
    if (!incomingCall || !socket) return;
    // Attach the real session when known. Never fall back to an unrelated
    // session (sessions[0]) — the callee side doesn't need the session object
    // for signaling, and attaching a wrong one misleads diagnostics/UI.
    const session = sessions.find((s) => s.id === incomingCall.sessionId) || null;
    setActiveCall({
      session,
      targetUserId: incomingCall.callerId,
      targetName: incomingCall.callerName,
      callId: incomingCall.callId,
      callerSocketId: incomingCall.callerSocketId,
      mode: "callee",
    });
    setIncomingCall(null);
  };

  const handleRejectIncomingCall = () => {
    const socket = getSocket();
    if (!incomingCall || !socket) return;
    socket.emit('webrtc:call-rejected', {
      callId: incomingCall.callId,
    });
    setIncomingCall(null);
  };

  // Buckets are TIME-AWARE: a SCHEDULED/LIVE session counts as upcoming only
  // until its scheduled start + duration has elapsed. Stale sessions (mentor
  // never marked them COMPLETED) automatically move to "Past" instead of
  // cluttering "Upcoming" forever. Re-renders every 10s via currentTime.
  const sessionEndMs = (s) =>
    new Date(s.scheduledAt).getTime() + (s.durationMinutes || 60) * 60 * 1000;
  const isActiveStatus = (s) => s.status === 'SCHEDULED' || s.status === 'LIVE';
  const hasEnded = (s) =>
    (isActiveStatus(s) || s.status === 'PENDING') && sessionEndMs(s) <= currentTime.getTime();

  const requests = sessions.filter(s => s.status === 'PENDING' && !hasEnded(s));
  const upcoming = sessions.filter(s =>
    (isActiveStatus(s) && !hasEnded(s)) ||
    (!isMentor && s.status === 'PENDING' && !hasEnded(s)) // students have no requests tab
  );
  const past = sessions.filter(s =>
    s.status === 'COMPLETED' ||
    s.status === 'CANCELLED' ||
    hasEnded(s)
  ).reverse();

  const displayedSessions = activeTab === 'requests' 
    ? requests 
    : activeTab === 'upcoming' 
      ? upcoming 
      : past;

  return (
    <>
      {/* Incoming Call Toast */}
      {incomingCall && (
        <div style={{
          position: 'fixed', top: '80px', right: '24px', zIndex: 10001,
          background: 'var(--bg-surface)', border: '1px solid var(--color-primary)',
          borderRadius: '16px', padding: '20px 24px',
          boxShadow: 'var(--shadow-lg)', display: 'flex', flexDirection: 'column', gap: '16px',
          minWidth: '300px', animation: 'slideInRight 0.3s ease',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div className="avatar" style={{
              width: '48px', height: '48px', borderRadius: '50%',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '1.2rem', fontWeight: 700,
            }}>{incomingCall.callerName?.charAt(0)}</div>
            <div>
              <div style={{ fontWeight: 700, color: 'var(--text-main)', fontSize: '0.95rem' }}>Incoming Call</div>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>{incomingCall.callerName} is calling...</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '10px' }}>
            <button onClick={handleAcceptIncomingCall} className="btn-primary" style={{ flex: 1, padding: '8px' }}>
              Accept
            </button>
            <button onClick={handleRejectIncomingCall} className="btn-secondary" style={{ flex: 1, padding: '8px', color: 'var(--status-danger)' }}>
              Decline
            </button>
          </div>
        </div>
      )}

      {/* Active Video Call Overlay */}
      {activeCall && (
        <VideoCall
          session={activeCall.session}
          targetUserId={activeCall.targetUserId}
          targetName={activeCall.targetName}
          isInitiator={activeCall.mode === "caller"}
          incomingCallId={activeCall.callId}
          onClose={() => setActiveCall(null)}
        />
      )}

      <div style={{ maxWidth: '1000px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '32px', padding: '16px' }} className="animate-fade">
        <div>
          <h1 style={{ fontSize: '2.2rem', color: 'var(--text-main)', margin: '0 0 4px 0' }}>My Sessions</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem', margin: 0 }}>Review, approve, and join scheduled collaboration sessions.</p>
        </div>

        {error && (
          <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '10px', padding: '12px 16px', color: '#FCA5A5', fontSize: '0.875rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertCircle size={16} /> {error}
          </div>
        )}

        {/* Tab switcher */}
        <div style={{ display: 'flex', gap: '4px', background: 'rgba(255,255,255,0.03)', borderRadius: '10px', padding: '4px', width: 'fit-content' }}>
          {(isMentor 
            ? [
                { id: 'requests', label: `Booking Requests (${requests.length})` },
                { id: 'upcoming', label: `Upcoming Sessions (${upcoming.length})` },
                { id: 'past', label: 'Past Sessions' }
              ]
            : [
                { id: 'upcoming', label: 'Upcoming Sessions' },
                { id: 'past', label: 'Past Sessions' }
              ]
          ).map(tab => (
            <button key={tab.id} onClick={() => setActiveTab(tab.id)} style={{
              padding: '8px 20px', borderRadius: '8px', border: 'none', cursor: 'pointer',
              fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '0.88rem',
              background: activeTab === tab.id ? 'var(--color-primary)' : 'transparent',
              color: activeTab === tab.id ? '#FFF' : 'var(--text-muted)',
              transition: 'all 0.2s',
            }}>
              {tab.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '80px 0' }}>
            <Loader2 size={36} style={{ animation: 'spin 1s linear infinite', color: 'var(--color-primary)' }} />
          </div>
        ) : displayedSessions.length === 0 ? (
          <div className="glass-panel" style={{ padding: '80px 20px', textAlign: 'center', color: 'var(--text-muted)' }}>
            <Calendar size={48} color="var(--color-primary)" style={{ marginBottom: '16px' }} />
            <h3 style={{ fontSize: '1.1rem', color: 'var(--text-main)', marginBottom: '4px' }}>
              {activeTab === 'requests' 
                ? 'No pending booking requests' 
                : activeTab === 'upcoming' 
                  ? 'No upcoming sessions' 
                  : 'No past sessions'}
            </h3>
            <p style={{ fontSize: '0.85rem', maxWidth: '400px', margin: '0 auto', lineHeight: 1.4 }}>
              {isMentor ? (
                activeTab === 'requests'
                  ? 'New student booking requests will appear here.'
                  : activeTab === 'upcoming'
                    ? 'Accepted student sessions will appear here. New booking requests will appear under Booking Requests.'
                    : 'Your session history will appear here.'
              ) : (
                activeTab === 'upcoming'
                  ? 'Book a session with a mentor to get started.'
                  : 'Your session history will appear here.'
              )}
            </p>
            {!isMentor && activeTab === 'upcoming' && (
              <Link to="/mentors" className="btn-primary" style={{ display: 'inline-flex', marginTop: '16px', padding: '10px 24px', textDecoration: 'none' }}>
                Browse Mentors
              </Link>
            )}
          </div>
        ) : (
          <div className="timeline-container">
            {displayedSessions.map((session, idx) => {
              const scheduledDate = new Date(session.scheduledAt);
              const dateStr = scheduledDate.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
              const timeStr = scheduledDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              const isUpdating = updatingId === session.id;

              const duration = session.durationMinutes || 60;
              const sessionStart = new Date(session.scheduledAt);
              const sessionEnd = new Date(sessionStart.getTime() + duration * 60 * 1000);
              const now = currentTime;

              const canJoin = now >= sessionStart && now < sessionEnd;
              const isEarly = now < sessionStart;
              const isPast = now >= sessionEnd;

              let markerClass = 'pending';
              if (session.status === 'COMPLETED') markerClass = 'completed';
              if (session.status === 'SCHEDULED' || session.status === 'LIVE') markerClass = 'active';

              return (
                <div key={session.id} className="timeline-item">
                  {/* Circle marker */}
                  <div className={`timeline-marker ${markerClass}`} />
                  
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', background: 'var(--bg-surface)', border: '1px solid var(--border-color)', padding: '20px 24px', borderRadius: '14px', marginLeft: '12px' }}>
                    <div style={{ flex: 1, minWidth: '220px' }}>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '6px' }}>
                        <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--color-primary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          {dateStr} · {timeStr} ({duration} mins)
                        </span>
                        <span style={{ fontSize: '0.7rem', padding: '2px 8px', borderRadius: '999px', background: 'rgba(255,255,255,0.03)', color: 'var(--text-muted)' }}>
                          {session.status}
                        </span>
                      </div>
                      <h3 style={{ margin: '0 0 6px 0', fontSize: '1.1rem', color: 'var(--text-main)' }}>{session.title}</h3>
                      <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                        with <strong>{user.role === 'MENTOR' ? session.creator?.fullName : session.mentorProfile?.user?.fullName}</strong>
                      </p>
                    </div>

                    {/* Actions block */}
                    <div style={{ display: 'flex', gap: '10px', flexShrink: 0, flexWrap: 'wrap' }}>
                      {session.status === 'PENDING' && user.role === 'MENTOR' && (
                        <>
                          <button disabled={isUpdating} onClick={() => handleStatusUpdate(session.id, 'SCHEDULED')} className="btn-primary" style={{ padding: '8px 16px', fontSize: '0.82rem', opacity: isUpdating ? 0.6 : 1 }}>
                            Accept
                          </button>
                          <button disabled={isUpdating} onClick={() => handleStatusUpdate(session.id, 'CANCELLED')} className="btn-secondary" style={{ padding: '8px 16px', fontSize: '0.82rem', color: 'var(--status-danger)', opacity: isUpdating ? 0.6 : 1 }}>
                            Decline
                          </button>
                        </>
                      )}

                      {session.status === 'PENDING' && user.role !== 'MENTOR' && (
                        <button disabled={isUpdating} onClick={() => handleStatusUpdate(session.id, 'CANCELLED')} className="btn-secondary" style={{ padding: '8px 16px', fontSize: '0.82rem', color: 'var(--status-danger)', opacity: isUpdating ? 0.6 : 1 }}>
                          Cancel Request
                        </button>
                      )}

                      {(session.status === 'SCHEDULED' || session.status === 'LIVE') && (
                        <>
                          {isEarly && (
                            <button className="btn btn-secondary" disabled style={{ padding: '8px 16px', fontSize: '0.82rem', cursor: 'not-allowed', opacity: 0.6 }}>
                              Starts at {sessionStart.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </button>
                          )}
                          {canJoin && (
                            <button onClick={() => handleJoinCall(session)} className="btn btn-primary" style={{ padding: '8px 16px', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <Play size={14} /> Join Session
                            </button>
                          )}
                          {session.status === 'LIVE' && user.role === 'MENTOR' && (
                            <button disabled={isUpdating} onClick={() => handleStatusUpdate(session.id, 'COMPLETED')} className="btn-secondary" style={{ padding: '8px 16px', fontSize: '0.82rem', color: 'var(--status-success)', opacity: isUpdating ? 0.6 : 1 }}>
                              Complete
                            </button>
                          )}
                          {session.status === 'SCHEDULED' && !isPast && (
                            <button disabled={isUpdating} onClick={() => handleStatusUpdate(session.id, 'CANCELLED')} className="btn-secondary" style={{ padding: '8px 16px', fontSize: '0.82rem', color: 'var(--status-danger)', opacity: isUpdating ? 0.6 : 1 }}>
                              Cancel
                            </button>
                          )}
                          {isPast && (
                            <button className="btn btn-secondary" disabled style={{ padding: '8px 16px', fontSize: '0.82rem', cursor: 'not-allowed', opacity: 0.5 }}>
                              Session Ended
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
