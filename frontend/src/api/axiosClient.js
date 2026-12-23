import axios from 'axios';

export const API_BASE_URL = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');
const BACKEND_ROOT_URL = API_BASE_URL.endsWith('/api')
  ? API_BASE_URL.slice(0, -4)
  : API_BASE_URL;

export function resolveAssetUrl(url) {
  if (!url || typeof url !== 'string') return url;
  if (/^https?:\/\//i.test(url) || url.startsWith('data:') || url.startsWith('blob:')) return url;
  if (API_BASE_URL === '/api') return url;
  if (url.startsWith('/api/')) return `${API_BASE_URL}${url.slice(4)}`;
  if (url.startsWith('/uploads/')) return `${BACKEND_ROOT_URL}${url}`;
  return url;
}

function rewriteMediaFields(node) {
  if (!node || typeof node !== 'object' || API_BASE_URL === '/api') return node;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) rewriteMediaFields(node[i]);
    return node;
  }
  for (const key of Object.keys(node)) {
    const val = node[key];
    if (typeof val === 'string' && (val.startsWith('/api/s3-image') || val.startsWith('/uploads/'))) {
      node[key] = resolveAssetUrl(val);
    } else if (val && typeof val === 'object') {
      rewriteMediaFields(val);
    }
  }
  return node;
}

const axiosClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 20000,
  headers: {
    'Content-Type': 'application/json',
  },
});

let isRefreshing = false;
let failedQueue = [];

function processQueue(error, token = null) {
  failedQueue.forEach((prom) => {
    if (error) prom.reject(error);
    else prom.resolve(token);
  });
  failedQueue = [];
}

axiosClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('sbm_access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

axiosClient.interceptors.response.use(
  (response) => {
    if (response?.data) rewriteMediaFields(response.data);
    return response;
  },
  async (error) => {
    const originalRequest = error.config;
    if (error.response?.status === 401 && !originalRequest._retry && !originalRequest.url?.includes('/auth/login') && !originalRequest.url?.includes('/auth/refresh')) {
      const refreshToken = localStorage.getItem('sbm_refresh_token');
      if (!refreshToken) {
        localStorage.removeItem('sbm_access_token');
        localStorage.removeItem('sbm_user');
        window.location.href = '/login';
        return Promise.reject(error);
      }

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then((token) => {
          originalRequest.headers.Authorization = `Bearer ${token}`;
          return axiosClient(originalRequest);
        });
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const res = await axios.post(`${API_BASE_URL}/auth/refresh`, { refreshToken });
        const { accessToken, refreshToken: nextRefresh } = res.data.data;
        localStorage.setItem('sbm_access_token', accessToken);
        localStorage.setItem('sbm_refresh_token', nextRefresh);
        axiosClient.defaults.headers.common.Authorization = `Bearer ${accessToken}`;
        processQueue(null, accessToken);
        originalRequest.headers.Authorization = `Bearer ${accessToken}`;
        return axiosClient(originalRequest);
      } catch (refreshError) {
        processQueue(refreshError, null);
        localStorage.removeItem('sbm_access_token');
        localStorage.removeItem('sbm_refresh_token');
        localStorage.removeItem('sbm_user');
        window.location.href = '/login';
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }
    return Promise.reject(error);
  }
);

export function getErrorMessage(err) {
  if (err.response?.data?.details?.length) {
    return err.response.data.details.map((d) => `${d.field ? `${d.field}: ` : ''}${d.message}`).join('; ');
  }
  return err.response?.data?.message || err.message || 'An unexpected error occurred';
}

export default axiosClient;
