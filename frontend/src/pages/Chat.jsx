import React, { useState, useEffect, useRef, useCallback } from "react";
import { useLocation } from "react-router-dom";
import { useChatStore } from "../store/useChatStore";
import { useAuthStore } from "../store/useAuthStore";
import { createConversation, getCallHistory } from "../api/chat.api";
import { connectSocket, getSocket } from "../socket/socket";
import { useSocket } from "../hooks/useScoket";
import SOCKET_EVENTS from "../constants/events";
import VideoCall from "../components/VideoCall";
import {
  Send,
  Search,
  Video,
  Phone,
  MoreVertical,
  Paperclip,
  Loader,
  ArrowLeft,
  Circle,
  X,
  MessageSquare,
  Pin,
  MessageCircle,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Clock,
} from "lucide-react";

function Avatar({ name, size = 40 }) {
  const initials =
    name
      ?.split(" ")
      .map((n) => n[0])
      .join("")
      .substring(0, 2)
      .toUpperCase() || "??";
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background:
          "linear-gradient(135deg, var(--color-primary), var(--color-primary-hover))",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "#FFF",
        fontWeight: 700,
        fontSize: size * 0.35,
        flexShrink: 0,
      }}
    >
      {initials}
    </div>
  );
}

function formatTime(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function Chat() {
  const { user: currentUser } = useAuthStore();
  const {
    conversations,
    activeConversation,
    messages,
    loading,
    getConversations,
    setActiveConversation,
    addMessage,
    sendMessage,
    setUserTyping,
    typingUsers,
  } = useChatStore();

  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [activeCall, setActiveCall] = useState(null);
  const [incomingCall, setIncomingCall] = useState(null);
  const [mobileSidebar, setMobileSidebar] = useState(true);
  const [showCallHistory, setShowCallHistory] = useState(false);
  const [callHistory, setCallHistory] = useState([]);
  const [callHistoryLoading, setCallHistoryLoading] = useState(false);
  const [callHistoryLoaded, setCallHistoryLoaded] = useState(false);

  const formatCallSummary = (log) => {
    if (!log) return null;
    const isCaller = log.callerId === currentUser.id;
    const otherName = isCaller ? log.callee?.fullName : log.caller?.fullName;
    const durationLabel = log.durationSec
      ? `${Math.floor(log.durationSec / 60)}m ${log.durationSec % 60}s`
      : log.status === "MISSED"
        ? "Missed"
        : "No answer";
    const statusText =
      log.status === "MISSED"
        ? "Missed call"
        : log.status === "ENDED"
          ? "Call ended"
          : log.status === "ANSWERED"
            ? "Answered"
            : "Call";
    return `${statusText} with ${otherName} · ${durationLabel}`;
  };

  const getLatestPartnerCall = (partnerId) => {
    if (!partnerId) return null;
    return (
      callHistory
        .filter(
          (log) =>
            [currentUser.id, partnerId].includes(log.callerId) &&
            [currentUser.id, partnerId].includes(log.calleeId),
        )
        .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))[0] ||
      null
    );
  };

  // Pinned Resources state
  const [pinnedResources, setPinnedResources] = useState([
    { title: "System Design Interview Cheatsheet", url: "#" },
    { title: "React Performance Benchmarks", url: "#" },
  ]);
  const [showPins, setShowPins] = useState(false);

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const typingTimeoutRef = useRef(null);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    };
  }, []);

  const location = useLocation();
  const queryParams = new URLSearchParams(location.search);
  const targetUserId = queryParams.get("userId");
  const targetConvId = queryParams.get("conversationId");

  const socket = useSocket();

  // Clear active conversation on unmount to prevent state leaks
  useEffect(() => {
    return () => {
      setActiveConversation(null);
    };
  }, [setActiveConversation]);

  useEffect(() => {
    getConversations();
    if (!socket) return;

    const handleReceiveMessage = (msg) => {
      addMessage(msg);
    };

    const handleUserTyping = ({ userId, conversationId }) => {
      if (userId !== currentUser.id)
        setUserTyping(conversationId, userId, true);
    };

    const handleUserStopTyping = ({ userId, conversationId }) => {
      if (userId !== currentUser.id)
        setUserTyping(conversationId, userId, false);
    };

    const handleOnlineUsers = (payload) => {
      const list = Array.isArray(payload) ? payload : payload?.userIds || [];
      setOnlineUsers(list);
    };
    const handleUserOnline = ({ userId }) => {
      if (userId) setOnlineUsers((prev) => (prev.includes(userId) ? prev : [...prev, userId]));
    };
    const handleUserOffline = ({ userId }) => {
      if (userId) setOnlineUsers((prev) => prev.filter((id) => id !== userId));
    };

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
      console.log('[WebRTC] Restoring call from reload in Chat:', callId);
      setActiveCall({
        session,
        targetUserId: partnerId,
        targetName: 'Participant',
        callId,
        callerSocketId: role === 'callee' ? partnerSocketId : null,
        mode: role,
      });
    };

    const handleMessageRead = ({ messageId, conversationId, readerId }) => {
      if (readerId !== currentUser.id) {
        if (messageId) {
          useChatStore.getState().markMessageReadLocal(messageId);
        } else if (conversationId) {
          useChatStore.getState().markConversationMessagesReadLocal(conversationId);
        }
      }
    };

    socket.on(SOCKET_EVENTS.RECEIVE_MESSAGE, handleReceiveMessage);
    socket.on(SOCKET_EVENTS.USER_TYPING, handleUserTyping);
    socket.on(SOCKET_EVENTS.USER_STOP_TYPING, handleUserStopTyping);
    socket.on(SOCKET_EVENTS.ONLINE_USERS, handleOnlineUsers);
    socket.on(SOCKET_EVENTS.USER_ONLINE, handleUserOnline);
    socket.on(SOCKET_EVENTS.USER_OFFLINE, handleUserOffline);
    socket.on("webrtc:incoming-call", handleIncomingCall);
    socket.on("webrtc:incoming-call-cancelled", handleIncomingCallCancelled);
    socket.on("webrtc:call-ended", handleCallEnded);
    socket.on("webrtc:call-restore", handleCallRestore);
    socket.on(SOCKET_EVENTS.MESSAGE_READ, handleMessageRead);

    return () => {
      socket.off(SOCKET_EVENTS.RECEIVE_MESSAGE, handleReceiveMessage);
      socket.off(SOCKET_EVENTS.USER_TYPING, handleUserTyping);
      socket.off(SOCKET_EVENTS.USER_STOP_TYPING, handleUserStopTyping);
      socket.off(SOCKET_EVENTS.ONLINE_USERS, handleOnlineUsers);
      socket.off(SOCKET_EVENTS.USER_ONLINE, handleUserOnline);
      socket.off(SOCKET_EVENTS.USER_OFFLINE, handleUserOffline);
      socket.off("webrtc:incoming-call", handleIncomingCall);
      socket.off("webrtc:incoming-call-cancelled", handleIncomingCallCancelled);
      socket.off("webrtc:call-ended", handleCallEnded);
      socket.off("webrtc:call-restore", handleCallRestore);
      socket.off(SOCKET_EVENTS.MESSAGE_READ, handleMessageRead);
    };
  }, [getConversations, addMessage, setUserTyping, currentUser.id, socket]);

  useEffect(() => {
    const startNewConv = async () => {
      if (targetUserId) {
        try {
          const data = await createConversation(targetUserId);
          const newConv = data.data;
          setActiveConversation(newConv);
          getConversations();
          setMobileSidebar(false);
        } catch (err) {
          console.error(err);
        }
      }
    };
    startNewConv();
  }, [targetUserId, setActiveConversation, getConversations]);

  const lastSelectedTargetConvRef = useRef(null);
  useEffect(() => {
    if (targetConvId && conversations.length > 0 && lastSelectedTargetConvRef.current !== targetConvId) {
      const match = conversations.find(c => c.id === targetConvId);
      if (match) {
        lastSelectedTargetConvRef.current = targetConvId;
        setActiveConversation(match);
        setMobileSidebar(false);
      }
    }
  }, [targetConvId, conversations, setActiveConversation]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Load call history when tab is opened
  const loadCallHistory = useCallback(async () => {
    setCallHistoryLoading(true);
    try {
      const res = await getCallHistory();
      const history = Array.isArray(res)
        ? res
        : Array.isArray(res?.data)
          ? res.data
          : [];
      setCallHistory(history);
    } catch (err) {
      console.error("Failed to load call history:", err?.message || err);
      setCallHistory([]);
    } finally {
      setCallHistoryLoading(false);
      setCallHistoryLoaded(true);
    }
  }, []);

  useEffect(() => {
    loadCallHistory();
  }, [loadCallHistory]);

  useEffect(() => {
    if (showCallHistory && !callHistoryLoaded && !callHistoryLoading) {
      loadCallHistory();
    }
  }, [showCallHistory, callHistoryLoaded, callHistoryLoading, loadCallHistory]);

  useEffect(() => {
    if (!socket || !activeConversation) return;

    const joinRoom = () => {
      console.log(`🔌 Joining conversation room: conv:${activeConversation.id}`);
      socket.emit(SOCKET_EVENTS.JOIN_CONVERSATION, {
        conversationId: activeConversation.id,
      }, (res) => {
        if (res?.success) {
          console.log(`🔌 Joined conversation room: conv:${activeConversation.id}`);
        } else {
          console.error('Failed to join conversation socket room:', res?.error);
        }
      });
    };

    if (socket.connected) {
      joinRoom();
    }

    const handleConnect = () => {
      console.log('🔌 Socket reconnected in Chat, re-joining conversation room...');
      joinRoom();
    };

    socket.on("connect", handleConnect);

    return () => {
      console.log(`🔌 Leaving conversation room: conv:${activeConversation.id}`);
      socket.emit(SOCKET_EVENTS.LEAVE_CONVERSATION, {
        conversationId: activeConversation.id,
      });
      socket.off("connect", handleConnect);
    };
  }, [activeConversation, socket]);

  const getOpponentUser = useCallback(
    (conv) => {
      return conv.userAId === currentUser.id ? conv.userB : conv.userA;
    },
    [currentUser.id],
  );

  const activeOpponent = activeConversation
    ? getOpponentUser(activeConversation)
    : null;
  const isOpponentOnline =
    activeOpponent && onlineUsers.includes(activeOpponent.id);
  const isTyping =
    activeConversation && typingUsers[activeConversation.id]?.length > 0;

  const sortedCallHistory = [...callHistory].sort(
    (a, b) => new Date(b.startedAt) - new Date(a.startedAt),
  );

  const relevantCallHistory = sortedCallHistory.filter(
    (log) =>
      activeOpponent &&
      [currentUser.id, activeOpponent.id].includes(log.callerId) &&
      [currentUser.id, activeOpponent.id].includes(log.calleeId),
  );

  const latestCallLog = relevantCallHistory[0] || null;

  const filteredConversations = conversations.filter((conv) => {
    const opponent = getOpponentUser(conv);
    return opponent?.fullName?.toLowerCase().includes(search.toLowerCase());
  });

  const handleKeyDown = () => {
    const socket = getSocket();
    if (socket && activeConversation) {
      socket.emit(SOCKET_EVENTS.TYPING, {
        conversationId: activeConversation.id,
      });
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        socket.emit(SOCKET_EVENTS.STOP_TYPING, {
          conversationId: activeConversation.id,
        });
      }, 2000);
    }
  };

  const acceptIncomingCall = () => {
    const socket = getSocket();
    if (!incomingCall || !socket) return;

    setActiveCall({
      targetUserId: incomingCall.callerId,
      targetName: incomingCall.callerName,
      callId: incomingCall.callId,
      callerSocketId: incomingCall.callerSocketId,
      mode: "callee",
    });
    setIncomingCall(null);
  };

  const rejectCall = () => {
    const socket = getSocket();
    if (!incomingCall || !socket) return;

    socket.emit('webrtc:call-rejected', {
      callId: incomingCall.callId,
    });
    setIncomingCall(null);
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (!text.trim() || !activeConversation) return;
    const socket = getSocket();
    if (socket)
      socket.emit(SOCKET_EVENTS.STOP_TYPING, {
        conversationId: activeConversation.id,
      });
    try {
      await sendMessage(activeConversation.id, text.trim());
      setText("");
      inputRef.current?.focus();
    } catch (err) {
      console.error(err);
    }
  };

  const handleCloseCall = useCallback(() => {
    setActiveCall(null);
  }, []);

  return (
    <>
      {activeCall && (
        <VideoCall
          session={activeCall.session}
          targetUserId={activeCall.targetUserId}
          targetName={activeCall.targetName}
          isInitiator={activeCall.mode === "caller"}
          incomingCallId={activeCall.callId}
          onClose={handleCloseCall}
        />
      )}

      {incomingCall && (
        <div
          style={{
            position: "fixed",
            bottom: "24px",
            right: "24px",
            zIndex: 10001,
            background: "var(--bg-surface)",
            border: "1px solid var(--color-primary)",
            borderRadius: "16px",
            padding: "20px 24px",
            boxShadow: "var(--shadow-lg)",
            display: "flex",
            alignItems: "center",
            gap: "16px",
          }}
        >
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: "50%",
              background: "var(--color-primary-glow)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Video size={22} color="var(--color-primary)" />
          </div>
          <div>
            <div
              style={{ fontWeight: 700, color: "var(--text-main)", fontSize: "0.95rem" }}
            >
              Incoming Video Call
            </div>
            <div style={{ color: "var(--text-muted)", fontSize: "0.82rem" }}>
              {incomingCall.callerName} is calling...
            </div>
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              onClick={acceptIncomingCall}
              className="btn-primary"
              style={{ padding: "6px 12px", fontSize: "0.82rem" }}
            >
              Accept
            </button>
            <button
              onClick={rejectCall}
              className="btn-secondary"
              style={{
                padding: "6px 12px",
                fontSize: "0.82rem",
                color: "var(--status-danger)",
              }}
            >
              Decline
            </button>
          </div>
        </div>
      )}

      <div
        className="glass-panel animate-fade"
        style={{
          display: "flex",
          height: "calc(100dvh - 110px)",
          padding: 0,
          overflow: "hidden",
          borderRadius: "20px",
        }}
      >
        {/* Left Side: Conversations list */}
        <div
          className={`chat-sidebar${mobileSidebar ? " mobile-open" : ""}`}
          style={{
            width: "300px",
            display: "flex",
            flexDirection: "column",
            borderRight: "1px solid var(--border-color)",
            background: "rgba(0,0,0,0.1)",
          }}
        >
          <div style={{ padding: "16px 18px 0" }}>
            <h4
              style={{
                fontFamily: "var(--font-sans)",
                fontWeight: 600,
                fontSize: "1.1rem",
                marginBottom: "12px",
              }}
            >
              Messages
            </h4>
            {/* Tab switcher */}
            <div
              style={{
                display: "flex",
                gap: "4px",
                marginBottom: "12px",
                background: "rgba(255,255,255,0.04)",
                borderRadius: "10px",
                padding: "3px",
              }}
            >
              <button
                onClick={() => setShowCallHistory(false)}
                style={{
                  flex: 1,
                  padding: "6px",
                  borderRadius: "8px",
                  border: "none",
                  cursor: "pointer",
                  fontSize: "0.78rem",
                  fontWeight: 600,
                  background: !showCallHistory
                    ? "var(--color-primary)"
                    : "transparent",
                  color: !showCallHistory ? "#fff" : "var(--text-muted)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "5px",
                }}
              >
                <MessageCircle size={13} /> Chats
              </button>
              <button
                onClick={() => setShowCallHistory(true)}
                style={{
                  flex: 1,
                  padding: "6px",
                  borderRadius: "8px",
                  border: "none",
                  cursor: "pointer",
                  fontSize: "0.78rem",
                  fontWeight: 600,
                  background: showCallHistory
                    ? "var(--color-primary)"
                    : "transparent",
                  color: showCallHistory ? "#fff" : "var(--text-muted)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "5px",
                }}
              >
                <Phone size={13} /> Calls
              </button>
            </div>
            {!showCallHistory && (
              <div style={{ position: "relative", marginBottom: "8px" }}>
                <Search
                  size={14}
                  style={{
                    position: "absolute",
                    left: "12px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--text-muted)",
                  }}
                />
                <input
                  type="text"
                  placeholder="Search conversations..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="input-field"
                  style={{
                    width: "100%",
                    paddingLeft: "36px",
                    height: "36px",
                    fontSize: "0.85rem",
                  }}
                />
              </div>
            )}
          </div>

          {/* Conversations list OR Call History */}
          <div style={{ flex: 1, overflowY: "auto", padding: "8px" }}>
            {showCallHistory ? (
              callHistoryLoading ? (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    padding: "40px",
                  }}
                >
                  <Loader
                    size={20}
                    style={{
                      animation: "spin 1s linear infinite",
                      color: "var(--color-primary)",
                    }}
                  />
                </div>
              ) : callHistory.length === 0 ? (
                <div
                  style={{
                    textAlign: "center",
                    color: "var(--text-muted)",
                    padding: "40px 16px",
                    fontSize: "0.82rem",
                  }}
                >
                  <Phone
                    size={32}
                    style={{
                      color: "var(--text-dark)",
                      marginBottom: "8px",
                      display: "block",
                      margin: "0 auto 8px",
                    }}
                  />
                  No call history yet
                </div>
              ) : (
                <>
                  <div
                    style={{
                      fontSize: "0.82rem",
                      color: "var(--text-muted)",
                      marginBottom: "8px",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "10px",
                    }}
                  >
                    <span>
                      {callHistory.length} call
                      {callHistory.length === 1 ? "" : "s"}
                    </span>
                    <span
                      style={{
                        fontSize: "0.75rem",
                        color: "var(--text-secondary)",
                      }}
                    >
                      newest first
                    </span>
                  </div>
                  {sortedCallHistory.map((log) => {
                    const isCaller = log.callerId === currentUser.id;
                    const other = isCaller ? log.callee : log.caller;
                    const statusColor =
                      log.status === "MISSED"
                        ? "var(--status-danger)"
                        : log.status === "ANSWERED" || log.status === "ENDED"
                          ? "var(--status-success)"
                          : "var(--text-muted)";
                    const StatusIcon =
                      log.status === "MISSED"
                        ? PhoneMissed
                        : isCaller
                          ? PhoneOutgoing
                          : PhoneIncoming;
                    const dur = log.durationSec
                      ? `${Math.floor(log.durationSec / 60)}m ${log.durationSec % 60}s`
                      : log.status === "MISSED"
                        ? "Missed"
                        : "No answer";
                    return (
                      <div
                        key={log.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "10px",
                          padding: "10px 12px",
                          borderRadius: "10px",
                          marginBottom: "4px",
                          background: "rgba(255,255,255,0.02)",
                          border: "1px solid var(--border-color)",
                        }}
                      >
                        <Avatar name={other?.fullName} size={36} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontWeight: 600,
                              color: "var(--text-main)",
                              fontSize: "0.85rem",
                              fontFamily: "var(--font-sans)",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {other?.fullName || "Unknown"}
                          </div>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "5px",
                              fontSize: "0.72rem",
                              color: statusColor,
                            }}
                          >
                            <StatusIcon size={11} />
                            <span>
                              {isCaller ? "Outgoing" : "Incoming"} · {dur}
                            </span>
                          </div>
                          <div
                            style={{
                              fontSize: "0.68rem",
                              color: "var(--text-muted)",
                              marginTop: "1px",
                            }}
                          >
                            {new Date(log.startedAt).toLocaleString([], {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </div>
                        </div>
                        <Video
                          size={14}
                          style={{
                            color: "var(--text-muted)",
                            cursor: "pointer",
                            flexShrink: 0,
                          }}
                          onClick={() =>
                            setActiveCall({
                              targetUserId: other?.id,
                              targetName: other?.fullName,
                              mode: "caller",
                            })
                          }
                          title="Call again"
                        />
                      </div>
                    );
                  })}
                </>
              )
            ) : (
              loading ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: '40px' }}>
                  <Loader size={20} style={{ animation: 'spin 1s linear infinite', color: 'var(--color-primary)' }} />
                </div>
              ) : filteredConversations.length === 0 ? (
                <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '40px 16px', fontSize: '0.82rem' }}>
                  <MessageSquare size={32} style={{ color: 'var(--text-dark)', marginBottom: '8px', display: 'block', margin: '0 auto 8px' }} />
                  No conversations yet
                  <div style={{ marginTop: '8px', fontSize: '0.75rem' }}>Start a conversation with a mentor</div>
                </div>
              ) : (
                filteredConversations.map((conv) => {
                const opponent = getOpponentUser(conv);
                const isActive = activeConversation?.id === conv.id;
                const latestCall = getLatestPartnerCall(opponent?.id);

                return (
                  <button
                    key={conv.id}
                    onClick={() => {
                      setActiveConversation(conv);
                      setMobileSidebar(false);
                    }}
                    style={{
                      width: "100%",
                      background: isActive
                        ? "var(--color-primary-glow)"
                        : "transparent",
                      border: "none",
                      borderRadius: "10px",
                      padding: "10px 12px",
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      cursor: "pointer",
                      textAlign: "left",
                      borderLeft: isActive
                        ? "3px solid var(--color-primary)"
                        : "3px solid transparent",
                      marginBottom: "4px",
                    }}
                  >
                    <Avatar name={opponent?.fullName} size={36} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 600,
                          color: "var(--text-main)",
                          fontSize: "0.85rem",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          fontFamily: "var(--font-sans)",
                        }}
                      >
                        {opponent?.fullName}
                      </div>
                      <div
                        style={{
                          fontSize: "0.75rem",
                          color: "var(--text-muted)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center"
                        }}
                      >
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                          {conv.lastMessage || "Click to chat"}
                        </span>
                        {conv.unreadCount > 0 && (
                          <span
                            style={{
                              background: "var(--color-primary)",
                              color: "#FFF",
                              borderRadius: "10px",
                              padding: "2px 6px",
                              fontSize: "0.65rem",
                              fontWeight: 700,
                              lineHeight: 1,
                              marginLeft: "6px",
                              flexShrink: 0
                            }}
                          >
                            {conv.unreadCount}
                          </span>
                        )}
                      </div>
                      {latestCall && (
                        <div
                          style={{
                            fontSize: "0.68rem",
                            color: "var(--text-secondary)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            display: "-webkit-box",
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: "vertical",
                            whiteSpace: "normal",
                            marginTop: "4px",
                          }}
                        >
                          {formatCallSummary(latestCall)}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })
            )
          )
        }
          </div>
        </div>

        {/* Right Side: Discord style chat space */}
        <div
          className="chat-main-panel"
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
          }}
        >
          {activeConversation ? (
            <>
              {/* Header */}
              <div
                className="chat-header"
                style={{
                  padding: "14px 20px",
                  borderBottom: "1px solid var(--border-color)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  background: "rgba(0,0,0,0.1)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    minWidth: 0,
                  }}
                >
                  <button
                    className="chat-back-btn btn-secondary"
                    onClick={() => setMobileSidebar(true)}
                    style={{
                      padding: "4px 6px",
                      marginRight: "4px",
                      display: "none",
                    }}
                    aria-label="Back to conversations"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <Avatar name={activeOpponent?.fullName} size={36} />
                  <div style={{ minWidth: 0 }}>
                    <h5
                      style={{
                        margin: 0,
                        fontSize: "0.92rem",
                        color: "var(--text-main)",
                        fontFamily: "var(--font-sans)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {activeOpponent?.fullName}
                    </h5>
                    <span
                      style={{
                        fontSize: "0.72rem",
                        color: isTyping || isOpponentOnline ? "var(--status-success)" : "var(--text-muted)",
                      }}
                    >
                      {isTyping ? "typing..." : isOpponentOnline ? "online" : "offline"}
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    flexShrink: 0,
                  }}
                >
                  <button
                    onClick={() => setShowPins(!showPins)}
                    className="btn-secondary"
                    style={{
                      padding: "6px 12px",
                      fontSize: "0.8rem",
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <Pin size={14} />{" "}
                    <span className="chat-btn-text">Pinned</span>
                  </button>
                  <button
                    onClick={() => {
                      setActiveCall({
                        targetUserId: activeOpponent.id,
                        targetName: activeOpponent.fullName,
                        mode: "caller",
                      });
                    }}
                    className="btn-primary"
                    style={{
                      padding: "6px 12px",
                      fontSize: "0.8rem",
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <Video size={14} />{" "}
                    <span className="chat-btn-text">Join Video</span>
                  </button>
                </div>
              </div>

              {/* Pinned panel drawer */}
              {showPins && (
                <div
                  style={{
                    background: "var(--bg-surface)",
                    padding: "16px",
                    borderBottom: "1px solid var(--border-color)",
                  }}
                  className="animate-scale"
                >
                  <h5
                    style={{
                      margin: "0 0 10px",
                      fontSize: "0.85rem",
                      color: "var(--color-primary)",
                      fontFamily: "var(--font-sans)",
                    }}
                  >
                    CHANNEL PINNED RESOURCES:
                  </h5>
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                    }}
                  >
                    {pinnedResources.map((res, i) => (
                      <div key={i} style={{ fontSize: "0.8rem" }}>
                        •{" "}
                        <a
                          href={res.url}
                          style={{
                            textDecoration: "underline",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {res.title}
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Messages feed */}
              <div
                style={{
                  flex: 1,
                  overflowY: "auto",
                  padding: "24px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "12px",
                }}
              >
                {[...messages]
                  .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || (a.id && b.id ? a.id.localeCompare(b.id) : 0))
                  .map((msg, i) => {
                  const isMine = msg.senderId === currentUser.id;
                  const isCode = msg.content?.startsWith("```");
                  return (
                    <div
                      key={msg.id || i}
                      className="chat-bubble-container"
                      style={{
                        display: "flex",
                        flexDirection: isMine ? "row-reverse" : "row",
                        gap: "12px",
                        alignItems: "flex-end",
                      }}
                    >
                      <Avatar
                        name={
                          msg.sender?.fullName ||
                          (isMine
                            ? currentUser.fullName
                            : activeOpponent?.fullName)
                        }
                        size={36}
                      />
                      <div
                        style={{
                          flex: 1,
                          display: "flex",
                          flexDirection: "column",
                          alignItems: isMine ? "flex-end" : "flex-start",
                          maxWidth: "70%",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            marginBottom: "4px",
                            flexDirection: isMine ? "row-reverse" : "row",
                          }}
                        >
                          <span
                            style={{
                              fontSize: "0.85rem",
                              fontWeight: 600,
                              color: "var(--text-main)",
                              fontFamily: "var(--font-sans)",
                            }}
                          >
                            {msg.sender?.fullName ||
                              (isMine
                                ? currentUser.fullName
                                : activeOpponent?.fullName)}
                          </span>
                          <span
                            style={{
                              fontSize: "0.7rem",
                              color: "var(--text-muted)",
                              display: "flex",
                              alignItems: "center",
                              gap: "4px"
                            }}
                          >
                            {formatTime(msg.createdAt)}
                            {isMine && (
                              <span
                                style={{
                                  fontSize: "0.75rem",
                                  fontWeight: "bold",
                                  color: msg.isRead ? "var(--color-primary)" : "var(--text-muted)",
                                  lineHeight: 1
                                }}
                                title={msg.isRead ? "Read" : "Sent"}
                              >
                                {msg.isRead ? "✓✓" : "✓"}
                              </span>
                            )}
                          </span>
                        </div>

                        {isCode ? (
                          <pre
                            className="chat-snippet-code"
                            style={{
                              background: isMine
                                ? "var(--color-primary)"
                                : "var(--bg-surface)",
                              color: isMine ? "#fff" : "var(--text-secondary)",
                              borderRadius: "12px",
                              padding: "10px 14px",
                            }}
                          >
                            {msg.content.replace(/```/g, "")}
                          </pre>
                        ) : (
                          <div
                            style={{
                              fontSize: "0.88rem",
                              color: isMine ? "#fff" : "var(--text-main)",
                              lineHeight: 1.4,
                              background: isMine
                                ? "var(--color-primary)"
                                : "var(--bg-surface)",
                              padding: "10px 14px",
                              borderRadius: "12px",
                              border: isMine
                                ? "none"
                                : "1px solid var(--border-color)",
                            }}
                          >
                            {msg.content}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {/* Footer Input */}
              <form
                onSubmit={handleSend}
                style={{
                  padding: "14px 18px",
                  borderTop: "1px solid var(--border-color)",
                  display: "flex",
                  gap: "10px",
                  alignItems: "center",
                }}
              >
                <input
                  ref={inputRef}
                  type="text"
                  className="input-field"
                  placeholder={`Message @${activeOpponent?.fullName}...`}
                  style={{ flex: 1, height: "40px" }}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={handleKeyDown}
                />
                <button
                  type="submit"
                  className="btn-primary"
                  style={{ padding: "0 16px", height: "40px" }}
                  disabled={!text.trim()}
                >
                  Send
                </button>
              </form>
            </>
          ) : (
            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--text-muted)",
              }}
            >
              <MessageCircle
                size={40}
                style={{ marginBottom: "12px", opacity: 0.3 }}
              />
              <p style={{ margin: 0 }}>
                Select a chat profile to start talking.
              </p>
            </div>
          )}
        </div>
      </div>
      <style>{`
        @media (max-width: 768px) {
          .chat-sidebar {
            display: none !important;
            width: 100% !important;
            border-right: none !important;
          }
          .chat-sidebar.mobile-open {
            display: flex !important;
          }
          .chat-main-panel {
            display: none !important;
            width: 100% !important;
          }
          .chat-sidebar:not(.mobile-open) + .chat-main-panel {
            display: flex !important;
          }
          .chat-back-btn {
            display: flex !important;
          }
          .chat-btn-text {
            display: none !important;
          }
        }
      `}</style>
    </>
  );
}
