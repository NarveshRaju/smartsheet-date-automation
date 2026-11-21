const API_BASE = '/api';

export function getToken() {
  return localStorage.getItem('smartsheet_token');
}

export function setToken(token) {
  localStorage.setItem('smartsheet_token', token);
}

export function clearToken() {
  localStorage.removeItem('smartsheet_token');
}

export function isAuthenticated() {
  return !!getToken();
}

async function request(path, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token && { 'x-smartsheet-token': token }),
    ...options.headers,
  };

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json();

  if (!res.ok) {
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
};

