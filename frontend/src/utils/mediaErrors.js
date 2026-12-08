export function isInsecureContext() {
  return typeof window !== 'undefined' && window.isSecureContext === false;
}

export const INSECURE_CONTEXT_MESSAGE =
  'This page is not using HTTPS, so the browser will not allow camera/microphone access. Open the app on http://localhost:3000 on this machine, or use a trusted HTTPS tunnel (for example Cloudflare Quick Tunnel) on your phone.';

/**
 * Map getUserMedia / getDisplayMedia errors to user-facing copy.
 * NotAllowedError is permission denied (browser prompt), not automatically OS settings.
 */
export function mediaErrorMessage(err, { isMobile = false } = {}) {
  if (!err) return 'Unable to access your camera or microphone.';
  if (err.userMessage) return err.userMessage;

  if (isInsecureContext()) return INSECURE_CONTEXT_MESSAGE;

  switch (err.name) {
    case 'NotAllowedError':
      return isMobile
        ? 'Camera/microphone permission was denied in the browser prompt. Allow access when Chrome asks, or enable Camera and Microphone for Chrome in Android settings, then reload.'
        : 'Camera/microphone permission was denied in the browser prompt. Allow access and try again.';
    case 'NotFoundError':
      return 'No camera or microphone was found on this device.';
    case 'NotReadableError':
      return 'Camera or microphone is already in use by another app or tab. Close other apps and try again.';
    case 'OverconstrainedError':
      return 'Your camera does not support the requested video constraints.';
    case 'SecurityError':
      return INSECURE_CONTEXT_MESSAGE;
    case 'AbortError':
      return 'Camera/microphone request was interrupted. Please try again.';
    case 'NotSupportedError':
      return err.message || 'This browser does not support camera/microphone access.';
    default:
      return err.message || 'Unable to access your camera or microphone. Please check permissions and try again.';
  }
}

export async function safeGetUserMedia(constraints = { video: true, audio: true }, { isMobile = false } = {}) {
  if (isInsecureContext()) {
    throw Object.assign(new Error(INSECURE_CONTEXT_MESSAGE), {
      name: 'SecurityError',
      userMessage: INSECURE_CONTEXT_MESSAGE,
    });
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error('Camera API not available'), {
      name: 'NotSupportedError',
      userMessage:
        'Camera/microphone access is not available in this browser. Use a current version of Chrome or Firefox over HTTPS (or localhost).',
    });
  }

  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    const canFallbackAudio =
      constraints.video &&
      (err.name === 'NotFoundError' ||
        err.name === 'NotReadableError' ||
        (isMobile && err.name === 'NotAllowedError'));
    if (canFallbackAudio) {
      try {
        return await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
      } catch {
        throw err;
      }
    }
    throw err;
  }
}
