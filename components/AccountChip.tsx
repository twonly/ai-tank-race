"use client";
import { useEffect, useState } from "react";
import { tanksAuth } from "@/lib/tanks/auth-client";
import { useI18n } from "./I18nProvider";

// Guest registration and replay keys work without a Supabase project.
export function AccountChip({ beforeRedirect }: { beforeRedirect: () => void }) {
  const { locale } = useI18n();
  const [enabled, setEnabled] = useState(false);
  const [connected, setConnected] = useState(false);
  const [failed, setFailed] = useState(false);
  const en = locale === "en";
  useEffect(() => {
    const client = tanksAuth();
    if (!client) return;
    setEnabled(true);
    const { data } = client.auth.onAuthStateChange((_, session) => setConnected(!!session));
    return () => data.subscription.unsubscribe();
  }, []);
  if (!enabled) return null;
  async function connect() {
    const auth = tanksAuth()?.auth;
    if (!auth) return;
    setFailed(false);
    try {
      if (connected) {
        const { error } = await auth.signOut({ scope: "local" });
        if (error) setFailed(true);
      } else {
        beforeRedirect();
        const { error } = await auth.signInWithOAuth({
          provider: "github",
          options: { redirectTo: location.origin + location.pathname + "?tab=garage&login=success" },
        });
        if (error) setFailed(true);
      }
    } catch { setFailed(true); }
  }
  return <button type="button" onClick={connect}>
    {failed ? en ? "Retry" : "重试" : connected ? en ? "Sign out" : "退出" : en ? "Sign in" : "登录"}
  </button>;
}
