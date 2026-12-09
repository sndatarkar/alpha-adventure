"use client";

import { useFormError } from "@/lib/formErrors";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { Button } from "@/components/ui/button";
import { passwordSchema } from "@/domain/booking/schema";

const inputCls =
  "w-full rounded-[10px] border border-line bg-slate-50 px-4 py-3.5 text-[15px] text-ink outline-none transition focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/15";

export default function ResetForm() {
  const router = useRouter();
  const [supabase] = useState(() => createClient());
  const recoveryCheck = useRef<Promise<{ ready: boolean; error?: string }> | null>(null);
  // null = still exchanging the link's token; don't flash "open from email".
  const [ready, setReady] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useFormError();

  // Reset links use a one-time token hash for a single explicit recovery exchange.
  useEffect(() => {
    let cancelled = false;
    if (!recoveryCheck.current) {
      recoveryCheck.current = (async () => {
        const url = new URL(window.location.href);
        const tokenHash = url.searchParams.get("token_hash");
        const type = url.searchParams.get("type");
        let linkError: string | undefined;
        if (tokenHash) window.history.replaceState(null, "", url.pathname);
        if (tokenHash && type === "recovery") {
          const { error } = await supabase.auth.verifyOtp({ type: "recovery", token_hash: tokenHash });
          if (error) linkError = "This reset link is invalid or expired. Request a new one.";
        } else if (tokenHash) {
          linkError = "This reset link is invalid. Request a new one.";
        }
        const { data } = await supabase.auth.getSession();
        return { ready: !!data.session, error: linkError };
      })();
    }
    recoveryCheck.current
      .then(({ ready: isReady, error: linkError }) => {
        if (!cancelled) {
          if (linkError) setError(linkError);
          setReady(isReady);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("We couldn't verify this reset link. Request a new one.");
          setReady(false);
        }
      });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => { if (session) setReady(true); });
    return () => { cancelled = true; sub.subscription.unsubscribe(); };
  }, [supabase, setError]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const pw = passwordSchema.safeParse(password);
    if (!pw.success) { setError(pw.error.issues[0]!.message); return; }
    setBusy(true); setError(null);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) { setError("This reset link is invalid or expired. Request a new one."); setBusy(false); return; }
      router.replace("/user-dashboard"); // stay busy through the navigation
    } catch {
      setError("Network problem. Please try again.");
      setBusy(false);
    }
  }

  if (ready === null)
    return <p role="status" className="text-sm text-gray-500">Checking your reset link…</p>;
  if (!ready)
    return (
      <div className="space-y-3">
        {error && <p className="text-sm text-red-600">{error}</p>}
        <p className="text-sm text-gray-500">
          Open this page from your reset email or{" "}
          <a className="text-primary hover:underline" href="/forgot-password">request a new link</a>.
        </p>
      </div>
    );
  return (
    <form onSubmit={onSubmit} className="space-y-5">
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600">{error}</div>}
      <div>
        <label className="mb-1.5 block text-sm font-semibold text-ink">New password</label>
        <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)}
          placeholder="8+ chars, 1 capital, 1 number, 1 symbol" className={inputCls} />
      </div>
      <Button type="submit" disabled={busy} className="w-full">{busy ? "Saving…" : "Set new password"}</Button>
    </form>
  );
}
