"use client";

import { useCallback, useEffect, useId, useState } from "react";

type ErrorNotice = { message: string; owner?: string; pathname: string };
let current: ErrorNotice | null = null;
const listeners = new Set<() => void>();

export function subscribeToErrors(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const currentError = () => current;
export const serverError = () => null;

export function notifyError(message: string, owner?: string) {
  current = { message, owner, pathname: window.location.pathname };
  listeners.forEach((listener) => listener());
}

export function dismissError(notice: ErrorNotice | null = current) {
  if (!notice || notice !== current) return;
  current = null;
  listeners.forEach((listener) => listener());
}

export function useFormError() {
  const owner = useId();
  const [error, setError] = useState<string | null>(null);
  const report = useCallback((message: string | null) => {
    setError(message);
    if (message) notifyError(message, owner);
    else if (current?.owner === owner) dismissError();
  }, [owner]);

  useEffect(() => () => {
    if (current?.owner === owner) dismissError();
  }, [owner]);

  return [error, report] as const;
}
