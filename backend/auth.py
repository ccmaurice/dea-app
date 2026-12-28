"""Self-hosted Role-Based Auth (RBAC) for local FastAPI backend.

Roles: admin | coordinator | teacher | student
Password hashing: stdlib PBKDF2-HMAC-SHA256 with per-user random salt.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone

from backend.database import new_id, utc_now

VALID_ROLES = ("admin", "coordinator", "teacher", "student")
DEFAULT_ADMIN_EMAIL = "admin@school.local"
DEFAULT_ADMIN_PASSWORD = "admin2026"
DEFAULT_TEACHER_EMAIL = "teacher@school.local"
DEFAULT_TEACHER_PASSWORD = "design2026"


def hash_password(password: str, salt: str | None = None) -> str:
    salt_hex = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), 120_000)
    return f"pbkdf2${salt_hex}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    if not stored or not stored.startswith("pbkdf2$"):
        return False
    _, salt_hex, expected_hex = stored.split("$", 2)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), 120_000)
    return hmac.compare_digest(dk.hex(), expected_hex)


def ensure_auth_tables_and_seed(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS user_credentials (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            password_hash TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS auth_sessions (
            token TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        """
    )
    # Migrate older DBs missing is_active on user_credentials
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(user_credentials)").fetchall()}
    if "is_active" not in cols:
        conn.execute("ALTER TABLE user_credentials ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1")

    # Normalize legacy role names from v1 schema so existing accounts retain proper access
    conn.execute("UPDATE users SET role = 'teacher' WHERE role = 'design_teacher'")
    conn.execute("UPDATE users SET role = 'coordinator' WHERE role = 'design_coordinator'")
    conn.execute("UPDATE users SET role = 'admin' WHERE role IN ('super_admin', 'school_admin')")

    now = utc_now()
    # Ensure default local school
    conn.execute(
        "INSERT OR IGNORE INTO schools (id, name, code, created_at) VALUES (?, ?, ?, ?)",
        ("local-school-001", "Local Design Department", "LOCAL", now),
    )

    # Seed Admin + Teacher accounts idempotently
    for uid, email, name, role, pw in (
        ("local-admin-001", DEFAULT_ADMIN_EMAIL, "Department Admin", "admin", DEFAULT_ADMIN_PASSWORD),
        ("local-teacher-001", DEFAULT_TEACHER_EMAIL, "Design Teacher", "teacher", DEFAULT_TEACHER_PASSWORD),
    ):
        row = conn.execute("SELECT id FROM users WHERE lower(email) = lower(?)", (email,)).fetchone()
        if not row:
            existing_uid = conn.execute("SELECT id FROM users WHERE id = ?", (uid,)).fetchone()
            target_uid = new_id() if existing_uid else uid
            conn.execute(
                "INSERT INTO users (id, school_id, email, full_name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (target_uid, "local-school-001", email, name, role, now),
            )
            uid = target_uid
        else:
            uid = row["id"]
        cred = conn.execute("SELECT user_id FROM user_credentials WHERE user_id = ?", (uid,)).fetchone()
        if not cred:
            conn.execute(
                "INSERT INTO user_credentials (user_id, password_hash, is_active, updated_at) VALUES (?, ?, 1, ?)",
                (uid, hash_password(pw), now),
            )


def login_user(conn: sqlite3.Connection, email: str, password: str) -> tuple[dict | None, str]:
    row = conn.execute(
        """SELECT u.id, u.email, u.full_name, u.role, c.password_hash, c.is_active
           FROM users u JOIN user_credentials c ON c.user_id = u.id
           WHERE lower(u.email) = lower(?)""",
        (email.strip(),),
    ).fetchone()
    if not row or not verify_password(password, row["password_hash"]):
        return None, "Invalid email or password."
    if not row["is_active"]:
        return None, "Account is pending admin approval or disabled."
    token = secrets.token_urlsafe(32)
    expires = (datetime.now(timezone.utc) + timedelta(days=14)).replace(microsecond=0).isoformat()
    conn.execute(
        "INSERT INTO auth_sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
        (token, row["id"], expires, utc_now()),
    )
    return (
        {
            "token": token,
            "expires_at": expires,
            "user": {
                "id": row["id"],
                "email": row["email"],
                "full_name": row["full_name"],
                "role": row["role"],
                "is_active": bool(row["is_active"]),
            },
        },
        "",
    )


def register_pending_user(conn: sqlite3.Connection, email: str, password: str, full_name: str) -> tuple[dict | None, str]:
    email = email.strip().lower()
    if "@" not in email:
        return None, "Enter a valid email address."
    if len(password) < 6:
        return None, "Password must be at least 6 characters."
    if conn.execute("SELECT id FROM users WHERE lower(email) = ?", (email,)).fetchone():
        return None, "An account with that email already exists."
    uid = new_id()
    now = utc_now()
    conn.execute(
        "INSERT INTO users (id, school_id, email, full_name, role, created_at) VALUES (?, ?, ?, ?, 'teacher', ?)",
        (uid, "local-school-001", email, full_name.strip() or email.split("@")[0], now),
    )
    # Default-deny: ALWAYS starts inactive until Admin approves!
    conn.execute(
        "INSERT INTO user_credentials (user_id, password_hash, is_active, updated_at) VALUES (?, ?, 0, ?)",
        (uid, hash_password(password), now),
    )
    return {"id": uid, "email": email, "full_name": full_name.strip(), "role": "teacher", "is_active": False}, ""


def get_session_user(conn: sqlite3.Connection, token: str | None) -> dict | None:
    if not token:
        return None
    row = conn.execute(
        """SELECT s.expires_at, u.id, u.email, u.full_name, u.role, c.is_active
           FROM auth_sessions s
           JOIN users u ON u.id = s.user_id
           JOIN user_credentials c ON c.user_id = u.id
           WHERE s.token = ?""",
        (token.strip(),),
    ).fetchone()
    if not row or not row["is_active"]:
        return None
    if row["expires_at"] < utc_now():
        conn.execute("DELETE FROM auth_sessions WHERE token = ?", (token.strip(),))
        return None
    return {
        "id": row["id"],
        "email": row["email"],
        "full_name": row["full_name"],
        "role": row["role"],
        "is_active": bool(row["is_active"]),
    }


def logout_token(conn: sqlite3.Connection, token: str) -> None:
    conn.execute("DELETE FROM auth_sessions WHERE token = ?", (token.strip(),))


def change_password(conn: sqlite3.Connection, user_id: str, old_pw: str, new_pw: str) -> tuple[bool, str]:
    if len(new_pw) < 6:
        return False, "New password must be at least 6 characters."
    row = conn.execute("SELECT password_hash FROM user_credentials WHERE user_id = ?", (user_id,)).fetchone()
    if not row or not verify_password(old_pw, row["password_hash"]):
        return False, "Current password is incorrect."
    conn.execute(
        "UPDATE user_credentials SET password_hash = ?, updated_at = ? WHERE user_id = ?",
        (hash_password(new_pw), utc_now(), user_id),
    )
    return True, "Password updated successfully."


def list_all_users(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        """SELECT u.id, u.email, u.full_name, u.role, u.created_at, COALESCE(c.is_active, 0) AS is_active
           FROM users u LEFT JOIN user_credentials c ON c.user_id = u.id
           ORDER BY COALESCE(c.is_active, 0) ASC, u.created_at DESC"""
    ).fetchall()
    return [{**dict(r), "is_active": bool(r["is_active"])} for r in rows]


def create_user_by_admin(conn: sqlite3.Connection, email: str, password: str, full_name: str, role: str, is_active: bool = True) -> tuple[dict | None, str]:
    role = role.lower().strip()
    if role not in VALID_ROLES:
        return None, f"Invalid role '{role}'. Expected one of {VALID_ROLES}."
    if "@" not in email:
        return None, "Enter a valid email address."
    if len(password) < 6:
        return None, "Password must be at least 6 characters."
    if conn.execute("SELECT id FROM users WHERE lower(email) = lower(?)", (email.strip(),)).fetchone():
        return None, "Email already exists."
    uid = new_id()
    now = utc_now()
    conn.execute(
        "INSERT INTO users (id, school_id, email, full_name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        (uid, "local-school-001", email.strip().lower(), full_name.strip() or email.split("@")[0], role, now),
    )
    conn.execute(
        "INSERT INTO user_credentials (user_id, password_hash, is_active, updated_at) VALUES (?, ?, ?, ?)",
        (uid, hash_password(password), 1 if is_active else 0, now),
    )
    return {"id": uid, "email": email.strip().lower(), "full_name": full_name.strip(), "role": role, "is_active": is_active}, ""


def update_user_by_admin(conn: sqlite3.Connection, user_id: str, role: str | None = None, is_active: bool | None = None) -> tuple[bool, str]:
    row = conn.execute("SELECT id FROM users WHERE id = ?", (user_id,)).fetchone()
    if not row:
        return False, "User not found."
    if role is not None:
        r = role.lower().strip()
        if r not in VALID_ROLES:
            return False, f"Invalid role '{r}'."
        conn.execute("UPDATE users SET role = ? WHERE id = ?", (r, user_id))
    if is_active is not None:
        conn.execute("UPDATE user_credentials SET is_active = ?, updated_at = ? WHERE user_id = ?", (1 if is_active else 0, utc_now(), user_id))
        if not is_active:
            # Immediately revoke active sessions when disabling a user!
            conn.execute("DELETE FROM auth_sessions WHERE user_id = ?", (user_id,))
    return True, "User updated."
