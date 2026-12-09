export interface OperatorSession {
  tenantId: string;
  tenantName?: string;
  accessToken?: string;
  refreshToken?: string;
  actorId?: string;
  email?: string;
  role: 'ADMIN' | 'OPERATOR' | 'DRIVER' | 'PASSENGER';
}

const SESSION_STORAGE_KEY = 'transport_platform.operator_session.v1';
const SESSION_CHANGE_EVENT = 'transport_platform:session_changed';

export const DEFAULT_PILOT_TENANT_ID = '00000000-0000-4000-8000-000000000001';

export function getSession(): OperatorSession | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OperatorSession>;
    if (!parsed.tenantId) return null;
    return {
      tenantId: parsed.tenantId,
      tenantName: parsed.tenantName,
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      actorId: parsed.actorId,
      email: parsed.email,
      role: parsed.role ?? 'OPERATOR',
    };
  } catch {
    return null;
  }
}

export function saveSession(session: OperatorSession): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  window.dispatchEvent(new CustomEvent(SESSION_CHANGE_EVENT, { detail: session }));
}

export function clearSession(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
  window.dispatchEvent(new CustomEvent(SESSION_CHANGE_EVENT, { detail: null }));
}

export function subscribeSessionChanges(callback: (session: OperatorSession | null) => void): () => void {
  if (typeof window === 'undefined') {
    return () => undefined;
  }
  const handler = () => callback(getSession());
  window.addEventListener(SESSION_CHANGE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(SESSION_CHANGE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}
