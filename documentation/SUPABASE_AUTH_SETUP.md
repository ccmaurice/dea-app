# Enable Real Role-Based Login on Vercel (`$0/month` via Supabase)

Your **DEA App by CcMaurice** uses **real server-verified authentication + PostgreSQL Row-Level Security (RLS)** so unauthorized visitors cannot bypass the login gate or access assessment features.

---

## Roles Built In
| Role | Access |
| --- | --- |
| **`admin`** | Full access: **Users & Roles Admin Panel** (approve/disable users, change roles), all school reports, Audit Logs, Assess, Rubrics, Settings, Tools |
| **`coordinator`** | View & moderate department reports across teachers, Assess, Rubrics, History, Tools (no user management) |
| **`teacher`** | Assess ePortfolios, manage own report history, customize class rubric clarifications, use Tools |
| **`student`** | Draft ePortfolio & view own feedback only (blocked from Assess Reports, Admin, KB/Dataset management) |

> **Default-deny security:** Every new account starts as **`is_active = FALSE` (Pending Admin Approval)**. Nobody can use the app until an **`admin`** approves them inside the **Users / Admin** dashboard.

---

## 5-Minute Setup (Free Forever)

### Step 1: Create a free Supabase project
1. Go to **[supabase.com](https://supabase.com/)** → create a free account → **New Project** (name: `dea-app`, choose a strong DB password, pick nearest region).

### Step 2: Run the RBAC schema SQL
1. In Supabase left menu → **SQL Editor → New Query**.
2. Copy-paste the entire contents of [`database/supabase_rbac_schema.sql`](../database/supabase_rbac_schema.sql).
3. Click **Run** (creates `profiles`, `assessment_reports`, `rubric_clarifications`, `audit_logs`, triggers, and strict RLS policies).

### Step 3: Copy your Project URL & Anon Key into `app/auth_config.js`
1. In Supabase → **Project Settings → API**:
   - Copy **Project URL** (e.g., `https://xyzcompany.supabase.co`)
   - Copy **`anon` public key** *(safe for browser when RLS is enabled! NEVER put the `service_role` key in frontend code!)*
2. Open [`app/auth_config.js`](../app/auth_config.js) and paste both values:
   ```js
   window.DEA_AUTH_CONFIG = {
     supabaseUrl: "https://YOUR-PROJECT.supabase.co",
     supabaseAnonKey: "YOUR_ANON_PUBLIC_KEY",
     enforceAuthOnline: true,
   };
   ```
3. Commit & push to GitHub (`git add app/auth_config.js && git commit -m "Connect Supabase RBAC auth" && git push`) — Vercel auto-deploys in ~20 seconds!

### Step 4: Create your first **Admin** account
1. Open **https://dea-app.vercel.app** → click **Request Account / Sign Up** → sign up with your own email & strong password. *(Confirm your email if Supabase asks.)*
2. It will rightly show **"Awaiting Admin Approval"**.
3. Run this **one line** once in Supabase **SQL Editor** (with your email):
   ```sql
   UPDATE public.profiles
   SET role = 'admin', is_active = TRUE
   WHERE lower(email) = lower('you@school.org');
   ```
4. Refresh **https://dea-app.vercel.app** — you now have full **`Admin`** access and can approve teachers, coordinators, and students from the **`Users`** tab with 1 click!

---

## Local PC Mode (`python start_platform.py`)
Your local FastAPI + SQLite backend already enforces real RBAC roles (`admin`, `coordinator`, `teacher`, `student`) with HTTP `401`/`403` protection:
- Default local Admin: **`admin@school.local` / `admin2026`** *(change immediately in Settings!)*
- Default local Teacher: **`teacher@school.local` / `design2026`**
