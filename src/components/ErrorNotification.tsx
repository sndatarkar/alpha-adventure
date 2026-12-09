"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { CircleAlert, X } from "lucide-react";
import { currentError, dismissError, notifyError, serverError, subscribeToErrors } from "@/lib/formErrors";

export default function ErrorNotification() {
  const pathname = usePathname();
  const notice = useSyncExternalStore(subscribeToErrors, currentError, serverError);

  useEffect(() => {
    if (notice && notice.pathname !== pathname) dismissError(notice);
  }, [notice, pathname]);

  useEffect(() => {
    let pending: ReturnType<typeof setTimeout> | undefined;
    function onInvalid(event: Event) {
      const field = event.target;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return;
      if (!field.form) return;

      event.preventDefault();
      if (pending !== undefined) return;
      const message = field instanceof HTMLInputElement && field.type === "email" && field.validity.typeMismatch
        ? "Enter a valid email address."
        : field.validationMessage;
      pending = setTimeout(() => {
        pending = undefined;
        if (!field.isConnected || field.validity.valid) return;
        field.focus();
        notifyError(message);
      }, 0);
    }

    document.addEventListener("invalid", onInvalid, true);
    return () => {
      document.removeEventListener("invalid", onInvalid, true);
      clearTimeout(pending);
    };
  }, []);

  if (!notice || notice.pathname !== pathname) return null;

  return (
    <div className="site-error-notification">
      <CircleAlert size={20} aria-hidden="true" />
      <p role="alert">{notice.message}</p>
      <button type="button" aria-label="Dismiss notification" onClick={() => dismissError(notice)}>
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
