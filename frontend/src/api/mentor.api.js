import api from './axios';

export const getMentors = async (filters = {}) => {
  const params = new URLSearchParams(
    Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== '' && v != null))
  ).toString();
  const response = await api.get(`/mentors${params ? '?' + params : ''}`);
  return response.data;
};

export const getMentorById = async (mentorId) => {
  const response = await api.get(`/mentors/${mentorId}`);
  return response.data;
};

export const getMyMentorProfile = async () => {
  const response = await api.get('/mentors/me');
  return response.data;
};

export const updateMentorProfile = async (data) => {
  const response = await api.patch('/mentors/profile', data);
  return response.data;
};

export const completeOnboarding = async (data) => {
  const response = await api.post('/mentors/complete-onboarding', data);
  return response.data;
};

export const getMyAvailability = async () => {
  const response = await api.get('/mentors/me/availability');
  return response.data;
};

export const addAvailability = async (data) => {
  const response = await api.post('/mentors/me/availability', data);
  return response.data;
};

export const updateAvailability = async (availabilityId, data) => {
  const response = await api.patch(`/mentors/me/availability/${availabilityId}`, data);
  return response.data;
};

export const deleteAvailability = async (availabilityId) => {
  const response = await api.delete(`/mentors/me/availability/${availabilityId}`);
  return response.data;
};

export const getAvailableSlots = async (mentorId, date, duration) => {
  const response = await api.get(`/mentors/${mentorId}/available-slots?date=${date}&duration=${duration}`);
  return response.data;
};
