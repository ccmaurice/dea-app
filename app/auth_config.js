/* DEA App by CcMaurice — Public Auth Configuration (Vercel / Supabase)
 *
 * Paste your FREE Supabase Project URL and `anon` public key below
 * (Project Settings -> API in supabase.com).
 * NEVER put a `service_role` secret key in frontend files!
 *
 * See documentation/SUPABASE_AUTH_SETUP.md for the 5-minute setup guide.
 */
window.DEA_AUTH_CONFIG = {
  supabaseUrl: "https://fpmiljuckgrjzvodehlh.supabase.co",
  supabaseAnonKey: "sb_publishable_QMyryoWARUGQYdtlrhBsVg_4QB91fFj",
  // When true on online deploys (non-localhost), unconfigured Supabase shows
  // a clear "Admin Login Setup Required" lock instead of bypassing auth.
  enforceAuthOnline: true,
};
