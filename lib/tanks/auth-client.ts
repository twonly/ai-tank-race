"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_TANKS_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_TANKS_SUPABASE_ANON_KEY;
let client: SupabaseClient | undefined;

export function tanksAuth() {
  if (typeof window === "undefined" || !url || !anon) return null;
  return client ??= createClient(url, anon, {
    auth: { flowType: "pkce", detectSessionInUrl: true, storageKey: "tanks-oss-" + new URL(url).hostname },
  });
}
