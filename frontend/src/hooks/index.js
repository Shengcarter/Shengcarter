import { useCallback, useEffect, useRef, useState } from 'react';
import { newRequestId } from '../utils/requestId';
import { useAuthStore, hasPermission } from '../store/authStore';

/** Debounce a changing value (used by search fields). */
export function useDebounce(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** A ref with an id for each time a form is opened, for http.postOnce. */
export function useRequestId(open) {
  const ref = useRef(null);
  useEffect(() => {
    if (open) ref.current = newRequestId();
  }, [open]);
  return ref;
}

/** Returns a `can(permission)` checker bound to the signed-in user; the same function until they change, so effects can depend on it. */
export function usePermission() {
  const user = useAuthStore((s) => s.user);
  const permissions = useAuthStore((s) => s.permissions);
  return useCallback((permission) => hasPermission({ user, permissions }, permission), [user, permissions]);
}

export function useSettings() {
  return useAuthStore((s) => s.settings) || {};
}

export function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const listener = () => setMatches(media.matches);
    media.addEventListener('change', listener);
    listener();
    return () => media.removeEventListener('change', listener);
  }, [query]);
  return matches;
}

/** Update document.title with the page name and the system name. */
export function useDocumentTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · ZOLA STYLISH MANAGEMENT SYSTEM` : 'ZOLA STYLISH MANAGEMENT SYSTEM';
  }, [title]);
}
