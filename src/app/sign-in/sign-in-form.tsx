"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth/client";

type Status = { kind: "idle" } | { kind: "submitting" } | { kind: "error"; message: string };

export function SignInForm() {
  const router = useRouter();
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status.kind === "submitting") return; // no double submission
    const form = new FormData(event.currentTarget);
    const identifier = String(form.get("identifier") ?? "").trim();
    const password = String(form.get("password") ?? "");
    if (!identifier || !password) {
      setStatus({ kind: "error", message: "Enter your username or e-mail and your password." });
      return;
    }
    setStatus({ kind: "submitting" });
    try {
      const result = identifier.includes("@")
        ? await authClient.signIn.email({ email: identifier.toLowerCase(), password })
        : await authClient.signIn.username({ username: identifier.toLowerCase(), password });
      if (result.error) {
        setStatus({ kind: "error", message: messageFor(result.error.status) });
        return;
      }
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setStatus({
        kind: "error",
        message: "Cannot reach the server. Check the connection and try again.",
      });
    }
  }

  const busy = status.kind === "submitting";
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="identifier" className="text-sm font-medium text-ink">
          Username or e-mail
        </label>
        <input
          id="identifier"
          name="identifier"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          className="h-11 rounded-md border border-line px-3 text-base outline-none focus:border-brand-blue"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="password" className="text-sm font-medium text-ink">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="h-11 rounded-md border border-line px-3 text-base outline-none focus:border-brand-blue"
        />
      </div>
      {status.kind === "error" && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-danger">
          {status.message}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        aria-busy={busy}
        className="h-11 rounded-md bg-navy font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
      >
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}

function messageFor(status: number): string {
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  if (status === 401 || status === 400) return "Username/e-mail or password is incorrect.";
  if (status === 403) return "This account cannot sign in. Ask your manager.";
  return "Sign-in failed. Please try again.";
}
