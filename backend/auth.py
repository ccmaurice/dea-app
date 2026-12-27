"""Self-hosted local teacher authentication (stdlib PBKDF2-HMAC-SHA256, zero external deps)."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone

from backend.database import new_id, utc_now

DEFAULT_EMAIL = "teacher@school.local"
DEFAULT_PASSWORD = "design2026"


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
    now = utc_now()
    row = conn.execute("SELECT id FROM users WHERE email = ?", (DEFAULT_EMAIL,)).fetchone()
    if not row:
        uid = "local-teacher-001"
        existing_uid = conn.execute("SELECT id FROM users WHERE id = ?", (uid,)).fetchone()
        if existing_uid:
            conn.execute("UPDATE users SET email = ? WHERE id = ?", (DEFAULT_EMAIL, uid))
        else:
            conn.execute(
                "INSERT INTO users (id, school_id, email, full_name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (uid, "local-school-001", DEFAULT_EMAIL, "Design Teacher", "design_teacher", now),
            )
    else:
        uid = row["id"]

    cred = conn.execute("SELECT user_id FROM user_credentials WHERE user_id = ?", (uid,)).fetchone()
    if not cred:
        conn.execute(
            "INSERT INTO user_credentials (user_id, password_hash, updated_at) VALUES (?, ?, ?)",
            (uid, hash_password(DEFAULT_PASSWORD), now),
        )


def login_user(conn: sqlite3.Connection, email: str, password: str) -> dict | None:
    row = conn.execute(
        """SELECT u.id, u.email, u.full_name, u.role, c.password_hash
           FROM users u JOIN user_credentials c ON c.user_id = u.id
           WHERE lower(u.email) = lower(?)""",
        (email.strip(),),
    ).fetchone()
    if not row or not verify_password(password, row["password_hash"]):
        return None
    token = secrets.token_urlsafe(32)
    expires = (datetime.now(timezone.utc) + timedelta(days=14)).replace(microsecond=0).isoformat()
    conn.execute(
        "INSERT INTO auth_sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
        (token, row["id"], expires, utc_now()),
    )
    return {
        "token": token,
        "expires_at": expires,
        "user": {"id": row["id"], "email": row["email"], "full_name": row["full_name"], "role": row["role"]},
    }


def get_session_user(conn: sqlite3.Connection, token: str | None) -> dict | None:
    if not token:
        return None
    row = conn.execute(
        """SELECT s.expires_at, u.id, u.email, u.full_name, u.role
           FROM auth_sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token = ?""",
        (token.strip(),),
    ).fetchone()
    if not row:
        return None
    if row["expires_at"] < utc_now():
        conn.execute("DELETE FROM auth_sessions WHERE token = ?", (token.strip(),))
        return None
    return {"id": row["id"], "email": row["email"], "full_name": row["full_name"], "role": row["role"]}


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
