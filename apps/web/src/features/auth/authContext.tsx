import {
  createContext,
  createSignal,
  onMount,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';
import { ApiError } from '../../lib/http';
import { fetchCurrentSession, loginUser, logoutUser, type AuthUser } from './authApi';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface AuthContextValue {
  status: Accessor<AuthStatus>;
  user: Accessor<AuthUser | null>;
  csrfToken: Accessor<string | null>;
  error: Accessor<string | null>;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>();

export function AuthProvider(props: { children: JSX.Element }) {
  const [status, setStatus] = createSignal<AuthStatus>('loading');
  const [user, setUser] = createSignal<AuthUser | null>(null);
  const [csrfToken, setCsrfToken] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const refresh = async () => {
    setError(null);
    try {
      const session = await fetchCurrentSession();
      setUser(session.user);
      setCsrfToken(session.csrf_token);
      setStatus('authenticated');
    } catch (err) {
      setUser(null);
      setCsrfToken(null);
      setStatus('unauthenticated');
      if (err instanceof ApiError && err.status !== 401) {
        setError(err.message);
      }
    }
  };

  const login = async (username: string, password: string) => {
    setError(null);
    const session = await loginUser(username, password);
    setUser(session.user);
    setCsrfToken(session.csrf_token);
    setStatus('authenticated');
  };

  const logout = async () => {
    const token = csrfToken();
    if (token) {
      await logoutUser(token);
    }
    setUser(null);
    setCsrfToken(null);
    setStatus('unauthenticated');
  };

  onMount(() => {
    void refresh();
  });

  return (
    <AuthContext.Provider
      value={{
        status,
        user,
        csrfToken,
        error,
        login,
        logout,
        refresh,
      }}
    >
      {props.children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>.');
  }
  return ctx;
}
