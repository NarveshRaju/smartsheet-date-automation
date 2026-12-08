const API_BASE = '/api';

export function getToken() {
  return localStorage.getItem('smartsheet_token');
}

export function setToken(token) {
  localStorage.setItem('smartsheet_token', token);
}

export function getUser() {
  try {
    const u = localStorage.getItem('smartsheet_user');
    return u ? JSON.parse(u) : null;
  } catch {
    return null;
  }
}

export function setUser(user) {
  if (user) {
    localStorage.setItem('smartsheet_user', JSON.stringify(user));
  } else {
    localStorage.removeItem('smartsheet_user');
  }
}

export function clearToken() {
  localStorage.removeItem('smartsheet_token');
  localStorage.removeItem('smartsheet_user');
}

export function isAuthenticated() {
  return !!getToken();
}

async function request(path, options = {}) {
  const token = getToken();
  const user = getUser();
  const headers = {
    'Content-Type': 'application/json',
    ...(token && { 'x-smartsheet-token': token }),
    ...(user?.id && { 'x-smartsheet-user-id': user.id }),
    ...options.headers,
  };

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json();

  if (!res.ok) {
    if (res.status === 401) {
      clearToken();
      window.location.href = '/';
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  getAuthConfig: () => request('/auth/config'),

  getOAuthUrl: (accessCode) =>
    request(`/auth/oauth/url${accessCode ? `?accessCode=${encodeURIComponent(accessCode)}` : ''}`),

  validateToken: (token, accessCode) =>
    request('/auth/validate', {
      method: 'POST',
      body: JSON.stringify({ token, accessCode }),
    }),

  getSheets: () => request('/sheets'),

  getColumns: (sheetId) => request(`/sheets/${sheetId}/columns`),

  getConfigs: () => request('/config'),

  createConfig: (data) =>
    request('/config', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  toggleConfig: (id) =>
    request(`/config/${id}/toggle`, { method: 'PATCH' }),

  deleteConfig: (id) =>
    request(`/config/${id}`, { method: 'DELETE' }),

  triggerSort: (id) =>
    request(`/config/${id}/sort`, { method: 'POST' }),

  getLogs: () => request('/config/logs'),

  // Separate Incoming Requests (60-day Backlog triage) endpoints
  getIncomingRequestConfigs: () => request('/incoming-requests'),

  createIncomingRequestConfig: (data) =>
    request('/incoming-requests', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  toggleIncomingRequestConfig: (id) =>
    request(`/incoming-requests/${id}/toggle`, { method: 'PATCH' }),

  deleteIncomingRequestConfig: (id) =>
    request(`/incoming-requests/${id}`, { method: 'DELETE' }),

  runIncomingRequestTriage: (id) =>
    request(`/incoming-requests/${id}/run`, { method: 'POST' }),

  getIncomingRequestLogs: () => request('/incoming-requests/logs'),
};

