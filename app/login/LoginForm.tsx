"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function LoginForm({ nextUrl }: { nextUrl: string }) {
  const [phone, setPhone] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const cleaned = phone.replace(/\D/g, "").slice(-10);
    if (cleaned.length !== 10) {
      setError("Please enter a 10-digit phone number.");
      return;
    }

    setPending(true);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: cleaned }),
    });

    if (!res.ok) {
      setPending(false);
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Something went wrong. Please try again.");
      return;
    }

    // Role-aware landing: when the caller didn't pin a `next` URL, send the
    // user to the home they actually use. Otherwise honour `nextUrl` only if
    // it still makes sense for their role (e.g. don't dump a rider on /cart).
    const body = await res.json().catch(() => ({}));
    const role: "admin" | "rider" | "customer" =
      body.role === "admin" || body.role === "rider" ? body.role : "customer";
    const roleHome = role === "admin" ? "/admin" : role === "rider" ? "/rider" : "/";
    const target =
      !nextUrl || nextUrl === "/"
        ? roleHome
        : (role === "rider" && !nextUrl.startsWith("/rider")) ||
            (role === "admin" && !nextUrl.startsWith("/admin"))
          ? roleHome
          : nextUrl;

    // Hard navigate so the next request unambiguously carries the new session
    // cookie. router.replace was racing the cookie write on some browsers
    // and getting bounced back to /login by the layout guard.
    if (typeof window !== "undefined") {
      window.location.replace(target);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="phone" className="text-sm font-medium">
          Phone number
        </label>
        <Input
          id="phone"
          inputMode="numeric"
          autoComplete="tel"
          placeholder="10-digit mobile"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
        />
      </div>
      {error && (
        <div className="rounded-md border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
          {error}
        </div>
      )}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Signing in…" : "Continue"}
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        We keep you signed in for 60 days on this device.
      </p>
    </form>
  );
}
