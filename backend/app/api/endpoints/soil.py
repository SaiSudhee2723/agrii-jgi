import logging
import uuid
import json
from datetime import datetime
from typing import Optional, Dict, Any, List
from fastapi import APIRouter, UploadFile, File, Form, Request, HTTPException, status, Depends
from app.schemas.soil import (
    SoilAnalysisReport,
    ManualSoilTestCreate,
    SoilTestRecord,
    NPKPredictionResponse,
)
from app.services.soil_service import SoilAnalysisService
from app.services.npk_inference_service import NPKInferenceService
from app.services.soil_validator import validate_soil_image
from app.core.security import get_current_user_optional, get_current_user_required
from app.core.supabase import get_supabase_client, get_supabase_admin_client
from app.core.database import get_sqlite_conn

logger = logging.getLogger("geosense.api.soil")
router = APIRouter()

ALLOWED_MIME_TYPES = {"image/jpeg", "image/png", "image/webp", "image/jpg"}
MAX_FILE_SIZE = 15 * 1024 * 1024  # 15 MB

@router.post("/analyze", response_model=SoilAnalysisReport, summary="Analyze soil image for physical attributes & quality checks")
async def analyze_soil_image(
    file: UploadFile = File(..., description="Soil image captured from mobile camera or gallery upload"),
    lang: Optional[str] = Form("en"),
    language: Optional[str] = Form(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional)
):
    """
    Module 1: Optical Soil Image Quality & Physical Evaluation.
    Runs Two-Stage Soil-Only Domain Gatekeeper before physical evaluation.
    """
    eff_lang = (language or lang or "en").strip().lower()
    if file.content_type not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid image type '{file.content_type}'. Supported formats: JPEG, PNG, WEBP."
        )

    try:
        contents = await file.read()
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to read image stream: {str(e)}"
        )

    if len(contents) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Image size exceeds the 15 MB limit."
        )

    # Two-Stage Soil-Only Domain Gatekeeper
    gate = validate_soil_image(contents, lang=eff_lang)
    if not gate["is_soil"]:
        return SoilAnalysisReport(
            is_soil=False,
            status="rejected",
            quality_status="rejected",
            detected_subject=gate["detected_subject"],
            reason=gate["reason"],
            detected_language=eff_lang if eff_lang in ("en", "hi", "kn", "mr") else "en",
            quality_metrics=None,
            color_analysis=None,
            nitrogen_level=None,
            phosphorus_level=None,
            potassium_level=None,
            scientific_disclaimer=gate["reason"],
            lab_test_recommended=True,
            recommendations=[],
            raw_details={"gatekeeper": gate},
            created_at=datetime.utcnow().isoformat() + "Z",
        )

    try:
        report = SoilAnalysisService.evaluate_image_bytes(contents)
        report.is_soil = True
        report.status = report.quality_status
        report.detected_language = eff_lang if eff_lang in ("en", "hi", "kn", "mr") else "en"
        report.raw_details["gatekeeper"] = gate
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(ve))
    except Exception as e:
        logger.error(f"Soil analysis failed unexpectedly: {e}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Soil analysis processing error.")

    user_id = current_user.get("sub") if current_user else "anonymous"
    now_str = datetime.utcnow().isoformat() + "Z"
    rec_id = str(uuid.uuid4())
    report.id = rec_id
    report.created_at = now_str

    # Persist analysis to database
    try:
        conn = get_sqlite_conn()
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO soil_analysis (
                id, user_id, quality_status, quality_details, color_metrics,
                soil_texture_estimate, soil_condition, measurement_type,
                scientific_disclaimer, lab_test_recommended, recommendations, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            rec_id, user_id, report.quality_status,
            json.dumps(report.quality_metrics.model_dump()),
            json.dumps(report.color_analysis.model_dump()),
            report.color_analysis.estimated_soil_texture,
            report.color_analysis.color_description,
            "optical_camera",
            report.scientific_disclaimer,
            1 if report.lab_test_recommended else 0,
            json.dumps(report.recommendations),
            now_str
        ))
        conn.commit()
        conn.close()
    except Exception as e:
        logger.warning(f"Could not save soil image analysis to local database: {e}")

    # Also persist to Supabase if available
    supabase = get_supabase_admin_client() or get_supabase_client()
    if supabase and user_id != "anonymous":
        try:
            supabase.table("soil_analysis").insert({
                "id": rec_id,
                "user_id": user_id,
                "quality_status": report.quality_status,
                "quality_details": report.quality_metrics.model_dump(),
                "color_metrics": report.color_analysis.model_dump(),
                "soil_texture_estimate": report.color_analysis.estimated_soil_texture,
                "soil_condition": report.color_analysis.color_description,
                "scientific_disclaimer": report.scientific_disclaimer,
                "lab_test_recommended": report.lab_test_recommended,
                "recommendations": report.recommendations
            }).execute()
        except Exception as e:
            logger.warning(f"Could not persist soil analysis to Supabase: {e}")

    return report


@router.post(
    "/predict-npk",
    response_model=NPKPredictionResponse,
    summary="Predict soil/leaf NPK levels via trained ONNX vision model (multipart upload or base64 JSON)"
)
async def predict_soil_npk(
    request: Request,
    file: Optional[UploadFile] = File(None, description="Captured or uploaded soil/leaf image"),
    lang: Optional[str] = Form("en"),
    language: Optional[str] = Form(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional)
):
    """
    Module 1 Vision NPK Inference Endpoint:
    Accepts either multipart image UploadFile (`file`) or JSON `{ "image_base64": "...", "lang": "hi" }`
    from camera-service.js, runs OpenCV Gray-World/LAB preprocessing + npk_model.onnx inference,
    persists the scan into geosense_local.db, and returns localized N, P, K values + recommendations.
    """
    contents: Optional[bytes] = None
    eff_lang = (language or lang or "en").strip().lower()

    if file is not None:
        if file.content_type and file.content_type not in ALLOWED_MIME_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid image type '{file.content_type}'. Supported formats: JPEG, PNG, WEBP."
            )
        contents = await file.read()
    else:
        content_type = (request.headers.get("content-type") or "").lower()
        if "application/json" in content_type:
            try:
                body = await request.json()
            except Exception as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid JSON payload: {exc}")
            b64_img = body.get("image_base64") or body.get("image")
            if not b64_img:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Missing 'image_base64' field.")
            eff_lang = (body.get("lang") or body.get("language") or eff_lang or "en").strip().lower()
            try:
                contents = NPKInferenceService.decode_base64_image(b64_img)
            except ValueError as ve:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Provide either multipart 'file' upload or JSON body with 'image_base64'."
            )

    if len(contents) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Image size exceeds the 15 MB limit."
        )

    # Two-Stage Soil-Only Domain Gatekeeper: abort before npk_model.onnx if not bare soil
    gate = validate_soil_image(contents, lang=eff_lang)
    if not gate["is_soil"]:
        return NPKPredictionResponse(
            is_soil=False,
            status="rejected",
            detected_subject=gate["detected_subject"],
            reason=gate["reason"],
            nitrogen=None,
            phosphorus=None,
            potassium=None,
            status_localized=None,
            detected_language=eff_lang if eff_lang in ("en", "hi", "kn", "mr") else "en",
            model_source="soil_gatekeeper",
            inference_engine="Two-Stage Soil Gatekeeper (MobileNetV2 + OpenCV)",
            quality_metrics=None,
            recommendations=[],
            scientific_disclaimer=gate["reason"],
            created_at=datetime.utcnow().isoformat() + "Z",
        )

    try:
        prediction = NPKInferenceService.predict_from_bytes(contents, lang=eff_lang)
        prediction.is_soil = True
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(ve))
    except FileNotFoundError as fnf:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(fnf))
    except Exception as exc:
        logger.error(f"NPK vision inference error: {exc}", exc_info=True)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="NPK vision inference failed.")

    user_id = current_user.get("sub") if current_user else "anonymous"
    now_str = datetime.utcnow().isoformat() + "Z"
    rec_id = str(uuid.uuid4())
    prediction.id = rec_id
    prediction.created_at = now_str

    summary = (
        f"Vision AI NPK Scan: N={prediction.nitrogen} ({prediction.status.N}), "
        f"P={prediction.phosphorus} ({prediction.status.P}), "
        f"K={prediction.potassium} ({prediction.status.K}) kg/ha"
    )

    try:
        conn = get_sqlite_conn()
        cursor = conn.cursor()
        q_json = json.dumps(prediction.quality_metrics.model_dump()) if prediction.quality_metrics else "{}"
        cursor.execute("""
            INSERT INTO soil_analysis (
                id, user_id, quality_status, quality_details, color_metrics,
                soil_texture_estimate, soil_condition, nitrogen_ppm, phosphorus_ppm, potassium_ppm,
                measurement_type, lab_name, scientific_disclaimer, lab_test_recommended, recommendations, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            rec_id,
            user_id,
            "passed" if (not prediction.quality_metrics or prediction.quality_metrics.is_acceptable) else "suboptimal",
            q_json,
            json.dumps(prediction.status.model_dump()),
            "Vision ONNX Regression",
            summary,
            prediction.nitrogen,
            prediction.phosphorus,
            prediction.potassium,
            "vision_npk_onnx",
            "Geosense Vision NPK (ONNX)",
            prediction.scientific_disclaimer,
            1,
            json.dumps(prediction.recommendations),
            now_str
        ))
        conn.commit()
        conn.close()
    except Exception as e:
        logger.warning(f"Could not save NPK vision scan to local database: {e}")

    supabase = get_supabase_admin_client() or get_supabase_client()
    if supabase and user_id != "anonymous":
        try:
            supabase.table("soil_analysis").insert({
                "id": rec_id,
                "user_id": user_id,
                "quality_status": "passed",
                "soil_condition": summary,
                "nitrogen_level": f"{prediction.nitrogen} kg/ha ({prediction.status.N})",
                "phosphorus_level": f"{prediction.phosphorus} kg/ha ({prediction.status.P})",
                "potassium_level": f"{prediction.potassium} kg/ha ({prediction.status.K})",
                "recommendations": prediction.recommendations
            }).execute()
        except Exception as e:
            logger.warning(f"Could not persist NPK vision scan to Supabase: {e}")

    return prediction

@router.post("/manual", response_model=SoilTestRecord, summary="Save actual soil laboratory or physical sensor test")
async def save_manual_soil_test(
    test_in: ManualSoilTestCreate,
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional)
):
    """
    Module 1: Real Soil NPK & Chemical Lab Test Ingestion.
    Accepts verified lab assay measurements (Nitrogen, Phosphorus, Potassium, pH, EC, Moisture)
    with laboratory certification attribution and saves to database.
    """
    user_id = current_user.get("sub") if current_user else "anonymous"
    now_str = datetime.utcnow().isoformat() + "Z"
    rec_id = str(uuid.uuid4())

    # Build agronomic recommendations based on real lab measurements
    recs = []
    if test_in.ph < 6.0:
        recs.append("Soil is acidic (pH < 6.0). Consider applying agricultural lime (calcium carbonate) to buffer acidity.")
    elif test_in.ph > 7.8:
        recs.append("Soil is alkaline (pH > 7.8). Apply gypsum or elemental sulfur to facilitate micronutrient uptake.")

    if test_in.nitrogen < 50:
        recs.append("Low nitrogen detected. Incorporate organic green manure, well-decomposed FYM, or split urea application.")
    elif test_in.nitrogen > 150:
        recs.append("Nitrogen level is high. Restrict synthetic N fertilizers to prevent vegetative lodging and leaching.")

    if test_in.phosphorus < 20:
        recs.append("Phosphorus is deficient (<20 kg/ha). Apply single superphosphate (SSP) or DAP placed in the root zone.")

    if test_in.potassium < 50:
        recs.append("Potassium is low. Apply Muriate of Potash (MOP) to improve plant vigor, disease resistance, and grain filling.")

    if not recs:
        recs.append("Soil nutrient balance is within normal agronomic ranges. Maintain standard maintenance fertility.")

    summary = f"Lab Verified Assay: N={test_in.nitrogen} kg/ha, P={test_in.phosphorus} kg/ha, K={test_in.potassium} kg/ha, pH={test_in.ph}"
    data_source_label = f"Certified Laboratory ({test_in.lab_name})" if test_in.measurement_type == "laboratory_report" else (
        "Physical Soil Sensor Kit" if test_in.measurement_type == "physical_sensor" else "Farmer Manual Measurement Entry"
    )

    try:
        conn = get_sqlite_conn()
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO soil_analysis (
                id, user_id, quality_status, quality_details, color_metrics,
                soil_texture_estimate, soil_condition, nitrogen_ppm, phosphorus_ppm, potassium_ppm,
                soil_ph, electrical_conductivity, moisture_pct, measurement_type, lab_name,
                scientific_disclaimer, lab_test_recommended, recommendations, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            rec_id, user_id, "passed", "{}", "{}",
            "Verified by Lab Analysis", summary,
            test_in.nitrogen, test_in.phosphorus, test_in.potassium,
            test_in.ph, test_in.electrical_conductivity or 0.0, test_in.moisture or 0.0,
            test_in.measurement_type, test_in.lab_name or "Local Agricultural Lab",
            "Actual laboratory assay entry verified by farmer input.", 0,
            json.dumps(recs), now_str
        ))
        conn.commit()
        conn.close()
    except Exception as e:
        logger.error(f"Failed to persist soil test to local db: {e}")

    # Also persist to Supabase if connected
    supabase = get_supabase_admin_client() or get_supabase_client()
    if supabase and user_id != "anonymous":
        try:
            supabase.table("soil_analysis").insert({
                "id": rec_id,
                "user_id": user_id,
                "quality_status": "passed",
                "soil_condition": summary,
                "nitrogen_level": f"{test_in.nitrogen} kg/ha",
                "phosphorus_level": f"{test_in.phosphorus} kg/ha",
                "potassium_level": f"{test_in.potassium} kg/ha",
                "recommendations": recs
            }).execute()
        except Exception as e:
            logger.warning(f"Could not persist manual soil test to Supabase: {e}")

    return SoilTestRecord(
        id=rec_id,
        user_id=user_id,
        measurement_type=test_in.measurement_type,
        nitrogen=test_in.nitrogen,
        phosphorus=test_in.phosphorus,
        potassium=test_in.potassium,
        ph=test_in.ph,
        electrical_conductivity=test_in.electrical_conductivity,
        moisture=test_in.moisture,
        lab_name=test_in.lab_name,
        soil_texture="Lab Verified",
        condition_summary=summary,
        recommendations=recs,
        created_at=now_str,
        data_source=data_source_label
    )

@router.get("/history", response_model=List[SoilTestRecord], summary="Get genuine soil test records for the authenticated user")
async def get_soil_test_history(
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_optional)
):
    """
    Returns authentic soil test history for the signed-in farmer.
    Returns an empty list if no soil tests have been submitted.
    """
    user_id = current_user.get("sub") if current_user else "anonymous"

    conn = get_sqlite_conn()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT * FROM soil_analysis
        WHERE user_id = ? OR user_id = 'anonymous'
        ORDER BY created_at DESC LIMIT 20
    """, (user_id,))
    rows = cursor.fetchall()
    conn.close()

    results = []
    for r in rows:
        m_type = r["measurement_type"] or "optical_camera"
        data_source = (
            f"Laboratory Assay ({r['lab_name']})" if m_type == "laboratory_report" else (
                "Physical Field Sensor" if m_type == "physical_sensor" else (
                    "Vision NPK ONNX Model" if m_type == "vision_npk_onnx" else (
                        "Manual Farmer Entry" if m_type == "manual_entry" else "Camera Physical Image Scan"
                    )
                )
            )
        )
        try:
            recs = json.loads(r["recommendations"]) if r["recommendations"] else []
        except Exception:
            recs = []

        results.append(SoilTestRecord(
            id=r["id"],
            user_id=r["user_id"],
            measurement_type=m_type,
            nitrogen=r["nitrogen_ppm"],
            phosphorus=r["phosphorus_ppm"],
            potassium=r["potassium_ppm"],
            ph=r["soil_ph"],
            electrical_conductivity=r["electrical_conductivity"],
            moisture=r["moisture_pct"],
            lab_name=r["lab_name"],
            soil_texture=r["soil_texture_estimate"] or "Standard Field Soil",
            condition_summary=r["soil_condition"],
            recommendations=recs,
            created_at=r["created_at"],
            data_source=data_source
        ))

    if not rows and user_id != "anonymous" and len(str(user_id)) == 36 and "-" in str(user_id):
        sb = get_supabase_admin_client() or get_supabase_client()
        if sb:
            try:
                sb_res = sb.table("soil_analysis").select("*").eq("user_id", str(user_id)).order("created_at", desc=True).limit(20).execute()
                for item in (sb_res.data or []):
                    qd = item.get("quality_details") or {}
                    results.append(SoilTestRecord(
                        id=str(item.get("id")),
                        user_id=str(item.get("user_id")),
                        measurement_type=qd.get("measurement_type") or "vision_npk_onnx",
                        nitrogen=qd.get("nitrogen_ppm"),
                        phosphorus=qd.get("phosphorus_ppm"),
                        potassium=qd.get("potassium_ppm"),
                        ph=qd.get("soil_ph"),
                        electrical_conductivity=qd.get("electrical_conductivity"),
                        moisture=qd.get("moisture_pct"),
                        lab_name=qd.get("lab_name"),
                        soil_texture=item.get("soil_texture_estimate") or "Standard Field Soil",
                        condition_summary=item.get("soil_condition") or "Soil analysis recorded",
                        recommendations=item.get("recommendations") or [],
                        created_at=item.get("created_at") or "",
                        data_source="Supabase Cloud Synced",
                    ))
            except Exception as e:
                logger.warning(f"Could not read soil history from Supabase: {e}")

    return results
