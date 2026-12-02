import logging
from datetime import datetime, timezone
from typing import Optional, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.database import get_sqlite_conn
from app.core.security import get_current_user_optional
from app.core.supabase import get_supabase_client, get_supabase_admin_client
from app.schemas.profile import FarmerProfileSetupRequest, FarmerProfileResponse

logger = logging.getLogger("geosense.api.profile")
router = APIRouter()


def _resolve_user_identifier(
    user_id_param: Optional[str],
    current_user: Optional[Dict[str, Any]],
) -> str:
    if user_id_param and user_id_param.strip():
        return user_id_param.strip().lower()
    if current_user:
        email = (current_user.get("email") or "").strip().lower()
        sub = str(current_user.get("sub") or "").strip().lower()
        if email:
            return email
        if sub:
            return sub
    return "guest@geosense.local"


@router.get("/me", response_model=FarmerProfileResponse, summary="Fetch saved farmer profile & onboarding status")
async def get_my_farmer_profile(
    user_id: Optional[str] = Query(None, description="User email or unique ID"),
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional),
):
    ident = _resolve_user_identifier(user_id, current_user)
    conn = get_sqlite_conn()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM farmer_profiles WHERE LOWER(user_identifier) = LOWER(?)",
            (ident,),
        )
        row = cursor.fetchone()
        if not row:
            # Fallback to Supabase profiles + farms when local SQLite is empty (e.g. Vercel cold start)
            sb = get_supabase_admin_client() or get_supabase_client()
            uid = str((current_user or {}).get("sub") or "").strip()
            if sb and uid and len(uid) == 36 and "-" in uid:
                try:
                    p_res = sb.table("profiles").select("*").eq("id", uid).limit(1).execute()
                    f_res = sb.table("farms").select("*").eq("user_id", uid).order("updated_at", desc=True).limit(1).execute()
                    p_data = (p_res.data or [None])[0]
                    f_data = (f_res.data or [None])[0]
                    if p_data and f_data:
                        loc_parts = [p.strip() for p in (f_data.get("location_name") or "").split(",") if p.strip()]
                        village = loc_parts[0] if len(loc_parts) > 0 else ""
                        district = loc_parts[1] if len(loc_parts) > 1 else ""
                        state = loc_parts[2] if len(loc_parts) > 2 else ""
                        crops = f_data.get("primary_crops") or []
                        return FarmerProfileResponse(
                            user_identifier=ident,
                            full_name=p_data.get("full_name") or "",
                            mobile_number=p_data.get("phone") or "",
                            place_village=village,
                            district=district,
                            state=state,
                            latitude=float(f_data["latitude"]) if f_data.get("latitude") is not None else None,
                            longitude=float(f_data["longitude"]) if f_data.get("longitude") is not None else None,
                            farm_area_acres=float(f_data.get("area_acres") or 0.0),
                            soil_type=f_data.get("soil_type") or "",
                            primary_crop=crops[0] if crops else "",
                            irrigation_type=f_data.get("irrigation_source") or "",
                            role=p_data.get("role") or "farmer",
                            preferred_lang=p_data.get("preferred_language") or "en",
                            profile_completed=True,
                            updated_at=p_data.get("updated_at"),
                        )
                except Exception as exc:
                    logger.warning(f"Supabase profile fallback skipped: {exc}")
            return FarmerProfileResponse(user_identifier=ident, profile_completed=False)

        return FarmerProfileResponse(
            user_identifier=row["user_identifier"],
            full_name=row["full_name"] or "",
            mobile_number=row["mobile_number"] or "",
            place_village=row["place_village"] or "",
            district=row["district"] or "",
            state=row["state"] or "",
            latitude=row["latitude"],
            longitude=row["longitude"],
            farm_area_acres=float(row["farm_area_acres"] or 0.0),
            soil_type=row["soil_type"] or "",
            primary_crop=row["primary_crop"] or "",
            irrigation_type=row["irrigation_type"] or "",
            role=(row["role"] if "role" in row.keys() and row["role"] else "farmer"),
            preferred_lang=row["preferred_lang"] or "en",
            profile_completed=bool(row["profile_completed"]),
            updated_at=row["updated_at"],
        )
    finally:
        conn.close()


@router.post("/setup", response_model=FarmerProfileResponse, summary="Save/update farmer onboarding profile")
async def setup_farmer_profile(
    payload: FarmerProfileSetupRequest,
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional),
):
    ident = _resolve_user_identifier(payload.user_identifier, current_user)
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    region_str = ", ".join([p for p in [payload.district.strip(), payload.state.strip()] if p])
    eff_lang = (payload.preferred_lang or "en").strip().lower()
    if eff_lang not in ("en", "hi", "kn", "mr"):
        eff_lang = "en"
    eff_role = (payload.role or "farmer").strip().lower()
    if eff_role not in ("farmer", "agronomist", "researcher", "fpo"):
        eff_role = "farmer"

    conn = get_sqlite_conn()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO farmer_profiles (
                user_identifier, full_name, mobile_number, place_village, district, state,
                latitude, longitude, farm_area_acres, soil_type, primary_crop,
                irrigation_type, role, preferred_lang, profile_completed, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            ON CONFLICT(user_identifier) DO UPDATE SET
                full_name = excluded.full_name,
                mobile_number = excluded.mobile_number,
                place_village = excluded.place_village,
                district = excluded.district,
                state = excluded.state,
                latitude = excluded.latitude,
                longitude = excluded.longitude,
                farm_area_acres = excluded.farm_area_acres,
                soil_type = excluded.soil_type,
                primary_crop = excluded.primary_crop,
                irrigation_type = excluded.irrigation_type,
                role = excluded.role,
                preferred_lang = excluded.preferred_lang,
                profile_completed = 1,
                updated_at = excluded.updated_at
            """,
            (
                ident,
                payload.full_name.strip(),
                payload.mobile_number,
                payload.place_village.strip(),
                payload.district.strip(),
                payload.state.strip(),
                payload.latitude,
                payload.longitude,
                float(payload.farm_area_acres),
                payload.soil_type.strip(),
                payload.primary_crop.strip(),
                payload.irrigation_type.strip(),
                eff_role,
                eff_lang,
                now_iso,
            ),
        )

        # Keep legacy profiles table synchronized for auth/profile consumers
        cursor.execute(
            """
            UPDATE profiles
            SET full_name = ?, phone = ?, region = ?, role = ?, preferred_language = ?, updated_at = ?
            WHERE LOWER(email) = LOWER(?) OR LOWER(id) = LOWER(?)
            """,
            (payload.full_name.strip(), payload.mobile_number, region_str, eff_role, eff_lang, now_iso, ident, ident),
        )
        conn.commit()
    except Exception as exc:
        logger.error(f"Farmer profile setup error: {exc}", exc_info=True)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Could not save farmer profile.")
    finally:
        conn.close()

    # Best-effort Supabase sync when online (uses admin client to bypass RLS safely for backend-verified user)
    supabase = get_supabase_admin_client() or get_supabase_client()
    uid = str((current_user or {}).get("sub") or "").strip()
    if supabase and uid and len(uid) == 36 and "-" in uid:
        try:
            supabase.table("profiles").upsert(
                {
                    "id": uid,
                    "full_name": payload.full_name.strip(),
                    "phone": payload.mobile_number,
                    "region": region_str,
                    "role": eff_role,
                    "preferred_language": eff_lang,
                    "updated_at": now_iso,
                }
            ).execute()
            loc_full = ", ".join([p for p in [payload.place_village.strip(), payload.district.strip(), payload.state.strip()] if p])
            existing_farm = supabase.table("farms").select("id").eq("user_id", uid).limit(1).execute()
            farm_payload = {
                "user_id": uid,
                "name": f"{payload.place_village.strip()} Farm",
                "location_name": loc_full,
                "latitude": payload.latitude,
                "longitude": payload.longitude,
                "area_acres": float(payload.farm_area_acres),
                "soil_type": payload.soil_type.strip(),
                "primary_crops": [payload.primary_crop.strip()],
                "irrigation_source": payload.irrigation_type.strip(),
                "updated_at": now_iso,
            }
            if existing_farm.data:
                supabase.table("farms").update(farm_payload).eq("id", existing_farm.data[0]["id"]).execute()
            else:
                supabase.table("farms").insert(farm_payload).execute()
        except Exception as exc:
            logger.warning(f"Supabase profile/farm sync skipped: {exc}")

    return FarmerProfileResponse(
        user_identifier=ident,
        full_name=payload.full_name.strip(),
        mobile_number=payload.mobile_number,
        place_village=payload.place_village.strip(),
        district=payload.district.strip(),
        state=payload.state.strip(),
        latitude=payload.latitude,
        longitude=payload.longitude,
        farm_area_acres=float(payload.farm_area_acres),
        soil_type=payload.soil_type.strip(),
        primary_crop=payload.primary_crop.strip(),
        irrigation_type=payload.irrigation_type.strip(),
        role=eff_role,
        preferred_lang=eff_lang,
        profile_completed=True,
        updated_at=now_iso,
    )

