# Tomato Live — Frontend Application

Unified, production-quality React + TypeScript + Tailwind CSS frontend for **Tomato Live**, built with zero modifications to the backend.

## Brand Identity
| Token | Hex | Usage |
| :--- | :--- | :--- |
| Primary Orange | `#E76814` | Primary actions, active nav, live rider pin |
| Warm Cream | `#D8D4BC` / `#FBF8F3` | Surfaces, warm borders, page canvas |
| Deep Tomato | `#891A10` | Kitchen markers, ready/high-priority badges |
| Secondary Orange | `#DC8236` | Accents, customization tags |
| Action Red | `#B8210F` | Critical alerts, delayed routes |
| Earth Brown | `#714236` | Supporting copy, subtle labels |

## Applications Included (One Unified Codebase)
1. **Customer App** (`/`, `/restaurants`, `/restaurants/:id`, `/checkout`, `/orders`, `/track/:orderId`)
   - Editorial hero, food categories, featured kitchens, menu search/veg filter, item customization modal, cart drawer, checkout flow, **interactive Leaflet live order tracking map** with pulsing rider marker & dynamic ETA, and **grounded AI Order Support dialog**.
2. **Restaurant / Kitchen Dashboard** (`/restaurant`, `/restaurant/orders`, `/restaurant/menu`)
   - Revenue & status charts, incoming/preparing/ready-for-pickup order board, menu availability toggles, and Add/Edit Dish dialog.
3. **Delivery Rider App — Mobile First** (`/rider`, `/rider/delivery`, `/rider/history`)
   - Online/offline toggle, **30s animated countdown offer card**, interactive route map, and touch-friendly **Arrived → Confirm Pickup → Mark Delivered** workflow.
4. **Admin / Operations Control Tower** (`/admin`, `/admin/dispatch`, `/admin/analytics`)
   - Live fleet map with entity filters, surge multiplier telemetry, dispatch/redispatch offer log, hourly order volume, and **AI delay reason breakdown**.

## Run Locally
```bash
cd frontend
npm install
npm run dev
```
Open **http://localhost:3000** and use the top **Role Switcher** pill to move seamlessly between Customer, Kitchen, Rider, and Ops Admin.

## API Integration Readiness
All mock data is isolated in `src/data/mockData.ts` and accessed behind `src/services/apiAdapter.ts` (matching exact backend enums: `PLACED`, `CONFIRMED`, `PREPARING`, `READY_FOR_PICKUP`, `OUT_FOR_DELIVERY`, `DELIVERED`, `CANCELLED`, `REJECTED`).
