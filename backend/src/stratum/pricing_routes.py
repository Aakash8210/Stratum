from decimal import Decimal
from uuid import uuid4

from bson import Decimal128
from fastapi import APIRouter, Request, status
from pydantic import BaseModel, ConfigDict, Field
from pymongo import DESCENDING

from stratum.cost import ComponentPriceRate, PricingCatalogSpec, default_pricing_catalog
from stratum.db import DatabaseManager
from stratum.models import utc_iso_now

pricing_router = APIRouter(prefix="/api/v1/pricing-catalogs", tags=["pricing"])


class PricingCatalogCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    catalogId: str = Field(default="custom-profile", min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    currency: str = Field(default="USD", min_length=3, max_length=3)
    source: str = Field(default="User Custom Pricing Profile", min_length=1, max_length=200)
    effectiveDate: str = Field(default="2026-12-03", min_length=4, max_length=32)
    monthlyHours: Decimal = Field(default=Decimal("730"), gt=Decimal("0"), le=Decimal("744"))
    rates: dict[str, ComponentPriceRate]


def _rates_to_decimal128(rates: dict[str, ComponentPriceRate]) -> dict:
    return {
        k: {
            "hourly_base": Decimal128(v.hourly_base),
            "hourly_per_slot": Decimal128(v.hourly_per_slot),
            "per_million_requests": Decimal128(v.per_million_requests),
            "billing_unit": v.billing_unit,
        }
        for k, v in rates.items()
    }


def doc_to_pricing_spec(doc: dict) -> PricingCatalogSpec:
    def _d(val) -> Decimal:
        if isinstance(val, Decimal128):
            return val.to_decimal()
        return Decimal(str(val))

    rates = {
        k: ComponentPriceRate(
            hourly_base=_d(v["hourly_base"]),
            hourly_per_slot=_d(v["hourly_per_slot"]),
            per_million_requests=_d(v["per_million_requests"]),
            billing_unit=v.get("billing_unit", "slot-hour"),
        )
        for k, v in doc["rates"].items()
    }
    return PricingCatalogSpec(
        id=doc["catalogId"],
        version=doc["version"],
        name=doc["name"],
        currency=doc["currency"],
        source=doc["source"],
        effective_date=doc["effectiveDate"],
        monthly_hours=_d(doc["monthlyHours"]),
        rates=rates,
    )


async def ensure_default_catalog(db: DatabaseManager) -> None:
    existing = await db.pricing_catalogs.find_one({"catalogId": "default-illustrative-v1"})
    if existing is None:
        default = default_pricing_catalog()
        await db.pricing_catalogs.insert_one(
            {
                "_id": str(uuid4()),
                "catalogId": default.id,
                "version": default.version,
                "name": default.name,
                "currency": default.currency,
                "source": default.source,
                "effectiveDate": default.effective_date,
                "monthlyHours": Decimal128(default.monthly_hours),
                "rates": _rates_to_decimal128(default.rates),
                "createdAt": utc_iso_now(),
            }
        )


@pricing_router.get("")
async def list_pricing_catalogs(request: Request) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    await ensure_default_catalog(db)
    cursor = db.pricing_catalogs.find({}).sort([("version", DESCENDING)])
    items = [doc_to_pricing_spec(doc).model_dump(mode="json") async for doc in cursor]
    return {"items": items}


@pricing_router.post("", status_code=status.HTTP_201_CREATED)
async def create_pricing_catalog(payload: PricingCatalogCreate, request: Request) -> dict:
    db: DatabaseManager = request.app.state.db
    await db.ensure_initialized()
    latest = await db.pricing_catalogs.find_one(
        {"catalogId": payload.catalogId}, sort=[("version", DESCENDING)]
    )
    next_version = (latest["version"] + 1) if latest else 1
    doc = {
        "_id": str(uuid4()),
        "catalogId": payload.catalogId,
        "version": next_version,
        "name": payload.name,
        "currency": payload.currency,
        "source": payload.source,
        "effectiveDate": payload.effectiveDate,
        "monthlyHours": Decimal128(payload.monthlyHours),
        "rates": _rates_to_decimal128(payload.rates),
        "createdAt": utc_iso_now(),
    }
    await db.pricing_catalogs.insert_one(doc)
    return doc_to_pricing_spec(doc).model_dump(mode="json")
