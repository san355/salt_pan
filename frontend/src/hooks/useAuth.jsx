import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import axiosClient from '../api/axiosClient';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const raw = localStorage.getItem('sbm_user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(Boolean(localStorage.getItem('sbm_access_token')));

  const refreshProfile = useCallback(async () => {
    const token = localStorage.getItem('sbm_access_token');
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const res = await axiosClient.get('/auth/me');
      const profile = res.data.data;
      setUser(profile);
      localStorage.setItem('sbm_user', JSON.stringify(profile));
    } catch {
      localStorage.removeItem('sbm_access_token');
      localStorage.removeItem('sbm_refresh_token');
      localStorage.removeItem('sbm_user');
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshProfile();
  }, [refreshProfile]);

  const login = async (username, password) => {
    const res = await axiosClient.post('/auth/login', { username, password });
    const { accessToken, refreshToken, user: loggedUser } = res.data.data;
    localStorage.setItem('sbm_access_token', accessToken);
    localStorage.setItem('sbm_refresh_token', refreshToken);
    localStorage.setItem('sbm_user', JSON.stringify(loggedUser));
    setUser(loggedUser);
    return loggedUser;
  };

  const logout = async () => {
    try {
      const refreshToken = localStorage.getItem('sbm_refresh_token');
      await axiosClient.post('/auth/logout', { refreshToken });
    } catch {
      // ignore network failure on logout
    } finally {
      localStorage.removeItem('sbm_access_token');
      localStorage.removeItem('sbm_refresh_token');
      localStorage.removeItem('sbm_user');
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
