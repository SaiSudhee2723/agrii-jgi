import logging
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.core.config import settings
from app.api.api_router import api_router
from app.api.endpoints.disease import router as disease_alias_router
from app.api.endpoints.auth import router as auth_alias_router
from app.api.endpoints.assistant import router as assistant_alias_router
from app.api.endpoints.soil import router as soil_alias_router, predict_soil_npk, analyze_soil_image
from app.api.endpoints.market import get_live_mandi_prices
from app.api.endpoints.community import router as community_alias_router
from app.api.endpoints.profile import router as profile_alias_router
from app.schemas.soil import NPKPredictionResponse, SoilAnalysisReport
from app.schemas.market import CommodityAnalysis
from app.services.disease_inference_service import DiseaseInferenceService

# Configure logging
logging.basicConfig(
    level=logging.INFO if not settings.DEBUG else logging.DEBUG,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("geosense")

app = FastAPI(
    title=settings.PROJECT_NAME,
    description="Software-only AI & IoT backend for Geosense Smart Agriculture Intelligent System.",
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json"
)

# CORS Configuration
origins = settings.cors_origin_list
if "*" not in origins:
    # Ensure standard local development ports are permitted
    for port in [8080, 5500, 3000, 5173, 8000, 8001]:
        origins.append(f"http://localhost:{port}")
        origins.append(f"http://127.0.0.1:{port}")

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(set(origins)),
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount Modular Routers (/api/v1/... plus /api/chat, /api/diagnose-disease, /predict-npk, and /api/auth aliases)
app.include_router(api_router, prefix=settings.API_V1_STR)
app.include_router(disease_alias_router, prefix="/api", tags=["Module 9 Alias: Crop Infection & Disease Scanner"])
app.include_router(assistant_alias_router, prefix="/api", tags=["Module 8 Alias: AI Agro Assistant"])
app.include_router(soil_alias_router, prefix="/api/soil", tags=["Module 1 Alias: Soil NPK"])
app.include_router(community_alias_router, prefix="/api/community", tags=["Module 6 Alias: Farmer Community"])
app.include_router(profile_alias_router, prefix="/api/profile", tags=["Module 7 Alias: Farmer Profile Setup"])
app.include_router(profile_alias_router, prefix="/api/v1/profile", tags=["Module 7: Farmer Profile Setup"])
app.include_router(auth_alias_router, prefix="/api/auth", tags=["Module 7 Alias: Hybrid Authentication"])
app.add_api_route("/predict-npk", predict_soil_npk, methods=["POST"], response_model=NPKPredictionResponse, tags=["Module 1 Alias: Direct Vision NPK"])
app.add_api_route("/api/predict-npk", predict_soil_npk, methods=["POST"], response_model=NPKPredictionResponse, tags=["Module 1 Alias: Direct Vision NPK"])
app.add_api_route("/api/vision/quality-check", analyze_soil_image, methods=["POST"], response_model=SoilAnalysisReport, tags=["Module 1 Alias: Vision Quality Check"])
app.add_api_route("/api/mandi-prices", get_live_mandi_prices, methods=["GET"], response_model=CommodityAnalysis, tags=["Module 5 Alias: Live APMC Mandi Prices"])


@app.on_event("startup")
async def _ensure_disease_model_startup():
    """Ensures disease_model.onnx is ready on first startup if missing."""
    try:
        DiseaseInferenceService.ensure_model_downloaded()
    except Exception as exc:
        logger.warning(f"Startup disease ONNX download deferred ({exc})")

@app.get("/health", tags=["Health"])
async def health_check():
    """System health and operational status check."""
    return {
        "status": "healthy",
        "service": settings.PROJECT_NAME,
        "version": "1.0.0",
        "environment": "development" if settings.DEBUG else "production"
    }

@app.get("/", tags=["Root"])
async def root():
    """Root entrypoint providing links to interactive documentation."""
    return {
        "name": settings.PROJECT_NAME,
        "documentation": "/docs",
        "api_v1": settings.API_V1_STR,
        "modules": [
            "Module 1: Soil NPK & Physical Analysis (/api/v1/soil)",
            "Module 2: Crop Recommendation (/api/v1/crop)",
            "Module 3: Smart Irrigation (/api/v1/irrigation)",
            "Module 4: Weather Intelligence (/api/v1/weather)",
            "Module 5: Market Intelligence (/api/v1/market)",
            "Module 6: Community & Discussions (/api/v1/community)",
            "Module 7: User Authentication & Profiles (/api/v1/auth)"
        ]
    }

@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(f"Unhandled error processing {request.method} {request.url.path}: {exc}", exc_info=True)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An internal server error occurred. Please contact support or check server logs."}
    )

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host=settings.HOST, port=settings.PORT, reload=settings.DEBUG)

