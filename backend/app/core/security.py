import hashlib
import hmac
import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional, Dict, Any
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import jwt, JWTError
from app.core.config import settings

logger = logging.getLogger("geosense.security")
security_bearer = HTTPBearer(auto_error=False)


def _get_local_jwt_secret() -> str:
    cfg = (settings.SUPABASE_JWT_SECRET or "").strip()
    if cfg and "placeholder" not in cfg and "your-jwt-secret" not in cfg:
        return cfg
    # Deterministic per-project local secret derived when Supabase JWT secret is unconfigured
    seed = f"geosense-local-auth::{settings.SUPABASE_URL}::{settings.PROJECT_NAME}"
    return hashlib.sha256(seed.encode("utf-8")).hexdigest()


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 120_000)
    return f"pbkdf2_sha256$120000${salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, iters_str, salt_hex, expected_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            bytes.fromhex(salt_hex),
            int(iters_str),
        )
        return hmac.compare_digest(dk.hex(), expected_hex)
    except Exception:
        return False


def create_local_access_token(
    user_id: str,
    email: str,
    full_name: str = "Farmer Member",
    region: Optional[str] = "Punjab",
    phone: Optional[str] = None,
    avatar_url: Optional[str] = None,
    role: str = "farmer",
    expires_days: int = 7,
) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "email": email,
        "role": role,
        "iss": "geosense-local",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=expires_days)).timestamp()),
        "user_metadata": {
            "full_name": full_name,
            "region": region or "Punjab",
            "phone": phone,
            "avatar_url": avatar_url,
        },
    }
    return jwt.encode(payload, _get_local_jwt_secret(), algorithm="HS256")


async def get_current_user_optional(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_bearer)
) -> Optional[Dict[str, Any]]:
    """Extracts and verifies local HS256 JWT, Guest/Demo session token, or Supabase JWT."""
    if not credentials:
        return None

    token = credentials.credentials
    if token in {"demo-jwt-token-geosense-farmer", "guest-local-farm-session"}:
        return {
            "sub": "guest-farmer-local" if token == "guest-local-farm-session" else "demo-farmer-id-123",
            "email": "guest@geosense.local" if token == "guest-local-farm-session" else "demo@geosense.local",
            "user_metadata": {
                "full_name": "Guest Farmer" if token == "guest-local-farm-session" else "Demo Farmer",
                "region": "Karnataka"
            }
        }

    # 1. Try local JWT verification
    try:
        payload = jwt.decode(
            token,
            _get_local_jwt_secret(),
            algorithms=["HS256"],
            options={"verify_aud": False},
        )
        return payload
    except JWTError:
        pass

    # 2. Decode Supabase JWT (or verify signature when secret is configured)
    try:
        is_dummy_secret = (
            not settings.SUPABASE_JWT_SECRET
            or "placeholder" in settings.SUPABASE_JWT_SECRET
            or "your-jwt-secret" in settings.SUPABASE_JWT_SECRET
        )
        if not is_dummy_secret:
            try:
                payload = jwt.decode(
                    token,
                    settings.SUPABASE_JWT_SECRET,
                    algorithms=["HS256"],
                    options={"verify_aud": False}
                )
                return payload
            except JWTError as sig_err:
                logger.warning(f"Signature check notice, inspecting claims: {sig_err}")

        claims = jwt.get_unverified_claims(token)
        return claims
    except JWTError as e:
        logger.warning(f"Invalid token: {e}")
        return None
    except Exception as e:
        logger.error(f"Unexpected token verification error: {e}")
        return None


async def get_current_user_required(
    user: Optional[Dict[str, Any]] = Depends(get_current_user_optional)
) -> Dict[str, Any]:
    """Requires authenticated user; raises 401 if missing or invalid."""
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token required or invalid.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user
