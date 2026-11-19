import { createContext, useContext, useEffect, useState } from 'react';
import { api, getSession, onSessionChange, setSession } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setLocal] = useState(getSession());
  useEffect(() => onSessionChange(setLocal), []);

  const value = {
    user: session?.user ?? null,
    async login(email, password) {
      const { data } = await api('/api/auth/login', {
        method: 'POST',
        body: { email, password },
        auth: false,
      });
      setSession({ user: data.user, accessToken: data.accessToken, refreshToken: data.refreshToken });
      return data.user;
    },
    async register(input) {
      const { data } = await api('/api/auth/register', { method: 'POST', body: input, auth: false });
      setSession({ user: data.user, accessToken: data.accessToken, refreshToken: data.refreshToken });
      return data.user;
    },
    async logout() {
      const refreshToken = getSession()?.refreshToken;
      setSession(null);
      if (refreshToken)
        await api('/api/auth/logout', { method: 'POST', body: { refreshToken }, auth: false }).catch(
          () => {},
        );
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
