import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { getMyMentorProfile, updateMentorProfile, completeOnboarding, getMyAvailability, addAvailability, deleteAvailability } from '../api/mentor.api';
import { useAuthStore } from '../store/useAuthStore';
import {
  User, Briefcase, GraduationCap, DollarSign, Tag, Plus, X, CheckCircle2,
  BookOpen, Loader2, Save, Clock, Calendar, Trash2
} from 'lucide-react';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const SUGGESTED_TAGS = [
  'React', 'Node.js', 'Python', 'JavaScript', 'Machine Learning', 'Data Science',
  'System Design', 'DSA', 'Java', 'Career Prep', 'Resume Review', 'Interview Prep',
  'DevOps', 'AWS', 'Product Management', 'UI/UX Design',
];

/**
 * Mentor profile onboarding/editing page.
 * Allows mentors to set bio, headline, expertise tags, hourly rate, and availability.
 */
export default function MentorOnboarding({ isOnboarding = false }) {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  // Form state
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  const [collegeName, setCollegeName] = useState('');
  const [branch, setBranch] = useState('');
  const [graduationYear, setGraduationYear] = useState('');
  const [hourlyRate, setHourlyRate] = useState('');
  const [isAvailable, setIsAvailable] = useState(false);
  const [expertiseTags, setExpertiseTags] = useState([]);
  const [customTag, setCustomTag] = useState('');
  const [step, setStep] = useState(1);
  const totalSteps = 4;

  // Availability Management State
  const [availabilityList, setAvailabilityList] = useState([]);
  const [newDay, setNewDay] = useState(1); // Monday default
  const [newStartTime, setNewStartTime] = useState('09:00');
  const [newEndTime, setNewEndTime] = useState('17:00');
  const [availError, setAvailError] = useState('');

  useEffect(() => {
    if (user?.role !== 'MENTOR') {
      navigate('/dashboard');
      return;
    }
    const load = async () => {
      try {
        const data = await getMyMentorProfile();
        if (data.data) {
          const p = data.data;
          setHeadline(p.headline || '');
          setBio(p.bio || '');
          setCollegeName(p.collegeName || '');
          setBranch(p.branch || '');
          setGraduationYear(p.graduationYear?.toString() || '');
          setHourlyRate(p.hourlyRate?.toString() || '');
          setIsAvailable(p.isAvailable ?? true);
          setExpertiseTags(p.expertiseTags || []);
        }

        try {
          const availData = await getMyAvailability();
          if (availData.data) {
            setAvailabilityList(availData.data);
          }
        } catch (err) {
          console.log('No profile created yet or fail to load availability:', err.message);
        }
      } catch (err) {
        console.error('Failed to load profile:', err.message);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [user, navigate]);

  const toggleTag = (tag) => {
    setExpertiseTags(prev =>
      prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]
    );
  };

  const addCustomTag = () => {
    const trimmed = customTag.trim();
    if (trimmed && !expertiseTags.includes(trimmed)) {
      setExpertiseTags(prev => [...prev, trimmed]);
    }
    setCustomTag('');
  };

  const removeTag = (tag) => setExpertiseTags(prev => prev.filter(t => t !== tag));

  const handleAddAvailability = async (e) => {
    e.preventDefault();
    setAvailError('');
    if (newEndTime <= newStartTime) {
      setAvailError('End time must be after start time.');
      return;
    }
    
    const timeToMinutes = (t) => {
      const [h, m] = t.split(':').map(Number);
      return h * 60 + m;
    };
    const newStart = timeToMinutes(newStartTime);
    const newEnd = timeToMinutes(newEndTime);

    const isOverlap = availabilityList.some(win => {
      if (win.dayOfWeek !== parseInt(newDay)) return false;
      const existStart = timeToMinutes(win.startTime);
      const existEnd = timeToMinutes(win.endTime);
      return newStart < existEnd && newEnd > existStart;
    });

    if (isOverlap) {
      setAvailError('This window overlaps with an existing availability window on this day.');
      return;
    }

    try {
      const res = await addAvailability({
        dayOfWeek: parseInt(newDay),
        startTime: newStartTime,
        endTime: newEndTime,
      });
      if (res.data) {
        setAvailabilityList(prev => [...prev, res.data].sort((a, b) => {
          if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
          return a.startTime.localeCompare(b.startTime);
        }));
      }
    } catch (err) {
      setAvailError(err.response?.data?.message || 'Failed to add availability');
    }
  };

  const handleDeleteAvailability = async (id) => {
    setAvailError('');
    try {
      await deleteAvailability(id);
      setAvailabilityList(prev => prev.filter(item => item.id !== id));
    } catch (err) {
      setAvailError(err.response?.data?.message || 'Failed to delete availability');
    }
  };

  const handleSave = async () => {
    setError(''); setSaving(true); setSuccess(false);
    
    // Validate hourlyRate is a whole number
    if (hourlyRate && hourlyRate.includes('.')) {
      setError('Hourly rate must be a whole number (no decimals allowed)');
      setSaving(false);
      return;
    }
    
    try {
      await completeOnboarding({
        headline,
        bio,
        collegeName,
        branch,
        graduationYear: graduationYear ? parseInt(graduationYear) : undefined,
        hourlyRate: hourlyRate ? parseFloat(hourlyRate) : undefined,
        isAvailable,
        expertiseTags,
      });
      setSuccess(true);
      setTimeout(() => navigate('/dashboard'), 1500);
    } catch (err) {
      const resp = err.response?.data;
      const fieldMsgs = Array.isArray(resp?.errors) && resp.errors.length
        ? resp.errors.map((e) => e.message).join(' · ')
        : '';
      setError(fieldMsgs ? `${resp.message} — ${fieldMsgs}` : resp?.message || 'Failed to complete onboarding');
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
          {isOnboarding ? (
            step === 1 ? 'Tell us about yourself' : step === 2 ? 'Your expertise' : step === 3 ? 'Pricing & Status' : 'Weekly Availability Windows'
          ) : (
            'Edit Profile & Availability'
          )}
        </h1>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', margin: 0 }}>
          {isOnboarding ? 'Complete your mentor profile to start receiving bookings' : 'Manage your professional headline, bio, pricing, and availability schedule.'}
        </p>
      </div>

      {/* Progress bar or Tabs */}
      {isOnboarding ? (
        <div style={{ marginBottom: '32px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Step {step} of {totalSteps}</span>
            <span style={{ fontSize: '0.8rem', color: 'var(--color-primary)' }}>{Math.round((step / totalSteps) * 100)}% complete</span>
          </div>
          <div style={{ height: '6px', background: 'rgba(255,255,255,0.08)', borderRadius: '999px', overflow: 'hidden' }}>
            <div style={{
              height: '100%', width: `${(step / totalSteps) * 100}%`,
              background: 'var(--color-primary)',
              borderRadius: '999px', transition: 'width 0.5s ease',
            }} />
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: '8px', marginBottom: '32px', overflowX: 'auto', paddingBottom: '8px', borderBottom: '1px solid var(--border-color)' }}>
          {[
            { id: 1, label: 'Profile Info' },
            { id: 2, label: 'Expertise Tags' },
            { id: 3, label: 'Pricing & Status' },
            { id: 4, label: 'Availability Schedule' }
          ].map(tab => (
            <button key={tab.id} type="button" onClick={() => setStep(tab.id)} style={{
              padding: '10px 16px', borderRadius: '10px', border: 'none', cursor: 'pointer',
              fontWeight: 600, fontSize: '0.85rem', whiteSpace: 'nowrap',
              background: step === tab.id ? 'var(--color-primary)' : 'rgba(255,255,255,0.02)',
              color: step === tab.id ? '#FFF' : 'var(--text-muted)',
              transition: 'all 0.2s',
            }}>
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* Alerts */}
      {error && (
        <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '10px', padding: '12px 16px', color: '#FCA5A5', fontSize: '0.875rem', marginBottom: '20px' }}>
          {error}
        </div>
      )}
      {success && (
        <div style={{ background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.3)', borderRadius: '10px', padding: '12px 16px', color: 'var(--status-success)', fontSize: '0.875rem', marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <CheckCircle2 size={18} /> Profile saved! Redirecting to dashboard...
        </div>
      )}

      {/* Step 1: Basic Info */}
      {step === 1 && (
        <div className="glass-panel animate-scale" style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div className="input-group">
            <label className="input-label">Professional Headline</label>
            <div style={{ position: 'relative' }}>
              <Briefcase size={16} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input type="text" className="input-field" style={{ width: '100%', paddingLeft: '44px' }}
                placeholder="e.g. Senior Software Engineer at Google"
                value={headline} onChange={e => setHeadline(e.target.value)} />
            </div>
          </div>

          <div className="input-group">
            <label className="input-label">Bio / About You</label>
            <textarea className="input-field" style={{ width: '100%', minHeight: '120px', resize: 'vertical' }}
              placeholder="Tell students about your background, experience, and what you can help with..."
              value={bio} onChange={e => setBio(e.target.value)} />
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{bio.length}/1000 characters</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            <div className="input-group">
              <label className="input-label">College / University</label>
              <div style={{ position: 'relative' }}>
                <GraduationCap size={16} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input type="text" className="input-field" style={{ width: '100%', paddingLeft: '44px' }}
                  placeholder="e.g. IIT Delhi" value={collegeName} onChange={e => setCollegeName(e.target.value)} />
              </div>
            </div>
            <div className="input-group">
              <label className="input-label">Branch / Major</label>
              <input type="text" className="input-field" style={{ width: '100%' }}
                placeholder="e.g. Computer Science" value={branch} onChange={e => setBranch(e.target.value)} />
            </div>
          </div>

          <div className="input-group">
            <label className="input-label">Graduation Year</label>
            <input type="number" className="input-field" style={{ width: '200px' }}
              placeholder="e.g. 2022" min="2000" max="2030"
              value={graduationYear} onChange={e => setGraduationYear(e.target.value)} />
          </div>
        </div>
      )}

      {/* Step 2: Expertise Tags */}
      {step === 2 && (
        <div className="glass-panel animate-scale" style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
          <div>
            <label className="input-label" style={{ display: 'block', marginBottom: '12px', fontSize: '0.9rem' }}>
              Click to add expertise tags (up to 10)
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {SUGGESTED_TAGS.map(tag => {
                const selected = expertiseTags.includes(tag);
                return (
                  <button key={tag} onClick={() => toggleTag(tag)} type="button"
                    disabled={!selected && expertiseTags.length >= 10}
                    style={{
                      padding: '7px 16px', borderRadius: '999px', cursor: selected || expertiseTags.length < 10 ? 'pointer' : 'not-allowed',
                      border: `1px solid ${selected ? 'var(--color-primary)' : 'var(--border-color)'}`,
                      background: selected ? 'var(--color-primary-glow)' : 'transparent',
                      color: selected ? 'var(--color-primary)' : 'var(--text-muted)',
                      fontSize: '0.82rem', fontWeight: selected ? 600 : 400,
                      transition: 'all 0.15s', opacity: !selected && expertiseTags.length >= 10 ? 0.4 : 1,
                    }}>
                    {selected && '✓ '}{tag}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom tag input */}
          <div>
            <label className="input-label" style={{ display: 'block', marginBottom: '8px' }}>Add custom skill</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input type="text" className="input-field" style={{ flex: 1 }}
                placeholder="e.g. GraphQL, Kubernetes..."
                value={customTag} onChange={e => setCustomTag(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), addCustomTag())} />
              <button onClick={addCustomTag} className="btn btn-secondary" style={{ padding: '8px 16px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <Plus size={16} /> Add
              </button>
            </div>
          </div>

          {/* Selected tags */}
          {expertiseTags.length > 0 && (
            <div>
              <label className="input-label" style={{ display: 'block', marginBottom: '8px' }}>Selected ({expertiseTags.length}/10)</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {expertiseTags.map(tag => (
                  <span key={tag} style={{
                    display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 12px',
                    borderRadius: '999px', background: 'var(--color-primary)', color: '#FFF',
                    fontSize: '0.82rem', fontWeight: 600,
                  }}>
                    {tag}
                    <button onClick={() => removeTag(tag)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.7)', padding: 0, display: 'flex' }}>
                      <X size={14} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 3: Pricing + Availability */}
      {step === 3 && (
        <div className="glass-panel animate-scale" style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
          <div className="input-group">
            <label className="input-label">Hourly Rate (INR ₹)</label>
            <div style={{ position: 'relative', width: '200px' }}>
              <span style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', fontWeight: 600 }}>₹</span>
              <input type="number" className="input-field" style={{ width: '100%', paddingLeft: '36px' }}
                placeholder="500" min="1" max="50000"
                value={hourlyRate} onChange={e => setHourlyRate(e.target.value)} />
            </div>
            <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
              Must be a positive whole number in INR (₹).
            </p>
          </div>

          <div>
            <label className="input-label" style={{ display: 'block', marginBottom: '10px' }}>Availability Status</label>
            <div style={{ display: 'flex', gap: '10px' }}>
              {[{ val: true, label: '✅ Available for bookings', color: 'var(--status-success)' }, { val: false, label: '⏸️ Not accepting bookings', color: 'var(--text-muted)' }].map(({ val, label, color }) => (
                <button key={String(val)} type="button" onClick={() => setIsAvailable(val)} style={{
                  flex: 1, padding: '12px', borderRadius: '10px', cursor: 'pointer',
                  border: `1px solid ${isAvailable === val ? color : 'var(--border-color)'}`,
                  background: isAvailable === val ? `${color}20` : 'transparent',
                  color: isAvailable === val ? color : 'var(--text-muted)',
                  fontSize: '0.875rem', fontWeight: 600, transition: 'all 0.2s',
                }}>{label}</button>
              ))}
            </div>
          </div>

          {/* Availability schedule hint */}
          <div style={{ background: 'var(--color-primary-glow)', border: '1px solid rgba(139,92,246,0.2)', borderRadius: '12px', padding: '16px' }}>
            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
              <Calendar size={20} color="var(--color-primary)" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: '4px' }}>Availability Schedule</div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem', lineHeight: 1.5 }}>
                  On the next step, you will configure your weekly availability schedule (days and times) directly. Students will see your available slots when booking.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Step 4: Availability Schedule */}
      {step === 4 && (
        <div className="glass-panel animate-scale" style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
          {availError && (
            <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '10px', padding: '12px 16px', color: '#FCA5A5', fontSize: '0.875rem' }}>
              {availError}
            </div>
          )}

          {/* Add Availability Form */}
          <form onSubmit={handleAddAvailability} style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-end', background: 'rgba(255,255,255,0.02)', padding: '20px', borderRadius: '12px', border: '1px solid var(--border-color)' }}>
            <div style={{ flex: '1 1 150px' }}>
              <label className="input-label" style={{ display: 'block', marginBottom: '8px' }}>Day of Week</label>
              <select value={newDay} onChange={e => setNewDay(e.target.value)} className="input-field" style={{ width: '100%', height: '42px', padding: '0 12px', background: 'var(--bg-surface)' }}>
                <option value={1}>Monday</option>
                <option value={2}>Tuesday</option>
                <option value={3}>Wednesday</option>
                <option value={4}>Thursday</option>
                <option value={5}>Friday</option>
                <option value={6}>Saturday</option>
                <option value={0}>Sunday</option>
              </select>
            </div>
            <div style={{ flex: '1 1 120px' }}>
              <label className="input-label" style={{ display: 'block', marginBottom: '8px' }}>Start Time</label>
              <input type="time" value={newStartTime} onChange={e => setNewStartTime(e.target.value)} className="input-field" style={{ width: '100%', height: '42px', padding: '0 12px' }} required />
            </div>
            <div style={{ flex: '1 1 120px' }}>
              <label className="input-label" style={{ display: 'block', marginBottom: '8px' }}>End Time</label>
              <input type="time" value={newEndTime} onChange={e => setNewEndTime(e.target.value)} className="input-field" style={{ width: '100%', height: '42px', padding: '0 12px' }} required />
            </div>
            <button type="submit" className="btn btn-primary" style={{ height: '42px', display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap', padding: '0 20px', cursor: 'pointer' }}>
              <Plus size={16} /> Add Window
            </button>
          </form>

          {/* Availability List grouped by day */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <h3 style={{ fontSize: '1.1rem', color: 'var(--text-main)', margin: '0 0 8px 0' }}>Your Configured Availability</h3>
            {availabilityList.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)', fontSize: '0.9rem', background: 'rgba(255,255,255,0.01)', border: '1px dashed var(--border-color)', borderRadius: '12px' }}>
                No weekly availability windows configured yet. Add a window above to make yourself bookable.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {[1, 2, 3, 4, 5, 6, 0].map(dayNum => {
                  const dayWindows = availabilityList.filter(w => w.dayOfWeek === dayNum);
                  if (dayWindows.length === 0) return null;
                  return (
                    <div key={dayNum} style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '16px' }}>
                      <div style={{ fontWeight: 700, color: 'var(--color-primary)', marginBottom: '10px', fontSize: '0.9rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        {DAYS[dayNum]}
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {dayWindows.map(win => {
                          const formatTime = (timeStr) => {
                            const [h, m] = timeStr.split(':');
                            const hh = parseInt(h);
                            const ampm = hh >= 12 ? 'PM' : 'AM';
                            const formattedH = hh % 12 || 12;
                            return `${formattedH}:${m} ${ampm}`;
                          };
                          return (
                            <div key={win.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,0.02)', padding: '10px 16px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.03)' }}>
                              <span style={{ fontSize: '0.875rem', color: 'var(--text-main)' }}>
                                {formatTime(win.startTime)} &rarr; {formatTime(win.endTime)}
                              </span>
                              <button type="button" onClick={() => handleDeleteAvailability(win.id)} className="btn btn-secondary" style={{ padding: '6px 12px', color: 'var(--status-danger)', border: 'none', display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem', cursor: 'pointer' }}>
                                <Trash2 size={14} /> Delete
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Navigation buttons */}
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '24px', gap: '12px' }}>
        {step > 1 ? (
          <button onClick={() => setStep(s => s - 1)} className="btn btn-secondary" style={{ flex: 1, padding: '12px', cursor: 'pointer' }}>
            ← Back
          </button>
        ) : <div style={{ flex: 1 }} />}

        {step < totalSteps ? (
          <button onClick={() => setStep(s => s + 1)} className="btn btn-primary" style={{ flex: 1, padding: '12px', cursor: 'pointer' }}>
            Continue →
          </button>
        ) : (
          <button onClick={handleSave} className="btn btn-primary" disabled={saving || success} style={{ flex: 1, padding: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer' }}>
            {saving ? <Loader2 size={20} style={{ animation: 'spin 1s linear infinite' }} /> : <><Save size={18} /> Save Profile</>}
          </button>
        )}
      </div>

      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
