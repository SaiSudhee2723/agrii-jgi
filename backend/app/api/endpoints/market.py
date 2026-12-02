import logging
from typing import List, Optional
from fastapi import APIRouter, Query
from app.schemas.market import MarketPriceRecord, CommodityAnalysis
from app.services.market_service import MarketService
from app.mandi_service import LiveMandiService

logger = logging.getLogger("geosense.api.market")
router = APIRouter()


@router.get("/prices", response_model=List[MarketPriceRecord], summary="List live local APMC mandi prices")
async def list_market_prices(
    commodity: Optional[str] = Query("Wheat", description="Filter by crop/commodity name"),
    state: Optional[str] = Query(None, description="Detected Indian State"),
    district: Optional[str] = Query(None, description="Detected District"),
    city: Optional[str] = Query(None, description="Detected City / Taluk"),
    lat: Optional[float] = Query(None, description="GPS Latitude"),
    lon: Optional[float] = Query(None, description="GPS Longitude"),
    mandi: Optional[str] = Query(None, description="Filter by Mandi market name"),
    refresh: bool = Query(False, description="Bypass 30-min SQLite cache and fetch live portals"),
):
    return await MarketService.get_prices(
        commodity=commodity,
        state=state,
        district=district,
        city=city,
        lat=lat,
        lon=lon,
        mandi_name=mandi,
        refresh=refresh,
    )


@router.get("/analysis", response_model=CommodityAnalysis, summary="Get live local APMC commodity analysis")
async def get_commodity_trends(
    commodity: str = Query("Wheat", description="Commodity name"),
    state: Optional[str] = Query(None, description="Detected Indian State"),
    district: Optional[str] = Query(None, description="Detected District"),
    city: Optional[str] = Query(None, description="Detected City / Taluk"),
    lat: Optional[float] = Query(None, description="GPS Latitude"),
    lon: Optional[float] = Query(None, description="GPS Longitude"),
    refresh: bool = Query(False, description="Force live fetch"),
):
    return await LiveMandiService.get_live_mandi_analysis(
        commodity=commodity,
        state=state,
        district=district,
        city=city,
        lat=lat,
        lon=lon,
        refresh=refresh,
    )


@router.get("/mandi-prices", response_model=CommodityAnalysis, summary="Get live location-aware APMC Mandi prices")
async def get_live_mandi_prices(
    commodity: str = Query("Wheat", description="Selected commodity"),
    state: Optional[str] = Query(None, description="Detected State"),
    district: Optional[str] = Query(None, description="Detected District"),
    city: Optional[str] = Query(None, description="Detected City / Taluk"),
    lat: Optional[float] = Query(None, description="GPS Latitude"),
    lon: Optional[float] = Query(None, description="GPS Longitude"),
    refresh: bool = Query(False, description="Force fresh live fetch"),
):
    return await LiveMandiService.get_live_mandi_analysis(
        commodity=commodity,
        state=state,
        district=district,
        city=city,
        lat=lat,
        lon=lon,
        refresh=refresh,
    )
