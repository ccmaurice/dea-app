/* DEA App by CcMaurice — Unified Role-Based Auth & Admin Client
 *
 * Modes:
 *   1. Local FastAPI Backend (http://127.0.0.1:8000): Real SQLite RBAC + /api/admin/users
 *   2. Online Vercel + Supabase (app/auth_config.js filled): Real Supabase Auth + PostgreSQL RLS
 *   3. Online Vercel before Supabase is connected: Shows honest "Admin Setup Required" lock
 *      (never fakes client-side security with hardcoded JS passwords!)
 */
(() => {
  "use strict";

  const CFG = window.DEA_AUTH_CONFIG || { supabaseUrl: "", supabaseAnonKey: "", enforceAuthOnline: true };
  let sbClient = null;
  let sbLoadPromise = null;

  function isLocalhost() {
    return ["localhost", "127.0.0.1", ""].includes(window.location.hostname);
  }

  function hasSupabaseConfig() {
    return Boolean(CFG.supabaseUrl && CFG.supabaseAnonKey && CFG.supabaseUrl.startsWith("https://"));
  }

  async function ensureSupabase() {
    if (sbClient) return sbClient;
    if (!hasSupabaseConfig()) return null;
    if (!sbLoadPromise) {
      sbLoadPromise = new Promise((resolve, reject) => {
        if (window.supabase?.createClient) return resolve();
        const s = document.createElement("script");
        s.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js";
        s.async = true;
        s.onload = resolve;
        s.onerror = () => reject(new Error("Could not load Supabase auth client."));
        document.head.appendChild(s);
      });
    }
    await sbLoadPromise;
    sbClient = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
    return sbClient;
  }

  async function getSupabaseSessionProfile() {
    const sb = await ensureSupabase();
    if (!sb) return null;
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return null;
    const { data: profile, error } = await sb
      .from("profiles")
      .select("id, email, full_name, role, is_active, school_name, created_at")
      .eq("id", session.user.id)
      .single();
    if (error || !profile) return { user: { id: session.user.id, email: session.user.email, role: "teacher", is_active: false }, token: session.access_token };
    return { user: profile, token: session.access_token };
  }

  async function sbSignIn(email, password) {
    const sb = await ensureSupabase();
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);
    const { data: profile } = await sb.from("profiles").select("id,email,full_name,role,is_active,created_at").eq("id", data.user.id).single();
    return { token: data.session.access_token, user: profile || { id: data.user.id, email: data.user.email, role: "teacher", is_active: false } };
  }

  async function sbSignUp(email, password, fullName) {
    const sb = await ensureSupabase();
    const { data, error } = await sb.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName } },
    });
    if (error) throw new Error(error.message);
    if (data.session) {
      return {
        user: { id: data.user.id, email: data.user.email, full_name: fullName, role: "teacher", is_active: false },
        token: data.session.access_token,
        autoSession: true,
        message: "Request submitted! Waiting for Admin approval.",
      };
    }
    return {
      user: data.user,
      autoSession: false,
      message: "Request submitted! Check your email to verify, then wait for Admin approval.",
    };
  }

  async function sbSignOut() {
    const sb = await ensureSupabase();
    if (sb) await sb.auth.signOut();
  }

  async function sbListUsers() {
    const sb = await ensureSupabase();
    const { data, error } = await sb
      .from("profiles")
      .select("id, email, full_name, role, is_active, created_at")
      .order("is_active", { ascending: true })
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data || [];
  }

  async function sbUpdateUser(userId, patch) {
    const sb = await ensureSupabase();
    const { error } = await sb.from("profiles").update(patch).eq("id", userId);
    if (error) throw new Error(error.message);
  }

  async function sbListAuditLogs() {
    const sb = await ensureSupabase();
    const { data, error } = await sb
      .from("audit_logs")
      .select("actor_email, action, entity_type, created_at")
      .order("created_at", { ascending: false })
      .limit(25);
    if (error) throw new Error(error.message);
    return data || [];
  }

  window.DEA_AUTH = {
    isLocalhost,
    hasSupabaseConfig,
    enforceAuthOnline: Boolean(CFG.enforceAuthOnline),
    ensureSupabase,
    getSupabaseSessionProfile,
    sbSignIn,
    sbSignUp,
    sbSignOut,
    sbListUsers,
    sbUpdateUser,
    sbListAuditLogs,
  };
})();
