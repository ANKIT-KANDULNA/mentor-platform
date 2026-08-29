import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './index.css';

// NOTE: <React.StrictMode> is intentionally NOT enabled.
// StrictMode double-invokes effects in development. VideoCall.jsx performs
// async navigator.mediaDevices.getUserMedia() inside an effect; the double
// mount/unmount cycle re-enters getUserMedia() while the first call is still
// pending, causing the OS camera device to be acquired + released back-to-back
// (stale-track "Call ended... stopping tracks" logs and NotAllowedError/
// NotReadableError device contention). WebRTC/device effects are not safe to
// re-run, so StrictMode must stay off for this media-heavy app.
ReactDOM.createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>
);
