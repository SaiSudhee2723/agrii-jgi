"""
Module 5: Live APMC Mandi Market Service Wrapper.
Delegates to backend/app/mandi_service.py (zero hardcoded dummy data).
"""

from typing import List, Optional
from app.mandi_service import LiveMandiService
from app.schemas.market import MarketPriceRecord, CommodityAnalysis


class MarketService:
    @classmethod
    async def get_prices(
        cls,
        commodity: Optional[str] = None,
        state: Optional[str] = None,
        district: Optional[str] = None,
        city: Optional[str] = None,
        lat: Optional[float] = None,
        lon: Optional[float] = None,
        mandi_name: Optional[str] = None,
        refresh: bool = False,
    ) -> List[MarketPriceRecord]:
        analysis = await LiveMandiService.get_live_mandi_analysis(
            commodity=commodity or "Wheat",
            state=state,
            district=district,
            city=city,
            lat=lat,
            lon=lon,
            refresh=refresh,
        )
        if mandi_name:
            m_low = mandi_name.strip().lower()
            return [r for r in analysis.records if m_low in (r.mandi_name or "").lower()]
        return analysis.records

    @classmethod
    async def get_commodity_analysis(
        cls,
        commodity: str = "Wheat",
        state: Optional[str] = None,
        district: Optional[str] = None,
        city: Optional[str] = None,
        lat: Optional[float] = None,
        lon: Optional[float] = None,
        refresh: bool = False,
    ) -> CommodityAnalysis:
        return await LiveMandiService.get_live_mandi_analysis(
            commodity=commodity,
            state=state,
            district=district,
            city=city,
            lat=lat,
            lon=lon,
            refresh=refresh,
        )
