import React, { useEffect, useRef, useState, useCallback } from "react";
import { getSocket, setActiveCallFlag } from "../socket/socket";
import { useAuthStore } from "../store/useAuthStore";
import { CallState, canTransition, isLiveMedia, isPreConnect } from "../constants/callState";
import { buildIceServers, getSelectedIceCandidateType } from "../utils/iceServers";
import {
  INSECURE_CONTEXT_MESSAGE,
  isInsecureContext,
  mediaErrorMessage,
  safeGetUserMedia,
} from "../utils/mediaErrors";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  Hand,
  ScreenShare,
  ScreenShareOff,
  Maximize2,
  Minimize2,
  Sparkles,
  Download,
} from "lucide-react";

const ACCEPT_WAIT_MS = 60_000;
const NEGOTIATE_TIMEOUT_MS = 25_000;
const RECOVERY_GRACE_MS = 10_000;
const ICE_SERVERS = buildIceServers();

export default function VideoCall({
  session,
  targetUserId,
  targetName,
  isInitiator = true,
  incomingCallId = null,
  onClose,
}) {
  const { user } = useAuthStore();
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const screenTrackRef = useRef(null);
  const callIdRef = useRef(incomingCallId || null);
  const pendingIceCandidatesRef = useRef([]);
  const remoteDescriptionSetRef = useRef(false);
  const callStateRef = useRef(CallState.IDLE);
  const endingRef = useRef(false);
  const connectedEmittedRef = useRef(false);
  const acceptTimerRef = useRef(null);
  const negotiateTimerRef = useRef(null);
  const recoveryTimerRef = useRef(null);
  const countdownTimerRef = useRef(null);
  const deadlineRef = useRef(null);
  const iceErrorsRef = useRef([]);
  const handleEndCallRef = useRef(null);
  const showDiagnosticsRef = useRef(false);
  const selectedCandidateTypeRef = useRef(null);
  const createPeerConnectionRef = useRef(null);

  const [callState, setCallState] = useState(CallState.IDLE);
  const [callError, setCallError] = useState(null);
  const [muted, setMuted] = useState(false);
  const [videoOff, setVideoOff] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [callTime, setCallTime] = useState(0);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [secondsLeft, setSecondsLeft] = useState(null);
  const [pip, setPip] = useState(false);

  const [showDiagnostics, setShowDiagnostics] = useState(false);
  showDiagnosticsRef.current = showDiagnostics;
  const [diagnostics, setDiagnostics] = useState({
    protocol: typeof window !== "undefined" ? window.location.protocol : "",
    isSecureContext: typeof window !== "undefined" ? window.isSecureContext : false,
    mediaDevicesAvailable: typeof navigator !== "undefined" && !!navigator.mediaDevices,
    socketConnected: false,
    socketId: null,
    socketTransport: null,
    callId: null,
    signalingState: null,
    iceGatheringState: null,
    iceConnectionState: null,
    connectionState: null,
    localAudio: null,
    localVideo: null,
    remoteAudio: null,
    remoteVideo: null,
    selectedCandidateType: null,
    iceErrors: [],
  });

  const [activeTab, setActiveTab] = useState("Chat");
  const [sharedNotes, setSharedNotes] = useState("// Document your session insights here...\n\n");
  const [sharedFiles] = useState([
    { name: "resume_v2.pdf", size: "240 KB" },
    { name: "system_design_sketch.png", size: "1.2 MB" },
  ]);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [aiSummary, setAiSummary] = useState("");
  const [summarizing, setSummarizing] = useState(false);

  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

  const transitionTo = useCallback((next, errorMessage) => {
    const from = callStateRef.current;
    if (from === next) return true;
    if (!canTransition(from, next)) {
      console.warn("[WebRTC] blocked transition", { from, next });
      return false;
    }
    callStateRef.current = next;
    setCallState(next);
    if (errorMessage) setCallError(errorMessage);
    return true;
  }, []);

  const clearTimer = (ref) => {
    if (ref.current) {
      clearTimeout(ref.current);
      ref.current = null;
    }
  };

  const stopCountdown = () => {
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    deadlineRef.current = null;
    setSecondsLeft(null);
  };

  const startCountdown = (ms) => {
    stopCountdown();
    deadlineRef.current = Date.now() + ms;
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
      setSecondsLeft(left);
    };
    tick();
    countdownTimerRef.current = setInterval(tick, 250);
  };

  const failCall = useCallback(
    (message) => {
      if (endingRef.current) return;
      transitionTo(CallState.FAILED, message);
      handleEndCallRef.current?.({ emitEvent: true });
    },
    [transitionTo],
  );

  const armAcceptWait = useCallback(() => {
    clearTimer(acceptTimerRef);
    startCountdown(ACCEPT_WAIT_MS);
    acceptTimerRef.current = setTimeout(() => {
      if (isPreConnect(callStateRef.current) && callStateRef.current === CallState.CALLING) {
        failCall("Call timed out — the other party did not answer.");
      }
    }, ACCEPT_WAIT_MS);
  }, [failCall]);

  const armNegotiateTimeout = useCallback(() => {
    clearTimer(acceptTimerRef);
    clearTimer(negotiateTimerRef);
    startCountdown(NEGOTIATE_TIMEOUT_MS);
    negotiateTimerRef.current = setTimeout(() => {
      const state = callStateRef.current;
      if (
        state === CallState.ACCEPTED ||
        state === CallState.NEGOTIATING ||
        state === CallState.CONNECTING
      ) {
        failCall("Connection stalled during WebRTC negotiation. Please try again.");
      }
    }, NEGOTIATE_TIMEOUT_MS);
  }, [failCall]);

  const armRecoveryTimeout = useCallback(() => {
    clearTimer(recoveryTimerRef);
    startCountdown(RECOVERY_GRACE_MS);
    recoveryTimerRef.current = setTimeout(() => {
      if (callStateRef.current === CallState.DISCONNECTED) {
        failCall("Connection lost. Please try again.");
      }
    }, RECOVERY_GRACE_MS);
  }, [failCall]);

  const trackSnapshot = (stream, kind) => {
    const track = stream?.getTracks?.().find((t) => t.kind === kind);
    if (!track) return "missing";
    return `${track.readyState}${track.enabled ? "" : "/disabled"}`;
  };

  const refreshDiagnostics = useCallback(async () => {
    const pc = pcRef.current;
    if (pc) {
      const type = await getSelectedIceCandidateType(pc);
      if (type) selectedCandidateTypeRef.current = type;
    }
    // Only update React state when the diagnostics panel is actually visible,
    // so ICE callbacks don't trigger re-renders (and cascade identity changes)
    // while the panel is closed.
    if (!showDiagnosticsRef.current) return;
    const socket = getSocket();
    const local = localStreamRef.current;
    const remote = remoteStreamRef.current;
    setDiagnostics({
      protocol: window.location.protocol,
      isSecureContext: window.isSecureContext,
      mediaDevicesAvailable: !!navigator.mediaDevices,
      socketConnected: !!socket?.connected,
      socketId: socket?.id || null,
      socketTransport: socket?.io?.engine?.transport?.name || null,
      callId: callIdRef.current,
      signalingState: pc?.signalingState || null,
      iceGatheringState: pc?.iceGatheringState || null,
      iceConnectionState: pc?.iceConnectionState || null,
      connectionState: pc?.connectionState || null,
      localAudio: trackSnapshot(local, "audio"),
      localVideo: trackSnapshot(local, "video"),
      remoteAudio: trackSnapshot(remote, "audio"),
      remoteVideo: trackSnapshot(remote, "video"),
      selectedCandidateType: selectedCandidateTypeRef.current,
      iceErrors: iceErrorsRef.current.slice(-5),
    });
  }, []);

  const tryMarkConnected = useCallback(() => {
    const pc = pcRef.current;
    if (!pc || endingRef.current) return;
    if (pc.connectionState !== "connected") return;
    const remote = remoteStreamRef.current;
    const hasRemoteMedia = Boolean(remote && remote.getTracks().some((t) => t.readyState === "live"));
    if (!hasRemoteMedia) return;

    clearTimer(negotiateTimerRef);
    clearTimer(recoveryTimerRef);
    stopCountdown();
    transitionTo(CallState.CONNECTED);
    setRemoteConnected(true);

    if (!connectedEmittedRef.current && callIdRef.current) {
      connectedEmittedRef.current = true;
      const socket = getSocket();
      socket?.emit("webrtc:call-connected", { callId: callIdRef.current });
      socket?.emit("webrtc:connected", { callId: callIdRef.current });
    }
    refreshDiagnostics();
  }, [refreshDiagnostics, transitionTo]); // both stable ([] deps)

  const processPendingIceCandidates = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || !remoteDescriptionSetRef.current || endingRef.current) return;
    const queued = pendingIceCandidatesRef.current;
    pendingIceCandidatesRef.current = [];
    for (const item of queued) {
      if (item.callId !== callIdRef.current) continue;
      try {
        await pc.addIceCandidate(item.candidate ? new RTCIceCandidate(item.candidate) : null);
      } catch (err) {
        iceErrorsRef.current.push(err.message || String(err));
        console.error("[WebRTC] failed-to-add-queued-ice-candidate:", err);
      }
    }
  }, []);

  const createPeerConnection = useCallback(() => {
    const pc = new RTCPeerConnection(ICE_SERVERS);
    const socket = getSocket();

    pc.onicecandidate = (event) => {
      if (endingRef.current) return;
      if (!socket || !callIdRef.current) return;
      socket.emit("webrtc:ice-candidate", {
        callId: callIdRef.current,
        candidate: event.candidate ? event.candidate.toJSON() : null,
      });
    };

    pc.ontrack = (event) => {
      const stream = event.streams?.[0] || new MediaStream([event.track]);
      if (remoteStreamRef.current && remoteStreamRef.current !== stream) {
        stream.getTracks().forEach((t) => {
          if (!remoteStreamRef.current.getTracks().some((x) => x.id === t.id)) {
            remoteStreamRef.current.addTrack(t);
          }
        });
      } else {
        remoteStreamRef.current = stream;
      }
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStreamRef.current;
      setRemoteConnected(true);
      tryMarkConnected();
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (endingRef.current) return;
      if (state === "connecting") {
        transitionTo(CallState.CONNECTING);
      } else if (state === "connected") {
        tryMarkConnected();
      } else if (state === "disconnected") {
        transitionTo(CallState.DISCONNECTED);
        armRecoveryTimeout();
      } else if (state === "failed") {
        failCall("ICE connection failed. If you are on different networks, a TURN server is required.");
      } else if (state === "closed" && !endingRef.current) {
        transitionTo(CallState.ENDED);
      }
      refreshDiagnostics();
    };

    pc.oniceconnectionstatechange = () => {
      if (endingRef.current) return;
      if (pc.iceConnectionState === "failed") {
        failCall("ICE connection failed.");
      } else if (pc.iceConnectionState === "disconnected") {
        transitionTo(CallState.DISCONNECTED);
        armRecoveryTimeout();
      } else if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
        tryMarkConnected();
      }
      refreshDiagnostics();
    };

    pc.onicegatheringstatechange = () => refreshDiagnostics();
    pc.onsignalingstatechange = () => refreshDiagnostics();

    return pc;
    // All deps are stable (have [] or only stable deps), so this callback
    // identity never changes — the main call-setup effect won't re-run.
  }, [armRecoveryTimeout, failCall, refreshDiagnostics, transitionTo, tryMarkConnected]);
  createPeerConnectionRef.current = createPeerConnection;

  useEffect(() => {
    setActiveCallFlag(true);
    return () => setActiveCallFlag(false);
  }, []);

  useEffect(() => {
    if (!remoteConnected) return;
    const el = remoteVideoRef.current;
    const stream = remoteStreamRef.current;
    if (el && stream) {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      el.play?.().catch(() => {
        setCallError((prev) => prev || "Click video area to enable remote audio/video playback.");
      });
    }
  }, [remoteConnected]);

  useEffect(() => {
    let timer;
    if (callState === CallState.CONNECTED) {
      timer = setInterval(() => setCallTime((t) => t + 1), 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [callState]);

  useEffect(() => {
    if (!showDiagnostics) return undefined;
    refreshDiagnostics();
    const id = setInterval(refreshDiagnostics, 1000);
    return () => clearInterval(id);
  }, [showDiagnostics, refreshDiagnostics]);

  const stopLocalTracks = (kinds = ["audio", "video"]) => {
    localStreamRef.current?.getTracks().forEach((t) => {
      if (kinds.includes(t.kind)) t.stop();
    });
    screenTrackRef.current?.stop();
    screenTrackRef.current = null;
  };

  const handleEndCall = useCallback(
    ({ emitEvent = true } = {}) => {
      if (endingRef.current) return;
      endingRef.current = true;
      transitionTo(CallState.ENDING);

      clearTimer(acceptTimerRef);
      clearTimer(negotiateTimerRef);
      clearTimer(recoveryTimerRef);
      stopCountdown();

      const socket = getSocket();
      const callId = callIdRef.current;
      if (emitEvent && socket && callId) {
        socket.emit("webrtc:call-ended", { callId });
      }

      stopLocalTracks();
      if (localVideoRef.current) localVideoRef.current.srcObject = null;
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
      remoteStreamRef.current = null;
      localStreamRef.current = null;

      if (pcRef.current) {
        try {
          pcRef.current.onicecandidate = null;
          pcRef.current.ontrack = null;
          pcRef.current.onconnectionstatechange = null;
          pcRef.current.oniceconnectionstatechange = null;
          pcRef.current.close();
        } catch {
          /* already closed */
        }
        pcRef.current = null;
      }

      pendingIceCandidatesRef.current = [];
      remoteDescriptionSetRef.current = false;
      callIdRef.current = null;
      connectedEmittedRef.current = false;
      setRemoteConnected(false);
      setScreenSharing(false);
      transitionTo(CallState.ENDED);
      setTimeout(() => onClose?.(), 400);
    },
    [onClose, transitionTo],
  );

  handleEndCallRef.current = handleEndCall;

  useEffect(() => {
    const socket = getSocket();
    if (!socket) {
      setCallError("Not connected to signaling. Refresh and try again.");
      transitionTo(CallState.FAILED);
      return undefined;
    }

    if (isInsecureContext()) {
      setCallError(INSECURE_CONTEXT_MESSAGE);
      transitionTo(CallState.FAILED);
      return undefined;
    }

    // Don't set callIdRef synchronously, it breaks React StrictMode!
    // It will be set inside startCallee if it actually executes.

    let isMounted = true;
    endingRef.current = false;

    const sameCall = (callId) => !callIdRef.current || !callId || callIdRef.current === callId;

    const startCaller = async () => {
      try {
        transitionTo(CallState.CALLING);
        const stream = await safeGetUserMedia({ video: true, audio: true }, { isMobile });
        if (!isMounted || endingRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;
        const pc = createPeerConnectionRef.current();
        pcRef.current = pc;
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
        socket.emit("webrtc:call-request", {
          calleeId: targetUserId,
          sessionId: session?.id,
        });
        armAcceptWait();
        refreshDiagnostics();
      } catch (err) {
        if (incomingCallId) {
          socket.emit("webrtc:call-rejected", { callId: incomingCallId });
        }
        setCallError(mediaErrorMessage(err, { isMobile }));
        transitionTo(CallState.FAILED);
      }
    };

    const startCallee = async () => {
      try {
        callIdRef.current = incomingCallId;
        transitionTo(CallState.RINGING);
        const stream = await safeGetUserMedia({ video: true, audio: true }, { isMobile });
        if (!isMounted || endingRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;
        const pc = createPeerConnectionRef.current();
        pcRef.current = pc;
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
        transitionTo(CallState.ACCEPTED);
        socket.emit("webrtc:call-accepted", { callId: incomingCallId });
        armNegotiateTimeout();
        refreshDiagnostics();
      } catch (err) {
        if (incomingCallId) {
          socket.emit("webrtc:call-rejected", { callId: incomingCallId });
        }
        setCallError(mediaErrorMessage(err, { isMobile }));
        transitionTo(CallState.FAILED);
      }
    };

    const onCallInitiated = ({ callId }) => {
      if (!isMounted) return;
      callIdRef.current = callId;
      refreshDiagnostics();
    };

    const onCallAccepted = async ({ callId }) => {
      if (!isMounted || !sameCall(callId)) return;
      callIdRef.current = callId;
      if (!pcRef.current) {
        failCall("Connection error. Please try again.");
        return;
      }
      if (pcRef.current.signalingState !== "stable") return;
      try {
        transitionTo(CallState.ACCEPTED);
        transitionTo(CallState.NEGOTIATING);
        armNegotiateTimeout();
        const offer = await pcRef.current.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: true,
        });
        await pcRef.current.setLocalDescription(offer);
        socket.emit("webrtc:offer", { sdp: offer, callId });
      } catch (err) {
        failCall("Failed to create a WebRTC offer.");
      }
    };

    const onOffer = async ({ sdp, callId }) => {
      if (!isMounted || !sameCall(callId) || endingRef.current) return;
      callIdRef.current = callId;
      if (!pcRef.current) return;
      try {
        if (pcRef.current.signalingState !== "stable") return;
        transitionTo(CallState.NEGOTIATING);
        armNegotiateTimeout();
        await pcRef.current.setRemoteDescription(new RTCSessionDescription(sdp));
        remoteDescriptionSetRef.current = true;
        const answer = await pcRef.current.createAnswer();
        await pcRef.current.setLocalDescription(answer);
        socket.emit("webrtc:answer", { sdp: answer, callId });
        await processPendingIceCandidates();
        transitionTo(CallState.CONNECTING);
      } catch (err) {
        failCall("Failed to answer the WebRTC offer.");
      }
    };

    const onAnswer = async ({ sdp, callId }) => {
      if (!isMounted || !sameCall(callId) || endingRef.current) return;
      try {
        if (!pcRef.current || pcRef.current.signalingState === "stable") return;
        await pcRef.current.setRemoteDescription(new RTCSessionDescription(sdp));
        remoteDescriptionSetRef.current = true;
        await processPendingIceCandidates();
        transitionTo(CallState.CONNECTING);
      } catch (err) {
        failCall("Failed to apply the WebRTC answer.");
      }
    };

    const onIceCandidate = async ({ candidate, callId }) => {
      if (!isMounted || !sameCall(callId) || endingRef.current) return;
      const item = { callId: callId || callIdRef.current, candidate };
      if (!pcRef.current || !remoteDescriptionSetRef.current) {
        pendingIceCandidatesRef.current.push(item);
        return;
      }
      try {
        await pcRef.current.addIceCandidate(candidate ? new RTCIceCandidate(candidate) : null);
      } catch (err) {
        iceErrorsRef.current.push(err.message || String(err));
        console.error("[WebRTC] failed-to-add-ice-candidate:", err);
      }
    };

    const onCallEnded = ({ callId, reason }) => {
      if (!sameCall(callId)) return;
      if (reason === "timeout") setCallError("Call timed out — no answer from the other party.");
      if (reason === "rejected") setCallError("The other party declined the call.");
      if (reason === "peer-disconnected") setCallError("The other party disconnected.");
      handleEndCall({ emitEvent: false });
    };

    const onCallRejected = ({ callId }) => {
      if (!sameCall(callId)) return;
      setCallError("The other party declined the call.");
      handleEndCall({ emitEvent: false });
    };

    const onCallError = ({ message }) => {
      clearTimer(acceptTimerRef);
      clearTimer(negotiateTimerRef);
      clearTimer(recoveryTimerRef);
      stopCountdown();
      stopLocalTracks();
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
      setCallError(message || "Call failed. Please try again.");
      transitionTo(CallState.FAILED);
    };

    const onChatMessage = (payload) => {
      if (!payload || payload.callId !== callIdRef.current) return;
      if (payload.senderId === user.id) return;
      setChatMessages((prev) => [
        ...prev,
        {
          senderId: payload.senderId,
          senderName: payload.senderName,
          text: payload.text,
          timestamp: payload.timestamp,
        },
      ]);
    };

    socket.on("webrtc:call-initiated", onCallInitiated);
    socket.on("webrtc:call-accepted", onCallAccepted);
    socket.on("webrtc:offer", onOffer);
    socket.on("webrtc:answer", onAnswer);
    socket.on("webrtc:ice-candidate", onIceCandidate);
    socket.on("webrtc:call-ended", onCallEnded);
    socket.on("webrtc:call-rejected", onCallRejected);
    socket.on("webrtc:call-error", onCallError);
    socket.on("webrtc:chat-message", onChatMessage);

    const startId = setTimeout(() => {
      if (!isMounted) return;
      if (isInitiator) startCaller();
      else if (incomingCallId) startCallee();
    }, 50);

    const onPageHide = () => {
      if (callIdRef.current && !endingRef.current) {
        socket.emit("webrtc:call-ended", { callId: callIdRef.current });
      }
    };
    window.addEventListener("pagehide", onPageHide);

    return () => {
      isMounted = false;
      clearTimeout(startId);
      clearTimer(acceptTimerRef);
      clearTimer(negotiateTimerRef);
      clearTimer(recoveryTimerRef);
      stopCountdown();
      window.removeEventListener("pagehide", onPageHide);
      socket.off("webrtc:call-initiated", onCallInitiated);
      socket.off("webrtc:call-accepted", onCallAccepted);
      socket.off("webrtc:offer", onOffer);
      socket.off("webrtc:answer", onAnswer);
      socket.off("webrtc:ice-candidate", onIceCandidate);
      socket.off("webrtc:call-ended", onCallEnded);
      socket.off("webrtc:call-rejected", onCallRejected);
      socket.off("webrtc:call-error", onCallError);
      socket.off("webrtc:chat-message", onChatMessage);
      if (callIdRef.current && !endingRef.current) {
        socket.emit("webrtc:call-ended", { callId: callIdRef.current });
      }
      endingRef.current = true;
      stopLocalTracks();
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUserId, session, isInitiator, incomingCallId]);

  const toggleMute = () => {
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !track.enabled;
    });
    setMuted((m) => !m);
  };

  const toggleVideo = () => {
    localStreamRef.current?.getVideoTracks().forEach((track) => {
      track.enabled = !track.enabled;
    });
    setVideoOff((v) => !v);
  };

  const restoreCamera = async () => {
    const camStream = await safeGetUserMedia({ video: true, audio: false }, { isMobile });
    const camTrack = camStream.getVideoTracks()[0];
    const sender =
      pcRef.current?.getSenders().find((s) => s.track?.kind === "video") ||
      pcRef.current?.getTransceivers?.().find((t) => t.receiver?.track?.kind === "video")?.sender;
    if (sender) await sender.replaceTrack(camTrack);
    localStreamRef.current?.getVideoTracks().forEach((t) => t.stop());
    screenTrackRef.current?.stop();
    screenTrackRef.current = null;
    const audioTracks = localStreamRef.current?.getAudioTracks() || [];
    const newStream = new MediaStream([camTrack, ...audioTracks]);
    localStreamRef.current = newStream;
    if (localVideoRef.current) localVideoRef.current.srcObject = newStream;
    setVideoOff(false);
    setScreenSharing(false);
  };

  const toggleScreenShare = async () => {
    if (isMobile) {
      setCallError("Screen sharing is not supported on mobile browsers. Use a desktop browser.");
      return;
    }
    if (screenSharing) {
      try {
        await restoreCamera();
      } catch (err) {
        setCallError(mediaErrorMessage(err, { isMobile }));
      }
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setCallError("Screen sharing is not supported in this browser.");
      return;
    }
    try {
      const screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: "always" },
        audio: false,
      });
      const screenTrack = screenStream.getVideoTracks()[0];
      screenTrackRef.current = screenTrack;
      const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === "video");
      if (sender) await sender.replaceTrack(screenTrack);
      localStreamRef.current?.getVideoTracks().forEach((t) => t.stop());
      const newStream = new MediaStream([
        screenTrack,
        ...(localStreamRef.current?.getAudioTracks() || []),
      ]);
      localStreamRef.current = newStream;
      if (localVideoRef.current) localVideoRef.current.srcObject = newStream;
      screenTrack.onended = () => {
        restoreCamera().catch((err) => setCallError(mediaErrorMessage(err, { isMobile })));
      };
      setScreenSharing(true);
    } catch (err) {
      if (err.name !== "NotAllowedError") setCallError(mediaErrorMessage(err, { isMobile }));
    }
  };

  const handleSendCallChat = (e) => {
    e.preventDefault();
    const text = chatInput.trim().slice(0, 2000);
    if (!text || !callIdRef.current) return;
    const socket = getSocket();
    setChatMessages((prev) => [
      ...prev,
      {
        senderId: user.id,
        senderName: user.fullName,
        text,
        timestamp: new Date().toISOString(),
      },
    ]);
    socket?.emit("webrtc:chat-message", { callId: callIdRef.current, text });
    setChatInput("");
  };

  const handleGenerateSummary = () => {
    setSummarizing(true);
    setActiveTab("AI Summary");
    setTimeout(() => {
      setAiSummary(
        "• Discussed system architecture bottleneck in resume_v2.pdf.\n" +
          "• Defined action items to explore Redis caching for high load.\n" +
          "• Scheduled next mock coding interview session.",
      );
      setSummarizing(false);
    }, 1500);
  };

  const formatTime = (secs) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60).toString().padStart(2, "0");
    const s = (secs % 60).toString().padStart(2, "0");
    return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
  };

  const statusText = () => {
    if (callState === CallState.CONNECTED) return `Live · ${formatTime(callTime)}`;
    if (callState === CallState.FAILED) return "Connection failed";
    if (callState === CallState.ENDED || callState === CallState.ENDING) return "Call ended";
    if (callState === CallState.DISCONNECTED) {
      return `Reconnecting...${secondsLeft != null ? ` (${secondsLeft}s)` : ""}`;
    }
    if (secondsLeft != null) return `Connecting... (${secondsLeft}s)`;
    return "Connecting...";
  };

  const liveDot = isLiveMedia(callState) && callState === CallState.CONNECTED;
  const togglePip = async () => {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setPip(false);
      } else if (remoteVideoRef.current) {
        await remoteVideoRef.current.requestPictureInPicture();
        setPip(true);
      }
    } catch (err) {
      console.error("PiP failed", err);
    }
  };

  const initials = (name) =>
    name?.split(" ").map((n) => n[0]).join("").substring(0, 2).toUpperCase() || "?";

  return (
    <div
      className="video-call-light-mode"
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        maxWidth: "100vw",
        minHeight: "100vh",
        overflowX: "hidden",
        background: "#f8fafc",
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        fontFamily: "var(--font-sans)",
      }}
    >
      {isInsecureContext() && (
        <div
          style={{
            background: "#991b1b",
            color: "#fff",
            padding: "10px 16px",
            fontSize: "0.85rem",
            fontWeight: 600,
          }}
        >
          {INSECURE_CONTEXT_MESSAGE}
        </div>
      )}

      <div
        className="vc-topbar"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "12px 16px",
          borderBottom: "1px solid rgba(0,0,0,0.1)",
          background: "rgba(255,255,255,0.9)",
          backdropFilter: "blur(12px)",
          flexWrap: "wrap",
          gap: "8px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
          <div
            style={{
              width: "8px",
              height: "8px",
              borderRadius: "50%",
              flexShrink: 0,
              background: liveDot ? "#10B981" : "#F59E0B",
              boxShadow: liveDot ? "0 0 8px #10B981" : "0 0 8px #F59E0B",
              animation: liveDot ? "none" : "pulse 1.5s infinite",
            }}
          />
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontFamily: "var(--font-display)",
                fontWeight: 700,
                fontSize: "0.95rem",
                color: "#1e293b",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {session?.title || `Session with ${targetName}`}
            </div>
            <div style={{ fontSize: "0.72rem", color: "rgba(0,0,0,0.6)" }}>{statusText()}</div>
            {callError && (
              <div
                style={{
                  fontSize: "0.7rem",
                  color: "#dc2626",
                  marginTop: "4px",
                  maxWidth: "420px",
                }}
              >
                {callError}
              </div>
            )}
          </div>
        </div>
        <div className="vc-topbar-actions" style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <button
            onClick={handleGenerateSummary}
            disabled={summarizing}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "6px",
              background: "linear-gradient(135deg, var(--color-primary), #7c3aed)",
              border: "none",
              borderRadius: "999px",
              padding: "7px 12px",
              cursor: summarizing ? "default" : "pointer",
              color: "#FFF",
              fontSize: "0.76rem",
              fontWeight: 600,
              opacity: summarizing ? 0.7 : 1,
              whiteSpace: "nowrap",
            }}
          >
            <Sparkles size={13} />
            <span className="vc-ai-label">{summarizing ? "Analyzing..." : "AI Session Summary"}</span>
          </button>
          <button
            onClick={() => setShowDiagnostics(!showDiagnostics)}
            style={{
              background: "rgba(255,255,255,0.1)",
              border: "none",
              borderRadius: "8px",
              padding: "8px",
              cursor: "pointer",
              color: "#1e293b",
              fontSize: "0.7rem",
            }}
            title="Development Diagnostics"
          >
            🔧
          </button>
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            style={{
              background: "rgba(255,255,255,0.1)",
              border: "none",
              borderRadius: "8px",
              padding: "8px",
              cursor: "pointer",
              color: "#1e293b",
            }}
          >
            {sidebarOpen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
          <button
            onClick={() => handleEndCall()}
            style={{
              background: "#EF4444",
              border: "none",
              borderRadius: "8px",
              padding: "8px 16px",
              cursor: "pointer",
              color: "#FFF",
              fontFamily: "var(--font-display)",
              fontWeight: 700,
              fontSize: "0.8rem",
            }}
          >
            <PhoneOff size={16} style={{ marginRight: "6px" }} />
            End
          </button>
        </div>
      </div>

      {showDiagnostics && (
        <div
          style={{
            position: "fixed",
            top: "80px",
            right: "16px",
            zIndex: 10000,
            background: "rgba(0,0,0,0.9)",
            color: "#0f0",
            padding: "16px",
            borderRadius: "8px",
            fontFamily: "monospace",
            fontSize: "0.75rem",
            maxWidth: "380px",
            maxHeight: "480px",
            overflowY: "auto",
            border: "1px solid #0f0",
          }}
        >
          <div style={{ fontWeight: "bold", marginBottom: "8px" }}>WebRTC Diagnostics</div>
          <div>URL protocol: {diagnostics.protocol}</div>
          <div>isSecureContext: {diagnostics.isSecureContext ? "yes" : "no"}</div>
          <div>mediaDevices: {diagnostics.mediaDevicesAvailable ? "yes" : "no"}</div>
          <div>Socket connected: {diagnostics.socketConnected ? "yes" : "no"}</div>
          <div>Socket id: {diagnostics.socketId || "n/a"}</div>
          <div>Socket transport: {diagnostics.socketTransport || "n/a"}</div>
          <div>callId: {diagnostics.callId || "n/a"}</div>
          <div>signalingState: {diagnostics.signalingState || "n/a"}</div>
          <div>iceGatheringState: {diagnostics.iceGatheringState || "n/a"}</div>
          <div>iceConnectionState: {diagnostics.iceConnectionState || "n/a"}</div>
          <div>connectionState: {diagnostics.connectionState || "n/a"}</div>
          <div>local audio: {diagnostics.localAudio || "n/a"}</div>
          <div>local video: {diagnostics.localVideo || "n/a"}</div>
          <div>remote audio: {diagnostics.remoteAudio || "n/a"}</div>
          <div>remote video: {diagnostics.remoteVideo || "n/a"}</div>
          <div>selected ICE type: {diagnostics.selectedCandidateType || "n/a"} (host / srflx / relay)</div>
          {diagnostics.iceErrors?.length > 0 && (
            <div>ICE errors: {diagnostics.iceErrors.join(" | ")}</div>
          )}
        </div>
      )}

      <div className="vc-body" style={{ flex: 1, display: "flex", minHeight: 0, overflow: "hidden" }}>
        <div
          className="vc-video-grid"
          style={{
            flex: 1,
            display: "grid",
            gridTemplateColumns: remoteConnected ? "1fr 1fr" : "1fr",
            gap: "12px",
            padding: "12px",
            minHeight: 0,
          }}
        >
          {remoteConnected && (
            <div
              style={{
                position: "relative",
                borderRadius: "20px",
                overflow: "hidden",
                background: "#e2e8f0",
                border: "1px solid rgba(0,0,0,0.1)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                style={{ width: "100%", height: "100%", objectFit: "cover", position: "absolute", inset: 0 }}
              />
              <div
                style={{
                  position: "absolute",
                  bottom: "16px",
                  left: "16px",
                  background: "rgba(255,255,255,0.9)",
                  padding: "4px 12px",
                  borderRadius: "999px",
                  fontSize: "0.82rem",
                  color: "#1e293b",
                }}
              >
                {targetName}
              </div>
            </div>
          )}

          {/* Local Video */}
          <div
            className={`vc-local-container${remoteConnected ? ' pip-mobile' : ''}`}
            style={{
              position: "relative",
              borderRadius: "16px",
              overflow: "hidden",
              background: "#d1d5db",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 4px 12px rgba(0,0,0,0.05)",
            }}
          >
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                position: "absolute",
                inset: 0,
                display: videoOff ? "none" : "block",
                transform: "scaleX(-1)",
              }}
            />
            {videoOff && (
              <div style={{ textAlign: "center" }}>
                <div
                  style={{
                    width: "80px",
                    height: "80px",
                    borderRadius: "50%",
                    background: "linear-gradient(135deg, var(--color-primary), #7c3aed)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "2rem",
                    fontWeight: 700,
                    color: "#FFF",
                    margin: "0 auto 12px",
                  }}
                >
                  {initials(user.fullName)}
                </div>
                <div style={{ color: "rgba(0,0,0,0.5)", fontSize: "0.85rem" }}>Camera Off</div>
              </div>
            )}
            {isPreConnect(callState) && !remoteConnected && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(255,255,255,0.9)",
                }}
              >
                <div
                  style={{
                    width: "80px",
                    height: "80px",
                    borderRadius: "50%",
                    background: "linear-gradient(135deg, var(--color-secondary), #0891b2)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "2rem",
                    fontWeight: 700,
                    color: "#FFF",
                    animation: "ringPulse 1.5s infinite",
                    marginBottom: "16px",
                  }}
                >
                  {initials(targetName)}
                </div>
                <div style={{ color: "#1e293b", fontSize: "1.1rem", fontWeight: 600 }}>
                  {callState === CallState.RINGING ? `Incoming from ${targetName}` : `Calling ${targetName}...`}
                </div>
                <div style={{ color: "rgba(0,0,0,0.5)", fontSize: "0.85rem", marginTop: "6px" }}>
                  {secondsLeft != null ? `${secondsLeft}s remaining` : "Waiting to connect"}
                </div>
              </div>
            )}
            <div
              style={{
                position: "absolute",
                bottom: "16px",
                left: "16px",
                background: "rgba(255,255,255,0.9)",
                padding: "4px 12px",
                borderRadius: "999px",
                fontSize: "0.82rem",
                color: "#1e293b",
                display: "flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              {muted && <MicOff size={12} color="#EF4444" />}
              You ({user.fullName}){handRaised && " ✋"}
            </div>
          </div>
        </div>

        {sidebarOpen && (
          <div
            className="vc-sidebar"
            style={{
              width: "320px",
              flexShrink: 0,
              display: "flex",
              flexDirection: "column",
              borderLeft: "1px solid rgba(0,0,0,0.1)",
              background: "rgba(255,255,255,0.95)",
            }}
          >
            <div style={{ display: "flex", borderBottom: "1px solid rgba(0,0,0,0.1)" }}>
              {["Chat", "Notes", "AI Summary", "Files"].map((tab) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  style={{
                    flex: 1,
                    padding: "12px 4px",
                    background: "transparent",
                    border: "none",
                    borderBottom: activeTab === tab ? "2px solid var(--color-primary)" : "2px solid transparent",
                    color: activeTab === tab ? "#1e293b" : "rgba(0,0,0,0.5)",
                    fontSize: "0.72rem",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {tab}
                </button>
              ))}
            </div>
            <div style={{ flex: 1, padding: "16px", overflowY: "auto", display: "flex", flexDirection: "column", minHeight: 0 }}>
              {activeTab === "Chat" && (
                <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
                  <div style={{ fontSize: "0.72rem", color: "rgba(0,0,0,0.45)", marginBottom: "8px" }}>
                    Ephemeral in-call chat — messages are not saved after the call.
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px", flex: 1, overflowY: "auto", marginBottom: "12px" }}>
                    {chatMessages.length === 0 && (
                      <div style={{ color: "rgba(0,0,0,0.4)", fontSize: "0.8rem", textAlign: "center", marginTop: "20px" }}>
                        No messages yet
                      </div>
                    )}
                    {chatMessages.map((m, i) => {
                      const isOwnMessage = m.senderId === user.id;
                      return (
                        <div
                          key={`${m.timestamp}-${i}`}
                          style={{
                            fontSize: "0.82rem",
                            padding: "8px 10px",
                            background: isOwnMessage ? "var(--color-primary)" : "rgba(0,0,0,0.05)",
                            borderRadius: "8px",
                            color: isOwnMessage ? "#FFF" : "#1e293b",
                            alignSelf: isOwnMessage ? "flex-end" : "flex-start",
                            maxWidth: "80%",
                          }}
                        >
                          {!isOwnMessage && (
                            <strong style={{ color: "var(--color-primary)" }}>{m.senderName}:</strong>
                          )}{" "}
                          {m.text}
                        </div>
                      );
                    })}
                  </div>
                  <form onSubmit={handleSendCallChat} style={{ display: "flex", gap: "8px" }}>
                    <input
                      type="text"
                      placeholder="Message this call..."
                      value={chatInput}
                      maxLength={2000}
                      onChange={(e) => setChatInput(e.target.value)}
                      style={{
                        flex: 1,
                        height: "36px",
                        padding: "0 10px",
                        borderRadius: "8px",
                        border: "1px solid rgba(0,0,0,0.1)",
                        background: "rgba(0,0,0,0.02)",
                        color: "#1e293b",
                        fontSize: "0.82rem",
                      }}
                    />
                    <button
                      type="submit"
                      style={{
                        padding: "0 14px",
                        height: "36px",
                        borderRadius: "8px",
                        border: "none",
                        background: "var(--color-primary)",
                        color: "#FFF",
                        fontSize: "0.82rem",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Send
                    </button>
                  </form>
                </div>
              )}
              {activeTab === "Notes" && (
                <textarea
                  value={sharedNotes}
                  onChange={(e) => setSharedNotes(e.target.value)}
                  style={{
                    flex: 1,
                    fontFamily: "monospace",
                    fontSize: "0.82rem",
                    resize: "none",
                    background: "rgba(0,0,0,0.02)",
                    border: "1px solid rgba(0,0,0,0.1)",
                    borderRadius: "8px",
                    color: "#1e293b",
                    padding: "12px",
                  }}
                />
              )}
              {activeTab === "AI Summary" && (
                <div style={{ fontSize: "0.82rem", lineHeight: 1.6 }}>
                  {aiSummary ? (
                    <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", color: "#1e293b" }}>{aiSummary}</pre>
                  ) : (
                    <p style={{ color: "rgba(0,0,0,0.4)" }}>Click AI Session Summary to generate a brief.</p>
                  )}
                </div>
              )}
              {activeTab === "Files" &&
                sharedFiles.map((file, i) => (
                  <div
                    key={i}
                    style={{
                      padding: "10px 14px",
                      background: "rgba(0,0,0,0.02)",
                      border: "1px solid rgba(0,0,0,0.1)",
                      borderRadius: "8px",
                      display: "flex",
                      justifyContent: "space-between",
                      marginBottom: "8px",
                    }}
                  >
                    <div>
                      <span style={{ fontSize: "0.85rem", fontWeight: 600, display: "block", color: "#1e293b" }}>
                        {file.name}
                      </span>
                      <span style={{ fontSize: "0.72rem", color: "rgba(0,0,0,0.4)" }}>{file.size}</span>
                    </div>
                    <Download size={14} />
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>

      <div
        className="vc-controls"
        style={{
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          gap: "10px",
          padding: "12px 16px",
          borderTop: "1px solid rgba(0,0,0,0.1)",
          background: "rgba(255,255,255,0.9)",
          flexWrap: "wrap",
        }}
      >
        <ControlBtn onClick={toggleMute} active={muted} activeColor="#EF4444" icon={muted ? <MicOff size={20} /> : <Mic size={20} />} label={muted ? "Unmute" : "Mute"} />
        <ControlBtn onClick={toggleVideo} active={videoOff} activeColor="#EF4444" icon={videoOff ? <VideoOff size={20} /> : <Video size={20} />} label={videoOff ? "Start Video" : "Stop Video"} />
        {!isMobile && (
          <ControlBtn
            onClick={toggleScreenShare}
            active={screenSharing}
            activeColor="var(--color-secondary)"
            icon={screenSharing ? <ScreenShareOff size={20} /> : <ScreenShare size={20} />}
            label={screenSharing ? "Stop Share" : "Share Screen"}
          />
        )}
        <ControlBtn onClick={() => setHandRaised((h) => !h)} active={handRaised} activeColor="var(--color-primary)" icon={<Hand size={20} />} label={handRaised ? "Lower Hand" : "Raise Hand"} />
        <button
          onClick={() => handleEndCall()}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "4px",
            background: "#EF4444",
            border: "none",
            borderRadius: "14px",
            padding: "14px 28px",
            cursor: "pointer",
            color: "#FFF",
            fontFamily: "var(--font-display)",
            fontWeight: 700,
            fontSize: "0.85rem",
          }}
        >
          <PhoneOff size={20} />
          Leave
        </button>
      </div>

      <style>{`
        @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }
        @keyframes ringPulse {
          0%, 100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(6,182,212,0.4); }
          50% { transform: scale(1.05); box-shadow: 0 0 0 20px rgba(6,182,212,0); }
        }
        @media (max-width: 768px) {
          .vc-topbar { padding: 8px 12px !important; box-sizing: border-box; }
          .vc-body { flex-direction: column !important; }
          .vc-video-grid { grid-template-columns: 1fr !important; padding: 8px !important; position: relative; }
          .vc-local-container.pip-mobile {
            position: absolute !important;
            bottom: 16px !important;
            right: 16px !important;
            width: 100px !important;
            height: 140px !important;
            z-index: 10 !important;
            box-shadow: 0 8px 24px rgba(0,0,0,0.3) !important;
            border: 2px solid white !important;
          }
          .vc-sidebar { width: 100% !important; max-height: 260px; border-left: none !important; border-top: 1px solid rgba(0,0,0,0.1); }
          .vc-controls { padding: 10px 8px !important; gap: 6px !important; flex-wrap: wrap !important; }
        }
        @media (max-width: 480px) { .vc-ai-label { display: none; } }
      `}</style>
    </div>
  );
}

function ControlBtn({ onClick, active, activeColor, icon, label }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "4px",
        background: active ? `${activeColor}15` : "rgba(0,0,0,0.05)",
        border: `1px solid ${active ? activeColor : "rgba(0,0,0,0.1)"}`,
        borderRadius: "12px",
        padding: "10px 14px",
        cursor: "pointer",
        color: active ? activeColor : "rgba(0,0,0,0.7)",
        fontSize: "0.72rem",
        minWidth: "60px",
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
