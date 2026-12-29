import {
  createContext,
  createSignal,
  onMount,
  onCleanup,
  useContext,
  type Accessor,
  type JSX,
} from 'solid-js';
import { ApiError } from '../../lib/http';
import { fetchCurrentSession, loginUser, logoutUser, verifyLogin, type AuthSession, type AuthUser } from './authApi';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface AuthContextValue {
  status: Accessor<AuthStatus>;
  user: Accessor<AuthUser | null>;
  csrfToken: Accessor<string | null>;
  error: Accessor<string | null>;
  login: (username: string, password: string, language: string) => Promise<string | null>;
  verify: (challenge: string, code: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const offlineSessionKey = 'vibe-offline-session';
const pendingLogoutKey = 'vibe-pending-logout';

function updatePendingLogout(pending: boolean) {
  try {
    if (pending) localStorage.setItem(pendingLogoutKey, '1');
    else localStorage.removeItem(pendingLogoutKey);
  } catch {
    // Offline account state is unavailable without local storage.
  }
}

function isLogoutPending(): boolean {
  try {
    return localStorage.getItem(pendingLogoutKey) === '1';
  } catch {
    return false;
  }
}

function rememberOfflineUser(user?: AuthUser) {
  try {
    if (user) localStorage.setItem(offlineSessionKey, JSON.stringify({ user, at: Date.now() }));
    else localStorage.removeItem(offlineSessionKey);
  } catch {
    // Offline access remains unavailable when the browser blocks storage.
  }
}

function readOfflineUser(): AuthUser | undefined {
  try {
    const record = JSON.parse(localStorage.getItem(offlineSessionKey) ?? 'null') as { user: AuthUser; at: number } | null;
    if (record?.user?.id && Date.now() - record.at < 24 * 60 * 60 * 1000) return record.user;
  } catch {
    // Outdated or missing offline sessions require an online sign-in.
  }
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
      if (isLogoutPending()) {
        await logoutUser(session.csrf_token);
        updatePendingLogout(false);
        setUser(null);
        setCsrfToken(null);
        setStatus('unauthenticated');
        return;
      }
      setUser(session.user);
      rememberOfflineUser(session.user);
      setCsrfToken(session.csrf_token);
      setStatus('authenticated');
    } catch (err) {
      const offlineUser = !navigator.onLine && err instanceof ApiError && err.isNetworkError ? readOfflineUser() : undefined;
      if (offlineUser) {
        setUser(offlineUser);
        setCsrfToken(null);
        setStatus('authenticated');
        return;
      }
      if (err instanceof ApiError && err.status === 401) {
        rememberOfflineUser();
        updatePendingLogout(false);
      }
      setUser(null);
      setCsrfToken(null);
      setStatus('unauthenticated');
      if (err instanceof ApiError && err.status !== 401) {
        setError(err.message);
      }
    }
  };

  const setSession = (session: AuthSession) => {
    setUser(session.user);
    rememberOfflineUser(session.user);
    setCsrfToken(session.csrf_token);
    setStatus('authenticated');
  };

  const login = async (username: string, password: string, language: string) => {
    setError(null);
    const response = await loginUser(username, password, language);
    if ('challenge_id' in response) return response.challenge_id;
    setSession(response);
    return null;
  };

  const verify = async (challenge: string, code: string) => {
    setSession(await verifyLogin(challenge, code));
  };


  const logout = async () => {
    const token = csrfToken();
    if (token) await logoutUser(token);
    else if (user()) updatePendingLogout(true);
    rememberOfflineUser();
    setUser(null);
    setCsrfToken(null);
    setStatus('unauthenticated');
  };

  onMount(() => {
    const online = () => { if (isLogoutPending() || (status() === 'authenticated' && !csrfToken())) void refresh(); };
    window.addEventListener('online', online);
    onCleanup(() => window.removeEventListener('online', online));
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
        verify,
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
