import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/axios';
import { useAuthStore } from '../store/useAuthStore';
import {
  User, GraduationCap, MapPin, BookOpen, Loader2, Save, CheckCircle2,
} from 'lucide-react';

/**
 * Student profile management page.
 * Allows students to view and edit their profile information.
 */
export default function StudentProfile() {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  // Form state - matches StudentProfile model fields
  const [currentClass, setCurrentClass] = useState('');
  const [interestedBranch, setInterestedBranch] = useState('');
  const [targetExam, setTargetExam] = useState('');
  const [city, setCity] = useState('');

  useEffect(() => {
    if (user?.role !== 'STUDENT') {
      navigate('/dashboard');
      return;
    }
    const load = async () => {
      try {
        const response = await api.get('/users/profile');
        const profile = response.data?.data;

        if (profile?.studentProfile) {
          setCurrentClass(profile.studentProfile.currentClass || '');
          setInterestedBranch(profile.studentProfile.interestedBranch || '');
          setTargetExam(profile.studentProfile.targetExam || '');
          setCity(profile.studentProfile.city || '');
        }
      } catch (err) {
        console.error('Failed to load profile:', err.message);
        setError(err.response?.data?.message || 'Failed to load profile');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [user, navigate]);

  const handleSave = async () => {
    setError(''); setSaving(true); setSuccess(false);
    try {
      await api.patch('/users/profile', {
        studentProfile: {
          currentClass,
          interestedBranch,
          targetExam,
          city,
        },
      });
      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: '100px 0' }}>
        <Loader2 size={40} style={{ animation: 'spin 1s linear infinite', color: 'var(--color-primary)' }} />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '720px', margin: '0 auto' }} className="animate-fade">
      {/* Header */}
      <div style={{ marginBottom: '32px' }}>
        <h1 style={{ fontSize: '2rem', margin: '0 0 6px' }}>
          Student Profile
        </h1>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', margin: 0 }}>
          Manage your student information to help mentors understand your goals
        </p>
      </div>

      {/* Alerts */}
      {error && (
        <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '10px', padding: '12px 16px', color: '#FCA5A5', fontSize: '0.875rem', marginBottom: '20px' }}>
          {error}
        </div>
      )}
      {success && (
        <div style={{ background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.3)', borderRadius: '10px', padding: '12px 16px', color: 'var(--status-success)', fontSize: '0.875rem', marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <CheckCircle2 size={18} /> Profile saved successfully!
        </div>
      )}

      {/* Profile Form */}
      <div className="glass-panel animate-scale" style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
        
        {/* Current Class */}
        <div className="input-group">
          <label className="input-label">Current Class / Year</label>
          <div style={{ position: 'relative' }}>
            <GraduationCap size={16} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input 
              type="text" 
              className="input-field" 
              style={{ width: '100%', paddingLeft: '44px' }}
              placeholder="e.g. 2nd Year, Final Year"
              value={currentClass} 
              onChange={e => setCurrentClass(e.target.value)} 
            />
          </div>
        </div>

        {/* Interested Branch */}
        <div className="input-group">
          <label className="input-label">Interested Branch / Field</label>
          <div style={{ position: 'relative' }}>
            <BookOpen size={16} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input 
              type="text" 
              className="input-field" 
              style={{ width: '100%', paddingLeft: '44px' }}
              placeholder="e.g. Computer Science, Data Science"
              value={interestedBranch} 
              onChange={e => setInterestedBranch(e.target.value)} 
            />
          </div>
        </div>

        {/* Target Exam */}
        <div className="input-group">
          <label className="input-label">Target Exam / Goal</label>
          <div style={{ position: 'relative' }}>
            <BookOpen size={16} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input 
              type="text" 
              className="input-field" 
              style={{ width: '100%', paddingLeft: '44px' }}
              placeholder="e.g. GATE, CAT, UPSC, Placement Prep"
              value={targetExam} 
              onChange={e => setTargetExam(e.target.value)} 
            />
          </div>
        </div>

        {/* City */}
        <div className="input-group">
          <label className="input-label">City / Location</label>
          <div style={{ position: 'relative' }}>
            <MapPin size={16} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input 
              type="text" 
              className="input-field" 
              style={{ width: '100%', paddingLeft: '44px' }}
              placeholder="e.g. Delhi, Mumbai, Bangalore"
              value={city} 
              onChange={e => setCity(e.target.value)} 
            />
          </div>
        </div>

        {/* Save Button */}
        <div style={{ marginTop: '8px' }}>
          <button 
            onClick={handleSave} 
            className="btn btn-primary" 
            disabled={saving || success} 
            style={{ width: '100%', padding: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
          >
            {saving ? <Loader2 size={20} style={{ animation: 'spin 1s linear infinite' }} /> : <><Save size={18} /> Save Profile</>}
          </button>
        </div>
      </div>

      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
