import logging
import secrets
import socket
import time
import uuid
from typing import Dict, Any, Optional
from datetime import datetime
from urllib.parse import urlparse
import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from app.schemas.auth import (
    UserRegisterRequest,
    UserLoginRequest,
    ForgotPasswordRequest,
    GoogleIdTokenRequest,
    GoogleLocalLoginRequest,
    ProfileResponse,
    ProfileUpdateRequest
)
from app.core.config import settings
from app.core.security import (
    get_current_user_required,
    hash_password,
    verify_password,
    create_local_access_token,
)
from app.core.supabase import get_supabase_client, get_supabase_admin_client
from app.core.database import get_sqlite_conn

logger = logging.getLogger("geosense.api.auth")
router = APIRouter()

_supabase_reach_cache: Dict[str, Any] = {"url": None, "ok": False, "ts": 0.0}


def _is_supabase_reachable(timeout: float = 1.5) -> bool:
    """Fast DNS/TCP check so auth endpoints never stall on dead Supabase URLs."""
    url = (settings.SUPABASE_URL or "").strip()
    if not url or "placeholder" in url.lower() or "your-project" in url.lower():
        return False
    now = time.monotonic()
    if _supabase_reach_cache["url"] == url and (now - _supabase_reach_cache["ts"]) < 30.0:
        return bool(_supabase_reach_cache["ok"])

    ok = False
    try:
        parsed = urlparse(url)
        host = parsed.hostname
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        if host:
            with socket.create_connection((host, port), timeout=timeout):
                ok = True
    except Exception:
        ok = False

    _supabase_reach_cache.update({"url": url, "ok": ok, "ts": now})
    return ok


def _upsert_local_profile(
    user_id: str,
    email: str,
    full_name: str,
    phone: str = None,
    region: str = "Punjab",
    avatar_url: str = None,
    auth_provider: str = "local",
):
    now_str = datetime.utcnow().isoformat() + "Z"
    conn = get_sqlite_conn()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id FROM profiles WHERE id = ? OR (email IS NOT NULL AND lower(email) = lower(?))",
            (user_id, email or ""),
        )
        existing_prof = cursor.fetchone()
        if existing_prof:
            prof_id = str(existing_prof["id"])
            cursor.execute(
                """
                UPDATE profiles
                SET full_name = COALESCE(?, full_name),
                    email = COALESCE(?, email),
                    phone = COALESCE(?, phone),
                    region = COALESCE(?, region),
                    avatar_url = COALESCE(?, avatar_url),
                    auth_provider = COALESCE(?, auth_provider),
                    updated_at = ?
                WHERE id = ?
                """,
                (full_name, email, phone, region, avatar_url, auth_provider, now_str, prof_id),
            )
        else:
            cursor.execute(
                """
                INSERT INTO profiles (id, full_name, email, phone, avatar_url, role, region, preferred_language, auth_provider, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 'farmer', ?, 'en', ?, ?, ?)
                """,
                (user_id, full_name, email, phone, avatar_url, region or "Punjab", auth_provider or "local", now_str, now_str),
            )
        conn.commit()
    finally:
        conn.close()


def _upsert_local_auth_user(
    user_id: str,
    email: str,
    password: str,
    full_name: str,
    phone: str = None,
    region: str = "Punjab",
):
    now_str = datetime.utcnow().isoformat() + "Z"
    pw_hash = hash_password(password)
    conn = get_sqlite_conn()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM local_auth_users WHERE lower(email) = lower(?)", (email,))
        existing = cursor.fetchone()
        if existing:
            uid = str(existing["id"])
            cursor.execute(
                """
                UPDATE local_auth_users
                SET password_hash = ?, full_name = ?, phone = COALESCE(?, phone), region = COALESCE(?, region), updated_at = ?
                WHERE id = ?
                """,
                (pw_hash, full_name, phone, region, now_str, uid),
            )
            conn.commit()
            _upsert_local_profile(uid, email, full_name, phone, region)
            return uid
        cursor.execute(
            """
            INSERT INTO local_auth_users (id, email, password_hash, full_name, phone, region, role, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'farmer', ?, ?)
            """,
            (user_id, email.lower(), pw_hash, full_name, phone, region or "Punjab", now_str, now_str),
        )
        conn.commit()
        _upsert_local_profile(user_id, email.lower(), full_name, phone, region)
        return user_id
    finally:
        conn.close()


def _upsert_oauth_local_user(
    email: str,
    full_name: str,
    region: str = "",
    avatar_url: Optional[str] = None,
    preferred_id: Optional[str] = None,
    provider: str = "google_local",
) -> Dict[str, Any]:
    """Upserts a Google OAuth or Google-Local farmer into geosense_local.db and issues a local JWT."""
    email_norm = email.strip().lower()
    display_name = (full_name or "").strip() or email_norm.split("@")[0] or "Farmer Member"
    farm_region = (region or "").strip()
    now_str = datetime.utcnow().isoformat() + "Z"

    # Resolve or provision a real Supabase auth.users UUID when Supabase Admin is reachable
    supabase_uid: Optional[str] = None
    if _is_supabase_reachable():
        sb_admin = get_supabase_admin_client()
        if sb_admin:
            try:
                created = sb_admin.auth.admin.create_user({
                    "email": email_norm,
                    "email_confirm": True,
                    "user_metadata": {"full_name": display_name, "avatar_url": avatar_url},
                })
                if created and getattr(created, "user", None):
                    supabase_uid = str(created.user.id)
            except Exception:
                try:
                    users_resp = sb_admin.auth.admin.list_users(page=1, per_page=1000)
                    user_list = getattr(users_resp, "users", None) or (users_resp if isinstance(users_resp, list) else [])
                    for u in user_list:
                        if (getattr(u, "email", "") or "").strip().lower() == email_norm:
                            supabase_uid = str(u.id)
                            break
                except Exception as exc:
                    logger.warning(f"Supabase user lookup skipped: {exc}")

            if supabase_uid:
                try:
                    prof_upsert = {
                        "id": supabase_uid,
                        "full_name": display_name,
                        "avatar_url": avatar_url,
                        "updated_at": now_str,
                    }
                    if farm_region:
                        prof_upsert["region"] = farm_region
                    sb_admin.table("profiles").upsert(prof_upsert).execute()
                except Exception as exc:
                    logger.warning(f"Supabase profile upsert skipped: {exc}")

    conn = get_sqlite_conn()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id, region, phone FROM local_auth_users WHERE lower(email) = ?", (email_norm,))
        existing = cursor.fetchone()
        if existing:
            uid = supabase_uid or str(existing["id"])
            effective_region = farm_region if region else (existing["region"] or "Punjab")
            cursor.execute(
                """
                UPDATE local_auth_users
                SET id = ?, full_name = ?, region = COALESCE(?, region), auth_provider = ?, updated_at = ?
                WHERE lower(email) = ?
                """,
                (uid, display_name, effective_region, provider, now_str, email_norm),
            )
            conn.commit()
        else:
            uid = supabase_uid or preferred_id or f"google-{uuid.uuid4()}"
            random_hash = hash_password(secrets.token_urlsafe(32))
            cursor.execute(
                """
                INSERT INTO local_auth_users (id, email, password_hash, full_name, phone, region, role, auth_provider, created_at, updated_at)
                VALUES (?, ?, ?, ?, NULL, ?, 'farmer', ?, ?, ?)
                """,
                (uid, email_norm, random_hash, display_name, farm_region, provider, now_str, now_str),
            )
            conn.commit()
            effective_region = farm_region
    finally:
        conn.close()

    _upsert_local_profile(
        user_id=uid,
        email=email_norm,
        full_name=display_name,
        region=effective_region,
        avatar_url=avatar_url,
        auth_provider=provider,
    )

    token = create_local_access_token(
        user_id=uid,
        email=email_norm,
        full_name=display_name,
        region=effective_region,
        avatar_url=avatar_url,
        role="farmer",
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "auth_source": provider,
        "user": {
            "id": uid,
            "email": email_norm,
            "full_name": display_name,
            "name": display_name,
            "avatar_url": avatar_url,
            "picture": avatar_url,
            "region": effective_region,
            "role": "farmer",
            "auth_provider": provider,
            "provider": provider,
        },
    }


@router.get("/config", summary="Retrieve public auth configuration")
async def get_auth_config():
    """Returns safe public Supabase & Google GSI configuration for client-side OAuth."""
    is_live = bool(
        settings.SUPABASE_URL
        and "placeholder" not in settings.SUPABASE_URL
        and "your-project" not in settings.SUPABASE_URL
    )
    supa_reachable = _is_supabase_reachable(timeout=1.2) if is_live else False
    g_client_id = (settings.GOOGLE_CLIENT_ID or "").strip()
    gsi_enabled = bool(
        g_client_id
        and "placeholder" not in g_client_id.lower()
        and "your-" not in g_client_id.lower()
    )
    return {
        "supabase_url": settings.SUPABASE_URL,
        "supabase_anon_key": settings.SUPABASE_ANON_KEY,
        "is_configured": is_live,
        "supabase_reachable": supa_reachable,
        "google_client_id": g_client_id if gsi_enabled else "",
        "google_gsi_enabled": gsi_enabled,
        "demo_enabled": settings.DEBUG,
        "local_auth_enabled": True,
    }


@router.post("/google", summary="Verify Google Identity Services ID token & issue local session")
async def login_with_google_gsi(payload: GoogleIdTokenRequest):
    """Verifies a Google Identity Services ID token against GOOGLE_CLIENT_ID and persists to geosense_local.db."""
    token_str = payload.credential.strip()
    expected_cid = (
        (settings.GOOGLE_CLIENT_ID or "").strip()
        or "464746964300-kadvl4qnfnfba69k390tcfd9gtgoljoc.apps.googleusercontent.com"
    )
    claims: Optional[Dict[str, Any]] = None

    # 1. Prefer google.oauth2.id_token verification when google-auth is installed
    try:
        from google.oauth2 import id_token as google_id_token
        from google.auth.transport import requests as google_requests

        claims = google_id_token.verify_oauth2_token(
            token_str,
            google_requests.Request(),
            expected_cid,
        )
    except ImportError:
        claims = None
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid Google credential token ({exc}).",
        )

    # 2. Fallback to Google's official tokeninfo endpoint via httpx
    if claims is None:
        try:
            async with httpx.AsyncClient(timeout=6.0) as client:
                resp = await client.get(
                    "https://oauth2.googleapis.com/tokeninfo",
                    params={"id_token": token_str},
                )
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=f"Could not reach Google token verification service ({exc}).",
            )

        if resp.status_code != 200:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired Google credential token.",
            )
        claims = resp.json()

    if expected_cid and claims.get("aud") != expected_cid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google token audience mismatch.",
        )

    email = claims.get("email")
    if not email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Google account email was not returned.",
        )

    if str(claims.get("email_verified", "true")).lower() == "false":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google email address is not verified.",
        )

    return _upsert_oauth_local_user(
        email=email,
        full_name=claims.get("name") or claims.get("given_name") or email.split("@")[0],
        region=payload.region or "Punjab",
        avatar_url=claims.get("picture"),
        preferred_id=f"google-{claims['sub']}" if claims.get("sub") else None,
        provider="google",
    )


@router.post("/google-local", summary="Local Google account sign-in fallback stored in geosense_local.db")
async def login_with_google_local(payload: GoogleLocalLoginRequest):
    """Issues a local farmer session for a Google identity when Supabase/cloud OAuth is unavailable."""
    return _upsert_oauth_local_user(
        email=str(payload.email),
        full_name=payload.full_name,
        region=payload.region or "Punjab",
        avatar_url=payload.avatar_url,
        provider="google_local",
    )


@router.post("/demo", summary="Start a Guest / Local Farm session")
@router.post("/guest", summary="Start a Guest / Local Farm session")
async def guest_or_demo_login():
    """Creates a local guest farmer session for instant exploration."""
    _upsert_local_profile("guest-farmer-local", "guest@geosense.local", "Guest Farmer", region="Karnataka")
    return {
        "access_token": "guest-local-farm-session",
        "token_type": "bearer",
        "auth_source": "guest_local",
        "user": {
            "id": "guest-farmer-local",
            "email": "guest@geosense.local",
            "full_name": "Guest Farmer",
            "region": "Karnataka",
            "role": "farmer",
            "is_guest": True,
        },
    }


@router.post("/register", summary="Register farmer account (Hybrid Supabase + Local SQLite)")
async def register_user(payload: UserRegisterRequest):
    """
    Registers a farmer in Supabase Auth when reachable AND saves salted credentials in
    geosense_local.db so sign-in works immediately even when offline or if email confirmation is required.
    """
    email_norm = payload.email.strip().lower()

    # Check if already registered locally
    conn = get_sqlite_conn()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM local_auth_users WHERE lower(email) = ?", (email_norm,))
    existing = cursor.fetchone()
    conn.close()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists. Please sign in instead.",
        )

    user_id = str(uuid.uuid4())
    supa_session = None
    supa_user = None
    auth_source = "local_sqlite"

    supabase = get_supabase_client() if _is_supabase_reachable() else None
    if supabase:
        try:
            res = supabase.auth.sign_up({
                "email": email_norm,
                "password": payload.password,
                "options": {
                    "data": {
                        "full_name": payload.full_name,
                        "phone": payload.phone,
                        "region": payload.region or "Punjab",
                    }
                },
            })
            if res and res.user:
                user_id = str(res.user.id)
                supa_user = res.user
                supa_session = res.session
                if supa_session and getattr(supa_session, "access_token", None):
                    auth_source = "supabase"
        except Exception as exc:
            err_lower = str(exc).lower()
            if "already registered" in err_lower or "already exists" in err_lower:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This email is already registered. Please sign in.",
                )
            logger.info(f"Supabase signup fallback to local SQLite ({exc})")

    # Always store salted hash locally so login succeeds cleanly with zero email-confirmation deadlock
    stored_uid = _upsert_local_auth_user(
        user_id=user_id,
        email=email_norm,
        password=payload.password,
        full_name=payload.full_name,
        phone=payload.phone,
        region=payload.region or "Punjab",
    )

    local_token = create_local_access_token(
        user_id=stored_uid,
        email=email_norm,
        full_name=payload.full_name,
        region=payload.region or "Punjab",
        phone=payload.phone,
    )
    token_out = supa_session.access_token if (supa_session and getattr(supa_session, "access_token", None)) else local_token

    return {
        "message": "Account created successfully.",
        "access_token": token_out,
        "token_type": "bearer",
        "auth_source": auth_source,
        "user": {
            "id": stored_uid,
            "email": email_norm,
            "full_name": payload.full_name,
            "phone": payload.phone,
            "region": payload.region or "Punjab",
            "role": "farmer",
            "provider": auth_source,
        },
        "supabase_user": supa_user,
    }


@router.post("/login", summary="Sign in with email & password (Hybrid Supabase + Local SQLite)")
async def login_user(payload: UserLoginRequest):
    email_norm = payload.email.strip().lower()

    # 1. Try Supabase Auth first if reachable
    supabase = get_supabase_client() if _is_supabase_reachable() else None
    supa_unreachable_or_unconfirmed = False
    if supabase:
        try:
            res = supabase.auth.sign_in_with_password({
                "email": email_norm,
                "password": payload.password,
            })
            if res and res.session and res.user:
                meta = getattr(res.user, "user_metadata", None) or {}
                uid = str(res.user.id)
                fname = meta.get("full_name") or email_norm.split("@")[0]
                region = meta.get("region") or "Punjab"
                phone = meta.get("phone")
                _upsert_local_auth_user(uid, email_norm, payload.password, fname, phone, region)
                return {
                    "access_token": res.session.access_token,
                    "refresh_token": getattr(res.session, "refresh_token", None),
                    "token_type": "bearer",
                    "auth_source": "supabase",
                    "user": {
                        "id": uid,
                        "email": email_norm,
                        "full_name": fname,
                        "phone": phone,
                        "region": region,
                        "role": "farmer",
                        "provider": "supabase",
                    },
                }
        except Exception as exc:
            logger.info(f"Supabase login notice ({exc}); checking local geosense_local.db fallback")
            supa_unreachable_or_unconfirmed = True

    # 2. Authenticate against local SQLite users table (handles offline mode, local registrations, & unconfirmed Supabase accounts)
    conn = get_sqlite_conn()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM local_auth_users WHERE lower(email) = ?", (email_norm,))
    local_user = cursor.fetchone()
    conn.close()

    if local_user and verify_password(payload.password, local_user["password_hash"]):
        uid = str(local_user["id"])
        token = create_local_access_token(
            user_id=uid,
            email=local_user["email"],
            full_name=local_user["full_name"],
            region=local_user["region"],
            phone=local_user["phone"],
            role=local_user["role"],
        )
        return {
            "access_token": token,
            "token_type": "bearer",
            "auth_source": "local_sqlite",
            "user": {
                "id": uid,
                "email": local_user["email"],
                "full_name": local_user["full_name"],
                "phone": local_user["phone"],
                "region": local_user["region"] or "Punjab",
                "role": local_user["role"] or "farmer",
                "provider": "local_sqlite",
            },
        }

    detail_msg = "Invalid email or password credentials."
    if supa_unreachable_or_unconfirmed and not local_user:
        detail_msg = "Account not found. Check your email or click Sign Up to create an account."
    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=detail_msg)


@router.post("/forgot-password", summary="Request password reset via Supabase or local check")
async def forgot_password(payload: ForgotPasswordRequest):
    email_norm = payload.email.strip().lower()
    sent_cloud = False

    supabase = get_supabase_client() if _is_supabase_reachable() else None
    if supabase:
        try:
            supabase.auth.reset_password_for_email(email_norm)
            sent_cloud = True
        except Exception as exc:
            logger.info(f"Supabase reset_password notice: {exc}")

    conn = get_sqlite_conn()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM local_auth_users WHERE lower(email) = ?", (email_norm,))
    exists_local = cursor.fetchone() is not None
    conn.close()

    if sent_cloud:
        return {
            "status": "sent",
            "message": f"If an account exists for {email_norm}, a password reset link has been sent to your inbox.",
        }
    if exists_local:
        return {
            "status": "local_notice",
            "message": f"Local farm account found for {email_norm}. Email SMTP is disabled in offline/local mode—please sign up with a new account or enter Guest Mode.",
        }
    return {
        "status": "checked",
        "message": f"No active cloud SMTP server is configured offline. Check your inbox if registered via Supabase, or create a new local account.",
    }


@router.post("/sync-profile", response_model=ProfileResponse, summary="Sync or provision user profile after Google OAuth or sign-in")
async def sync_profile(
    profile_data: ProfileUpdateRequest,
    current_user: Dict[str, Any] = Depends(get_current_user_required)
):
    user_id = current_user.get("sub") or current_user.get("id") or "google-user"
    email = current_user.get("email")
    metadata = current_user.get("user_metadata", {})

    full_name = profile_data.full_name or metadata.get("full_name") or metadata.get("name") or (email.split("@")[0] if email else "Farmer Member")
    avatar_url = profile_data.avatar_url or metadata.get("avatar_url") or metadata.get("picture")
    phone = profile_data.phone or metadata.get("phone")
    region = profile_data.region or metadata.get("region") or "Punjab"
    now_iso = datetime.utcnow().isoformat() + "Z"

    # Persist in local SQLite first so it's always guaranteed available
    try:
        _upsert_local_profile(user_id, email or "", full_name, phone, region, avatar_url)
    except Exception as e:
        logger.error(f"Local sqlite sync error: {e}")

    # Sync to Supabase when online and non-guest/non-local UUID
    supabase = (get_supabase_admin_client() or get_supabase_client()) if _is_supabase_reachable() else None
    if supabase and user_id and "demo" not in user_id and "guest" not in user_id:
        try:
            res = supabase.table("profiles").select("*").eq("id", user_id).execute()
            if res.data and len(res.data) > 0:
                update_payload = {"updated_at": now_iso}
                if full_name: update_payload["full_name"] = full_name
                if avatar_url: update_payload["avatar_url"] = avatar_url
                if phone: update_payload["phone"] = phone
                if region: update_payload["region"] = region
                up_res = supabase.table("profiles").update(update_payload).eq("id", user_id).execute()
                row = up_res.data[0] if up_res.data else res.data[0]
            else:
                insert_payload = {
                    "id": user_id,
                    "full_name": full_name,
                    "phone": phone,
                    "avatar_url": avatar_url,
                    "role": "farmer",
                    "region": region,
                    "preferred_language": "en",
                    "created_at": now_iso,
                    "updated_at": now_iso
                }
                in_res = supabase.table("profiles").insert(insert_payload).execute()
                row = in_res.data[0] if in_res.data else insert_payload

            return ProfileResponse(
                id=str(row["id"]),
                full_name=row.get("full_name", full_name),
                email=email,
                phone=row.get("phone"),
                avatar_url=row.get("avatar_url"),
                role=row.get("role", "farmer"),
                region=row.get("region"),
                created_at=str(row.get("created_at", now_iso))
            )
        except Exception as e:
            logger.warning(f"Supabase profile sync error: {e}")

    return ProfileResponse(
        id=user_id or "guest-farmer-local",
        full_name=full_name,
        email=email,
        phone=phone,
        avatar_url=avatar_url,
        role="farmer",
        region=region,
        created_at=now_iso
    )


@router.get("/me", response_model=ProfileResponse, summary="Get current farmer profile")
async def get_my_profile(current_user: Dict[str, Any] = Depends(get_current_user_required)):
    user_id = current_user.get("sub", "") or current_user.get("id", "")
    email = current_user.get("email")

    supabase = get_supabase_client() if _is_supabase_reachable() else None
    if supabase and user_id and "demo" not in user_id and "guest" not in user_id and current_user.get("iss") != "geosense-local":
        try:
            res = supabase.table("profiles").select("*").eq("id", user_id).single().execute()
            if res.data:
                row = res.data
                return ProfileResponse(
                    id=str(row["id"]),
                    full_name=row.get("full_name", "Farmer"),
                    email=email,
                    phone=row.get("phone"),
                    avatar_url=row.get("avatar_url"),
                    role=row.get("role", "farmer"),
                    region=row.get("region"),
                    created_at=row.get("created_at", "")
                )
        except Exception as e:
            logger.warning(f"Could not load profile from Supabase: {e}")

    # Local SQLite database lookup
    try:
        conn = get_sqlite_conn()
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM profiles WHERE id = ?", (user_id,))
        row = cursor.fetchone()
        conn.close()
        if row:
            return ProfileResponse(
                id=str(row["id"]),
                full_name=row["full_name"],
                email=row["email"] or email,
                phone=row["phone"],
                avatar_url=row["avatar_url"],
                role=row["role"] or "farmer",
                region=row["region"] or "Punjab",
                created_at=str(row["created_at"])
            )
    except Exception as e:
        logger.warning(f"Local sqlite load profile warning: {e}")

    metadata = current_user.get("user_metadata", {})
    return ProfileResponse(
        id=user_id or "guest-farmer-local",
        full_name=metadata.get("full_name") or metadata.get("name") or email or "Farmer Member",
        email=email,
        phone=metadata.get("phone"),
        avatar_url=metadata.get("avatar_url") or metadata.get("picture"),
        role="farmer",
        region=metadata.get("region") or "Punjab",
        created_at=datetime.utcnow().isoformat() + "Z"
    )
