import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/useAuthStore';
import { Mail, Lock, Loader2 } from 'lucide-react';

export default function Login() {
  const navigate = useNavigate();
  const { login, loading } = useAuthStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await login(email, password);
      navigate('/dashboard');
    } catch (err) {
      setError(err.message || 'Login failed. Please try again.');
    }
  };

  return (
    <div className="auth-root">
      {/* LEFT PANEL */}
      <div className="auth-left">
        <svg className="auth-dotgrid" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="dots-login" x="0" y="0" width="24" height="24" patternUnits="userSpaceOnUse">
              <circle cx="1.5" cy="1.5" r="1.5" fill="rgba(255,255,255,0.07)" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#dots-login)" />
        </svg>

        <div className="auth-left-content">
          <div className="auth-logo">
            <div className="auth-logo-mark">M</div>
            <span className="auth-logo-text">MentorMatch</span>
          </div>

          <div className="auth-left-body">
            <h1 className="auth-left-heading">
              Unlock Your<br />
              <span className="auth-left-heading-accent">Full Potential</span><br />
              With Expert Mentors
            </h1>
            <p className="auth-left-sub">
              Join thousands of students who accelerated their careers through 1-on-1 mentorship.
            </p>

            <div className="auth-trust-list">
              {[
                { num: '1-on-1', label: 'Personal mentorship' },
                { num: 'Expert', label: 'Industry mentors' },
                { num: 'Career', label: 'Growth focused' },
              ].map(({ num, label }) => (
                <div key={label} className="auth-trust-item">
                  <span className="auth-trust-num">{num}</span>
                  <span className="auth-trust-label">{label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* RIGHT PANEL */}
      <div className="auth-right">
        <div className="auth-form-card">
          <div className="auth-form-header">
            <h2 className="auth-form-title">Welcome back</h2>
            <p className="auth-form-sub">Sign in to continue your mentorship journey</p>
          </div>

          {error && (
            <div className="auth-error">{error}</div>
          )}

          <form onSubmit={handleSubmit} className="auth-form">
            <div className="auth-field">
              <label className="auth-field-label" htmlFor="login-email">Email Address</label>
              <div className="auth-input-wrap">
                <Mail size={15} className="auth-input-icon" />
                <input
                  id="login-email"
                  type="email"
                  className="auth-input"
                  placeholder="you@example.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="auth-field">
              <label className="auth-field-label" htmlFor="login-password">Password</label>
              <div className="auth-input-wrap">
                <Lock size={15} className="auth-input-icon" />
                <input
                  id="login-password"
                  type="password"
                  className="auth-input"
                  placeholder="Your password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                />
              </div>
            </div>

            <button type="submit" className="auth-submit-btn" disabled={loading}>
              {loading
                ? <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} />
                : 'Sign In'}
            </button>
          </form>

          <p className="auth-footer-text">
            New to MentorMatch?{' '}
            <Link to="/signup" className="auth-footer-link">Create account</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
