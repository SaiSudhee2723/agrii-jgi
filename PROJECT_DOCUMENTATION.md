# Geosense Smart Agriculture Intelligent System — Technical Documentation

> **Document Purpose:** Complete, repository-grounded technical reference for preparing a **12-Slide Presentation (PPT)** and a **Formal Academic Project Report**. Every technology, endpoint, model metric, schema table, and file path below is mapped directly to files in this workspace.

---

## 1. Project Overview & Problem Statement

### Project Title
**Geosense: AI-Powered Smart Agriculture & Precision Agronomy Platform** (`agrii-jgi`)

### Core Purpose
Geosense is a software-first agricultural decision-support platform that combines **computer vision (ONNX Runtime)**, **agro-meteorology**, **FAO-56 irrigation modeling**, **live APMC mandi price intelligence**, **GIS farm boundary mapping**, **community collaboration**, and a **hybrid Cloud + On-Device Offline AI assistant** into a unified multilingual web application.

### Target Users
1. **Smallholder & Commercial Farmers:** Need actionable, local-language guidance on soil nutrient status, crop selection, irrigation timing, crop disease diagnosis, and mandi selling prices without expensive IoT hardware.
2. **Agricultural Extension Workers & KVK Advisors / FPOs:** Manage multiple farms, validate soil diagnostics, and advise farmers using ICAR Soil Health Card thresholds.
3. **Agronomists & Researchers:** Inspect optical soil quality metrics, leaf lesion indicators, and historical farm records.

### Real-World Problem Statement
- **Hardware Barrier:** Traditional precision agriculture relies on costly physical IoT soil probes, weather stations, and slow laboratory NPK assays that are unaffordable or inaccessible in rural regions.
- **Unreliable Visual Estimates:** Naive camera-based soil apps accept non-soil photos (screenshots, faces, foliage) or claim exact chemical NPK readings without scientific disclaimers.
- **Fragmented Tools & Language Barriers:** Weather forecasts, mandi prices, disease diagnosis, and irrigation calculators are scattered across disconnected portals and rarely support regional Indian languages natively.
- **Connectivity Gaps:** Rural fields often experience intermittent internet, breaking cloud-only AI assistants.

### Key Objectives & Improvements Over Existing Solutions
- **Zero-Hardware Software Pipeline:** Uses standard smartphone cameras (`navigator.mediaDevices.getUserMedia` + upload) paired with OpenCV + ONNX Runtime models (`backend/app/models/npk_model.onnx`, `backend/app/models/disease_model.onnx`).
- **Two-Stage Domain Gatekeeper (`backend/app/services/soil_validator.py`):** Rejects non-soil images (selfies, screenshots, indoor scenes, foliage) using MobileNetV2 ImageNet + UltraFace/Haar + OpenCV HSV/LAB/Hough checks before running NPK inference, and enforces transparent ICAR scientific disclaimers.
- **Live Location-Aware Data:** Integrates Open-Meteo / OpenWeatherMap weather, OpenStreetMap Nominatim reverse geocoding, and live Government of India OGD Agmarknet (`api.data.gov.in`) + Agriplus APMC bulletins (`backend/app/mandi_service.py`) with zero hardcoded dummy mandi prices.
- **Hybrid Online + Offline AI (`js/offline-ai-client.js`, `js/litert-worker.js`, `js/offline-agro-engine.js`):** Supports cloud Qwen3 / grounded backend AI plus on-device Gemma 4 E2B (LiteRT-LM WebGPU) and deterministic offline agronomy rules.
- **Multilingual Accessibility (`js/i18n.js`, `backend/app/services/assistant_service.py`):** Full UI localization across English (`en`), Hindi (`hi`), and Kannada (`kn`), plus backend AI/disease responses in English, Kannada, Hindi, Marathi (`mr`), Tamil (`ta`), and Telugu (`te`).

---

## 2. Complete Technology Stack (Mapped to Files)

### Frontend
- **Architecture Note:** The active runtime frontend is built with **Vanilla HTML5, CSS3, and modular ES6+ JavaScript**, served via a custom Python reverse-proxy static server (`serve_frontend.py` / `server.ps1`).
  - *Note on React/TypeScript files:* Standalone React + TypeScript + Tailwind/shadcn-style UI component files exist under `components/ui/` and `frontend/src/components/ui/`, along with `lib/utils.ts` and `frontend/package-lock.json`; however, **no `package.json` or `tsconfig.json`** is present in the root or `frontend/` directory, so no Vite/Next.js bundler is active for the production runtime.
- **Pages:** `index.html` (public marketing landing page), `login.html`, `register.html`, `forgot-password.html`, `auth/callback.html`, `dashboard.html` (authenticated SaaS cockpit), `test_offline_ai.html`.
- **Styling & Shaders:**
  - Custom CSS design system with Light/Dark theme support: `css/dashboard.css`, `js/geosense.css`, inline CSS in `index.html`.
  - Custom WebGL / WebGL2 shaders: `js/liquid-glass-reveal.js` (startup liquid-glass logo reveal), `js/liquid-water-navbar.js` (refractive pill navbar), `js/dashboard.js` (Velaris & Waves WebGL backgrounds, Lumen hero button).
  - Animation CDN: **GSAP 3.12.5** (loaded in `dashboard.html`).
- **Maps & GIS:** **Leaflet 1.9.4** + **Leaflet.draw 1.0.4** (`dashboard.html`, `js/farm-map.js`).
- **Client State & Routing:** Browser `localStorage` / `sessionStorage` (`geosense_auth_token`, `geosense_lang`, `geosense_theme`, `geosense_ai_mode`) with pre-paint auth guard in `dashboard.html` and HTTP proxy routing in `serve_frontend.py`.

### Backend & APIs
- **Framework:** **FastAPI** (`>=0.109.0`) running on **Uvicorn** (`>=0.27.0`) — `backend/app/main.py`, `backend/requirements.txt`.
- **Validation & Settings:** **Pydantic v2** (`>=2.6.0`) & `pydantic-settings` — `backend/app/schemas/*.py`, `backend/app/core/config.py`.
- **API Router & Endpoints (`backend/app/api/api_router.py`):**
  - `/api/v1/overview` (`backend/app/api/endpoints/overview.py`)
  - `/api/v1/soil` & `/api/soil`, `/predict-npk`, `/api/predict-npk`, `/api/vision/quality-check` (`backend/app/api/endpoints/soil.py`)
  - `/api/v1/crop` (`backend/app/api/endpoints/crop.py`)
  - `/api/v1/irrigation` (`backend/app/api/endpoints/irrigation.py`)
  - `/api/v1/weather` (`backend/app/api/endpoints/weather.py`)
  - `/api/v1/farms` (`backend/app/api/endpoints/farms.py`)
  - `/api/v1/market` & `/api/mandi-prices` (`backend/app/api/endpoints/market.py`)
  - `/api/v1/community` & `/api/community` (`backend/app/api/endpoints/community.py`)
  - `/api/v1/auth` & `/api/auth` (`backend/app/api/endpoints/auth.py`)
  - `/api/v1/profile` & `/api/profile` (`backend/app/api/endpoints/profile.py`)
  - `/api/v1/assistant` & `/api/chat` (`backend/app/api/endpoints/assistant.py`)
  - `/api/v1/diagnose-disease` & `/api/diagnose-disease` (`backend/app/api/endpoints/disease.py`)
- **Third-Party APIs Integrated:**
  - **Open-Meteo** & **OpenWeatherMap** (`backend/app/services/weather_service.py`) — live weather & 7-day agro forecasts.
  - **OpenStreetMap Nominatim** (`weather_service.py`, `mandi_service.py`) — reverse/forward geocoding.
  - **Government of India OGD Agmarknet API** (`api.data.gov.in`) + **Agriplus** HTML scraping via `httpx` + `BeautifulSoup4` (`backend/app/mandi_service.py`).
  - **Google Identity Services (OAuth)** (`backend/app/api/endpoints/auth.py`, `backend/app/core/config.py`).
  - **Optional OpenAI-Compatible Qwen3 Cloud LLM** (`QWEN_API_KEY`, `QWEN_BASE_URL` in `backend/app/services/assistant_service.py` and vision LLM in `disease_inference_service.py`).

### Database & Authentication
- **Dual Persistence Architecture:**
  1. **Supabase (PostgreSQL + Row Level Security):** Defined in `supabase/schema.sql` and `supabase/migrations/20261105_create_farms.sql` (`profiles`, `farms`, `soil_analysis`, `crop_recommendations`, `irrigation_records`, `market_prices`, `community_posts`, `community_comments`, `post_likes`, `messages`, `notifications`). Client wrapper in `backend/app/core/supabase.py`.
  2. **Local SQLite (`backend/geosense_local.db`):** Managed by `backend/app/core/database.py` (`local_auth_users`, `profiles`, `soil_analysis`, `crop_recommendations`, `irrigation_records`, `community_posts`, `community_likes`, `community_comments`, `post_likes`, `farms`, `mandi_cache`, `disease_scans`, `farmer_profiles`). Automatically provides offline/local persistence when Supabase is unreachable or unconfigured.
- **Authentication (`backend/app/core/security.py`, `backend/app/api/endpoints/auth.py`):**
  - Hybrid flow: checks Supabase reachability (`_is_supabase_reachable`), supports Supabase JWT verification (`python-jose`), local PBKDF2/HMAC password hashing (`local_auth_users`), and Google OAuth ID token login.

### AI / Machine Learning / Data Pipeline
- **1. Soil NPK Vision Model (`ml_npk/`, `backend/app/services/npk_inference_service.py`):**
  - **Architecture:** `NPKFusionNet` (`ml_npk/model.py`) fusing a pretrained **`mobilenetv3_large_100`** (`timm`) visual backbone (`224x224`) with a **54-bin HSV+LAB color-constancy histogram** (`ml_npk/preprocessing.py`: Gray-World white balance + LAB L-CLAHE).
  - **Training (`ml_npk/train.py`):** Trained on `3,716` training samples and `862` validation samples (`ml_npk/data/labels.csv`, `ml_npk/data/val_labels.csv`) from `ml_npk/raw_datasets/` using `WeightedRandomSampler`, `AdamW`, `CosineAnnealingLR`, and CUDA AMP (`best_npk_model.pt`), then exported to **`backend/app/models/npk_model.onnx`** (`backend/app/models/model_metadata.json`).
  - **Recorded Validation Metrics (`backend/app/models/model_metadata.json`, epoch 26):** `val_loss: 0.0432`, `mae_N: 9.57`, `mae_P: 0.80`, `mae_K: 7.31` (`mean_mae: 5.89 kg/ha`), and ICAR Low/Optimal/High classification accuracy: `N: 98.72%`, `P: 99.19%`, `K: 98.26%` (`mean_cls_acc: 98.72%`).
- **2. Two-Stage Soil Domain Gatekeeper (`backend/app/services/soil_validator.py`):**
  - **Stage A:** Pretrained `imagenet_mobilenetv2.onnx` (`imagenet_labels.json`) + `ultraface_rfb_320.onnx` + OpenCV Haar cascades (`backend/app/models/haarcascades/`).
  - **Stage B:** OpenCV HSV/LAB soil chromaticity, green canopy ratio, white/blue UI ratio, Laplacian texture, local patch entropy, and Hough straight-line UI geometry checks.
- **3. Crop Disease Scanner (`backend/app/services/disease_inference_service.py`):**
  - PlantVillage **MobileNetV2 ONNX** (`backend/app/models/disease_model.onnx`, `disease_labels.json`) + OpenCV HSV/LAB lesion quantification + NPK cross-check + optional Vision LLM or ICAR/UAS Dharwad pathology grounding (`backend/app/services/disease_i18n.py`).
- **4. Crop Recommendation (`backend/app/services/crop_service.py`):**
  - *Note:* `scikit-learn` (`RandomForestClassifier`) is listed in `backend/requirements.txt` and imported conditionally (`SKLEARN_AVAILABLE`), while the runtime service uses a **weighted agronomic suitability scoring engine** across reference profiles (`CROP_AGRONOMIC_DATA`) when no pickled `.pkl` model file is present in `backend/app/models/`.
- **5. Smart Irrigation (`backend/app/services/irrigation_service.py`):**
  - Deterministic FAO-56 / Hargreaves daily $ET_0$ approximation multiplied by stage-specific crop coefficients ($K_c$ in `CROP_KC_TABLE`), minus forecast rainfall, converted to liters/acre (`4046.86 L/mm/acre`).
- **6. Hybrid AI Assistant (`backend/app/services/assistant_service.py`, `js/offline-ai-client.js`, `js/litert-worker.js`, `js/offline-agro-engine.js`):**
  - Cloud: optional OpenAI-compatible Qwen3 endpoint (`_try_external_qwen`) or grounded multilingual direct-answer engine injecting user SQLite farm/soil/weather telemetry.
  - Client Offline: LiteRT-LM WebGPU Web Worker (`gemma-4-E2B-it-litert-lm`) cached in IndexedDB (`js/litert-cache.js`) with deterministic fallback (`js/offline-agro-engine.js`).

### Deployment & DevOps
- **Local Orchestration:** `start_servers.bat` launches FastAPI/Uvicorn (`127.0.0.1:8001`) and `server.ps1` / `serve_frontend.py` (`0.0.0.0:8080`, proxying `/api/*`, `/predict-npk`, `/health`, `/docs` to `:8001` with gzip compression).
- **Environment Variables (`backend/.env` / `backend/.env.example` — key names only):**
  `PROJECT_NAME`, `API_V1_STR`, `DEBUG`, `PORT`, `HOST`, `CORS_ORIGINS`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `GOOGLE_CLIENT_ID`, `OPENWEATHER_API_KEY`, `MARKET_DATA_MODE` (plus optional `DATA_GOV_API_KEY`, `QWEN_API_KEY`, `QWEN_BASE_URL`, `QWEN_MODEL_NAME` read via `config.py` / `os.getenv`).

---

## 3. Folder & File Architecture

```text
FARM/
├── index.html                        # Public marketing landing page & Seed-to-Harvest AI workflow
├── login.html / register.html        # Authentication UI (email/password + Google OAuth)
├── forgot-password.html              # Password recovery page
├── auth/callback.html                # OAuth redirect callback handler
├── dashboard.html                    # Main authenticated SaaS dashboard shell (9 modules)
├── test_offline_ai.html              # Standalone harness for testing WebGPU LiteRT-LM offline AI
├── serve_frontend.py                 # Python static server + reverse proxy (/api/* -> :8001) + gzip
├── server.ps1                        # PowerShell wrapper invoking serve_frontend.py
├── start_servers.bat                 # 1-click Windows launcher for backend (:8001) and frontend (:8080)
├── README.md                         # Project quickstart and overview
│
├── css/
│   └── dashboard.css                 # Dashboard layout, glassmorphism cards, light/dark themes, modals
├── js/
│   ├── api-client.js                 # Typed fetch wrapper for FastAPI endpoints & auth headers
│   ├── dashboard.js                  # Dashboard state, WebGL backgrounds, onboarding, module controllers
│   ├── camera-service.js             # Rear-camera WebRTC capture & gallery upload helper
│   ├── farm-map.js                   # Leaflet + Leaflet.draw GIS farm polygon mapping & area calculation
│   ├── i18n.js                       # Client-side trilingual dictionary & live DOM translator (en/hi/kn)
│   ├── liquid-glass-reveal.js        # WebGL2 SDF liquid-glass startup splash animation
│   ├── liquid-water-navbar.js        # WebGL refractive pill navigation bar
│   ├── offline-ai-client.js          # Cloud vs. WebGPU Gemma 4 vs. Deterministic AI orchestrator
│   ├── litert-worker.js              # Web Worker running on-device LiteRT-LM inference
│   ├── litert-cache.js               # IndexedDB cache manager for ~1.25 GB Gemma 4 model weights
│   ├── offline-agro-engine.js        # Zero-network agronomic rule engine fallback
│   └── geosense.js / geosense.css    # Shared UI helper utilities
│
├── backend/
│   ├── requirements.txt              # Python dependencies (FastAPI, ONNX Runtime, OpenCV, Supabase, etc.)
│   ├── .env.example                  # Environment variable template
│   ├── geosense_local.db             # Local SQLite database mirroring Supabase schema
│   └── app/
│       ├── main.py                   # FastAPI app factory, CORS, router mounting, startup model check
│       ├── mandi_service.py          # Live OGD Agmarknet + Agriplus APMC scraper & 30-min SQLite cache
│       ├── core/                     # config.py, database.py (SQLite), security.py (JWT/PBKDF2), supabase.py
│       ├── api/                      # api_router.py + 12 modular endpoint files under api/endpoints/
│       ├── schemas/                  # Pydantic v2 request/response models (auth, soil, crop, disease, etc.)
│       ├── services/                 # Business logic, OpenCV validation, ONNX inference, weather, AI assistant
│       └── models/                   # ONNX weights (npk_model, disease_model, mobilenetv2, ultraface) + metadata
│
├── ml_npk/                           # PyTorch NPK training & ONNX export pipeline
│   ├── train.py / model.py           # NPKFusionNet training loop (CUDA AMP) & ONNX exporter
│   ├── dataset.py / preprocessing.py # Gray-World + LAB L-CLAHE + 54-bin histogram feature pipeline
│   ├── prepare_real_dataset.py       # Dataset splitter generating data/labels.csv & data/val_labels.csv
│   ├── checkpoints/best_npk_model.pt # Saved PyTorch checkpoint
│   ├── data/ & raw_datasets/         # Training/validation CSVs and raw soil/leaf image datasets
│   └── requirements.txt              # PyTorch, timm, albumentations, onnxruntime training dependencies
│
├── supabase/
│   ├── schema.sql                    # Full PostgreSQL schema with RLS policies & indexes
│   └── migrations/                   # Incremental SQL migrations (e.g., 20261105_create_farms.sql)
│
├── components/ui/ & frontend/src/components/ui/  # Standalone React/TSX/Tailwind UI components
└── lib/utils.ts                      # Tailwind class-merging utility (cn)
```

---

## 4. System Architecture & Flowcharts (Mermaid.js)

### System Architecture Diagram
```mermaid
graph TD
    U["Farmer / Agronomist Browser"] -->|"Port 8080"| P["serve_frontend.py (Static + Reverse Proxy)"]
    P -->|"HTML / CSS / JS"| FE["Frontend Modules (dashboard.js, farm-map.js, i18n.js)"]
    FE -->|"WebGPU Worker"| OAI["Offline AI (Gemma 4 LiteRT-LM + offline-agro-engine.js)"]
    P -->|"/api/* & /predict-npk"| API["FastAPI Backend (Port 8001, main.py)"]

    API --> AUTH["Auth & Security (security.py, Google OAuth)"]
    API --> VAL["Soil Domain Gatekeeper (soil_validator.py + OpenCV)"]
    VAL --> NPK["NPK Vision ONNX (npk_inference_service.py)"]
    API --> DIS["Disease Scanner ONNX (disease_inference_service.py)"]
    API --> AGR["Crop & FAO-56 Irrigation (crop_service.py, irrigation_service.py)"]
    API --> CHAT["AI Assistant (assistant_service.py)"]

    API -->|"Primary / Fallback"| DB["SQLite (geosense_local.db) & Supabase PostgreSQL"]
    API -->|"Weather & Geocoding"| WX["Open-Meteo / OpenWeatherMap / Nominatim"]
    API -->|"APMC Mandi Rates"| MK["OGD data.gov.in & Agriplus Bulletins"]
    CHAT -.->|"Optional Cloud LLM"| LLM["Qwen3 OpenAI-Compatible Endpoint"]
```

### End-to-End User Workflow
```mermaid
flowchart LR
    A["Public Landing (index.html)"] --> B["Login / Register / Google OAuth (login.html)"]
    B -->|"JWT / Session Token"| C["Dashboard Auth Guard (dashboard.html)"]
    C --> D{"Farmer Profile Complete?"}
    D -->|"No"| E["Onboarding Overlay + GPS Location"]
    E --> F["Welcome Animation & Cockpit"]
    D -->|"Yes"| F
    F --> G["Overview & GIS Farm Map"]
    F --> H["Soil NPK Vision / Disease Scan"]
    F --> I["Crop Match & FAO-56 Irrigation"]
    F --> J["Live Weather & APMC Mandi Prices"]
    F --> K["Community & Hybrid Geo AI Chat"]
```

### Data & ML Processing Pipeline (Soil NPK & Disease Vision)
```mermaid
sequenceDiagram
    participant User as Farmer Browser
    participant API as FastAPI (/predict-npk)
    participant Val as Soil Gatekeeper (soil_validator.py)
    participant ONNX as NPKFusionNet (npk_model.onnx)
    participant DB as SQLite / Supabase

    User->>API: POST soil image (camera/upload) + lang
    API->>Val: Stage A (MobileNetV2 + UltraFace) & Stage B (OpenCV HSV/LAB/Hough)
    alt Non-soil or blurred/glare image
        Val-->>API: Rejected with localized guidance
        API-->>User: 400/Rejected status + retake tips
    else Valid soil image
        Val-->>API: Passed + quality metrics
        API->>ONNX: 224x224 Gray-World/CLAHE image + 54-bin HSV/LAB histogram
        ONNX-->>API: Predicted [N, P, K] (kg/ha) + ICAR Low/Optimal/High status
        API->>DB: Persist soil_analysis record
        API-->>User: NPK estimate + ICAR disclaimer + fertilizer advice
    end
```

---

## 5. Core Modules & Feature Breakdown

| Module | Purpose & Under-the-Hood Logic | Key Files |
| :--- | :--- | :--- |
| **1. Soil NPK & Optical Analysis** | Captures soil via rear camera (`camera-service.js`) or upload; validates image via Two-Stage Soil Gatekeeper (`imagenet_mobilenetv2.onnx`, `ultraface_rfb_320.onnx`, OpenCV HSV/LAB/Laplacian/Hough); runs `npk_model.onnx` (`mobilenetv3_large_100` + 54-bin histogram) to output N, P, K (kg/ha) with ICAR thresholds & scientific disclaimers. | `backend/app/api/endpoints/soil.py`, `backend/app/services/soil_validator.py`, `backend/app/services/npk_inference_service.py`, `js/camera-service.js` |
| **2. Crop Disease Scanner** | Checks image integrity, extracts OpenCV HSV/LAB lesion percentages (necrotic, chlorotic, powdery, rust), runs PlantVillage MobileNetV2 (`disease_model.onnx`) + NPK cross-check, and outputs localized 3-part diagnosis (`disease_name`, `why_infected`, `solution_to_fix`). | `backend/app/api/endpoints/disease.py`, `backend/app/services/disease_inference_service.py`, `backend/app/services/disease_i18n.py` |
| **3. Crop Recommendation** | Evaluates N, P, K, pH, temperature, humidity, and rainfall against `CROP_AGRONOMIC_DATA` suitability profiles to return primary crop, match score, alternatives, and cultivation advice. | `backend/app/api/endpoints/crop.py`, `backend/app/services/crop_service.py` |
| **4. Smart Irrigation** | Computes daily $ET_0$ (Hargreaves/FAO approximation) × growth-stage crop coefficient ($K_c$ from `CROP_KC_TABLE`), adjusts for forecast rainfall and field moisture deficit, and outputs liters/acre (`4046.86 L/mm/acre`). | `backend/app/api/endpoints/irrigation.py`, `backend/app/services/irrigation_service.py` |
| **5. Weather & GIS Farm Maps** | Fetches live weather & 7-day forecasts via OpenWeatherMap / Open-Meteo and reverse-geocodes via Nominatim; interactive Leaflet + Leaflet.draw polygon mapping computes farm acreage. | `backend/app/api/endpoints/weather.py`, `backend/app/services/weather_service.py`, `backend/app/api/endpoints/farms.py`, `js/farm-map.js` |
| **6. APMC Mandi Intelligence** | Queries Government of India OGD Agmarknet API (`api.data.gov.in`) with Agriplus bulletin fallback and 30-minute SQLite `mandi_cache`; tracks min/max/modal rates without dummy data. | `backend/app/api/endpoints/market.py`, `backend/app/mandi_service.py`, `backend/app/services/market_service.py` |
| **7. Farmer Community** | Category-tagged discussion posts, comments, and likes persisted in `geosense_local.db` / Supabase with polling paused when the browser tab is hidden. | `backend/app/api/endpoints/community.py`, `backend/app/services/community_service.py`, `js/dashboard.js` |
| **8. Hybrid AI Agro Assistant** | Orchestrates Cloud AI (Qwen3 / grounded telemetry prompt) and Offline WebGPU Gemma 4 E2B (`litert-worker.js`, `litert-cache.js`) with deterministic offline fallback (`offline-agro-engine.js`) across 6 Indian languages. | `backend/app/api/endpoints/assistant.py`, `backend/app/services/assistant_service.py`, `js/offline-ai-client.js`, `js/offline-agro-engine.js` |
| **9. Auth, Profile & i18n** | Hybrid Supabase + SQLite PBKDF2 + Google OAuth login; onboarding wizard with GPS auto-fill; live trilingual UI switching (`en`, `hi`, `kn`). | `backend/app/api/endpoints/auth.py`, `backend/app/core/security.py`, `js/i18n.js`, `dashboard.html` |

---

## 6. Ready-to-Use PPT Outline (12 Slides)

1. **Slide 1 — Title Slide:** *Geosense: AI-Powered Smart Agriculture & Precision Agronomy Platform* — Team details, course/department, subtitle highlighting software-first AI + offline capability. *Visual:* Landing page hero (`index.html`) or Geosense logo splash.
2. **Slide 2 — Problem Statement:** High cost of IoT soil sensors, slow lab testing, false readings on non-soil photos, fragmented weather/mandi portals, and poor rural connectivity. *Visual:* 4-quadrant pain-point diagram.
3. **Slide 3 — Objectives:** Zero-hardware optical soil & disease diagnostics, scientific domain gating, FAO-56 water budgeting, live APMC mandi intelligence, and offline-capable multilingual AI. *Visual:* Target icons + key metrics (`98.72%` NPK class accuracy).
4. **Slide 4 — Proposed System:** Separation of public showcase (`/`) and authenticated SaaS cockpit (`/dashboard`) backed by FastAPI + ONNX Runtime + dual SQLite/Supabase persistence. *Visual:* High-level block diagram.
5. **Slide 5 — Technology Stack:** Frontend (HTML5/CSS3/ES6 JS, WebGL2, Leaflet, GSAP), Backend (FastAPI, Pydantic, OpenCV, ONNX Runtime), AI/ML (PyTorch, MobileNetV3, MobileNetV2, Gemma 4 WebGPU), Data (Supabase PostgreSQL, SQLite, Open-Meteo, OGD Agmarknet). *Visual:* Categorized tech logo grid.
6. **Slide 6 — System Architecture:** Full end-to-end architecture showing Browser/WebGPU Worker, `serve_frontend.py` proxy, FastAPI routers, ONNX models, SQLite/Supabase, and external APIs. *Visual:* Mermaid `graph TD` diagram from Section 4.
7. **Slide 7 — User Workflow & Flowchart:** Visitor -> Auth/OAuth -> Onboarding Profile -> 9-Module Dashboard Cockpit -> Actionable Advisories. *Visual:* Mermaid `flowchart LR` from Section 4.
8. **Slide 8 — Key Modules & UI Showcase:** Walkthrough of Overview, GIS Farm Map (`farm-map.js`), Smart Irrigation, Live Weather, and APMC Mandi Market Intelligence. *Visual:* Screenshots of `dashboard.html` modules in Light/Dark mode.
9. **Slide 9 — AI/ML & Data Logic:** Explain Two-Stage Soil Gatekeeper (`soil_validator.py`), `NPKFusionNet` (`mobilenetv3_large_100` + 54-bin HSV/LAB histogram, `mean_cls_acc: 98.72%`), PlantVillage Disease ONNX, and Hybrid Cloud/WebGPU AI. *Visual:* Sequence diagram + `model_metadata.json` metrics table.
10. **Slide 10 — Testing & Results:** NPK ONNX validation metrics (`mae_N: 9.57`, `mae_P: 0.80`, `mae_K: 7.31 kg/ha`, `98.72%` ICAR class accuracy), automated i18n & offline engine verification, and WebGL/GPU performance optimizations. *Visual:* Metrics bar chart + test pass output.
11. **Slide 11 — Future Scope:** Complete React/Vite SPA migration (finishing `frontend/` build config), trained scikit-learn crop yield model weights, satellite NDVI time-series integration, and voice-first regional ASR/TTS. *Visual:* Roadmap timeline.
12. **Slide 12 — Conclusion:** Summary of how Geosense democratizes precision agriculture through scientifically grounded, offline-resilient, multilingual software intelligence. *Visual:* Clean summary card + Q&A prompt.

---

## 7. Formal Project Report Content

### Abstract
Geosense is a software-first smart agriculture decision-support platform designed to deliver precision agronomy without requiring proprietary field hardware. Built on a decoupled FastAPI backend and a responsive multilingual web interface, the system integrates ONNX Runtime computer vision models for soil NPK estimation and crop disease diagnosis, a two-stage OpenCV + MobileNetV2 domain gatekeeper to prevent invalid image inference, FAO-56 crop evapotranspiration irrigation scheduling, live Open-Meteo agro-meteorology, and real-time Government of India OGD Agmarknet mandi price tracking. To address rural connectivity constraints, Geosense implements dual Supabase PostgreSQL / local SQLite persistence alongside a hybrid AI assistant capable of switching between cloud LLMs and on-device WebGPU inference (Gemma 4 E2B via LiteRT-LM) with deterministic agronomic fallbacks. Experimental evaluation of the multimodal `NPKFusionNet` vision model across 862 validation samples achieved a mean classification accuracy of 98.72% against ICAR Soil Health Card thresholds.

### Introduction
Agriculture in developing regions faces persistent productivity and sustainability challenges driven by imbalanced fertilizer application, inefficient water usage, delayed crop disease detection, and opaque market pricing. While IoT soil probes and remote-sensing subscriptions offer precision insights, their capital cost limits adoption among smallholder farmers. Geosense addresses this gap by transforming standard smartphone cameras and open meteorological/market data streams into an integrated agronomic cockpit. Unlike generic chatbots or unvalidated camera apps, Geosense enforces strict domain validation on visual inputs, grounds recommendations in local farm telemetry and ICAR standards, and operates across English, Hindi, and Kannada interfaces (with 6-language AI advisories).

### System Design & Methodology
The system follows a modular client–server architecture (`serve_frontend.py` on port 8080 proxying `/api/*` to FastAPI on port 8001).
1. **Image Validation & Multimodal Vision:** Uploaded soil photos pass through `validate_soil_image` (`backend/app/services/soil_validator.py`), combining ImageNet MobileNetV2 + UltraFace classification with OpenCV HSV/LAB chromaticity, green canopy filtering, and Hough line UI rejection. Validated images undergo Gray-World color constancy and LAB L-CLAHE normalization (`ml_npk/preprocessing.py`) before entering `NPKFusionNet` (`mobilenetv3_large_100` fused with a 54-bin HSV+LAB histogram) exported to `npk_model.onnx`.
2. **Crop Disease & Irrigation Engines:** Leaf photos are analyzed by PlantVillage `disease_model.onnx` and OpenCV lesion segmentation (`disease_inference_service.py`). Irrigation depth is computed via Hargreaves $ET_0$ scaled by growth-stage $K_c$ coefficients (`irrigation_service.py`) adjusted for forecast rainfall.
3. **Hybrid Persistence & Offline AI:** Data writes target Supabase PostgreSQL (`supabase/schema.sql`) and local SQLite (`geosense_local.db`). The AI assistant (`offline-ai-client.js`) routes queries to the backend Qwen3/grounded engine online or to an IndexedDB-cached LiteRT-LM WebGPU worker offline.

### Implementation Details
- **Backend:** Implemented in Python using FastAPI (`backend/app/main.py`), Pydantic v2 schemas (`backend/app/schemas/`), OpenCV (`opencv-python-headless`), NumPy, and `onnxruntime`. Security combines Supabase JWT verification with local PBKDF2 password hashing and Google OAuth (`backend/app/core/security.py`).
- **ML Pipeline:** Implemented in PyTorch (`ml_npk/train.py`, `ml_npk/model.py`) using `timm`, `WeightedRandomSampler`, `AdamW`, `CosineAnnealingLR`, and mixed-precision training, exporting `npk_model.onnx` and `model_metadata.json`.
- **Frontend:** Implemented in modular HTML/CSS/JS (`index.html`, `dashboard.html`, `js/dashboard.js`, `js/farm-map.js`, `js/i18n.js`) with Leaflet GIS polygon drawing, WebGL2 shaders, and GSAP transitions optimized for compositor-only rendering and capped device pixel ratios.

### Results & Discussion
- **NPK Vision Performance (`backend/app/models/model_metadata.json`):** Trained on 3,716 images and evaluated on 862 held-out samples (best epoch 26, `val_loss = 0.0432`), the ONNX model achieved MAE values of `9.57 kg/ha` (Nitrogen), `0.80 kg/ha` (Phosphorus), and `7.31 kg/ha` (Potassium), corresponding to ICAR Low/Optimal/High class accuracies of `98.72%` (N), `99.19%` (P), and `98.26%` (K) (`98.72%` mean).
- **Operational Reliability:** Domain gating eliminates false positives on non-soil captures; 30-minute SQLite caching (`mandi_cache`) reduces external API latency; and automated client verification confirms 395+ HTML i18n keys and offline engine integrity.

### Conclusion & Future Enhancements
Geosense demonstrates that combining lightweight ONNX vision models, open meteorological and APMC market feeds, and hybrid WebGPU/cloud AI creates a practical, accessible smart agriculture platform. Future work includes packaging the standalone React/TypeScript UI components (`components/ui/`, `frontend/src/components/ui/`) into a full Vite build pipeline (`package.json`/`tsconfig.json`), integrating a trained scikit-learn crop yield predictor (`backend/app/services/crop_service.py`), adding multi-temporal satellite NDVI ingestion, and supporting regional voice input/output.

