import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/useAuthStore';
import { Mail, Lock, User, Loader2, GraduationCap, Briefcase } from 'lucide-react';

export default function Signup() {
  const navigate = useNavigate();
  const { signup } = useAuthStore();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('STUDENT');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await signup(fullName, email, password, role);
      navigate('/login');
    } catch (err) {
      setError(err.message || 'Signup failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-root">
      {/* LEFT PANEL */}
      <div className="auth-left">
        {/* Dot-grid SVG background */}
        <svg className="auth-dotgrid" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="dots" x="0" y="0" width="24" height="24" patternUnits="userSpaceOnUse">
              <circle cx="1.5" cy="1.5" r="1.5" fill="rgba(255,255,255,0.07)" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#dots)" />
        </svg>

        <div className="auth-left-content">
          {/* Logo */}
          <div className="auth-logo">
            <div className="auth-logo-mark">M</div>
            <span className="auth-logo-text">MentorMatch</span>
          </div>

          {/* Headline */}
          <div className="auth-left-body">
            <h1 className="auth-left-heading">
              Start Your<br />
              <span className="auth-left-heading-accent">Growth Journey</span><br />
              Today
            </h1>
            <p className="auth-left-sub">
              Whether you are a student looking for guidance or an expert ready to teach — we have a place for you.
            </p>

            {/* Trust indicators */}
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
            <h2 className="auth-form-title">Create your account</h2>
            <p className="auth-form-sub">Join MentorMatch and unlock your potential</p>
          </div>

          {/* Role Selection */}
          <div className="auth-role-group">
            <label className="auth-field-label">I am joining as...</label>
            <div className="auth-role-grid">
              {[
                { value: 'STUDENT', label: 'Student', sub: 'Find mentors & book sessions', icon: <GraduationCap size={20} /> },
                { value: 'MENTOR', label: 'Mentor', sub: 'Share knowledge & earn', icon: <Briefcase size={20} /> },
              ].map(({ value, label, sub, icon }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setRole(value)}
                  className={`auth-role-btn${role === value ? ' auth-role-btn--active' : ''}`}
                >
                  <span className="auth-role-icon">{icon}</span>
                  <span className="auth-role-label">{label}</span>
                  <span className="auth-role-sub">{sub}</span>
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="auth-error">{error}</div>
          )}

          <form onSubmit={handleSubmit} className="auth-form">
            <div className="auth-field">
              <label className="auth-field-label" htmlFor="signup-name">Full Name</label>
              <div className="auth-input-wrap">
                <User size={15} className="auth-input-icon" />
                <input
                  id="signup-name"
                  type="text"
                  className="auth-input"
                  placeholder="Your full name"
                  value={fullName}
                  onChange={e => setFullName(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="auth-field">
              <label className="auth-field-label" htmlFor="signup-email">Email Address</label>
              <div className="auth-input-wrap">
                <Mail size={15} className="auth-input-icon" />
                <input
                  id="signup-email"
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
              <label className="auth-field-label" htmlFor="signup-password">Password</label>
              <div className="auth-input-wrap">
                <Lock size={15} className="auth-input-icon" />
                <input
                  id="signup-password"
                  type="password"
                  className="auth-input"
                  placeholder="8+ chars, uppercase, number"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                  minLength={8}
                />
              </div>
            </div>

            <button type="submit" className="auth-submit-btn" disabled={loading}>
              {loading
                ? <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} />
                : `Create ${role === 'MENTOR' ? 'Mentor' : 'Student'} Account`}
            </button>
          </form>

          <p className="auth-footer-text">
            Already have an account?{' '}
            <Link to="/login" className="auth-footer-link">Sign in</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
