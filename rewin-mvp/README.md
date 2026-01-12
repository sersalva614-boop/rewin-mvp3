# Rewin MVP

MVP funcional (frontend + backend + Postgres) usando el Excel de ejemplo como catálogo.

## Arranque rápido (Docker)
1) En la carpeta `rewin-mvp`:
```bash
docker compose up
```
2) Web: `http://localhost:3000`
3) API: `http://localhost:4000/health`

> La primera vez tardará un poco: instala deps, migra DB y hace seed.

## Stripe (opcional, recomendado)
- Pon tus claves en variables de entorno antes de `docker compose up`:
```bash
export STRIPE_SECRET_KEY=sk_test_...
export STRIPE_WEBHOOK_SECRET=whsec_...
```
Sin Stripe, el checkout devolverá error (por diseño).

## Estructura
- `frontend/` Next.js
- `backend/` Express + Prisma

## Notas
- Estados Rewin: **Excelente** y **Muy bueno**.
- Batería mínima se fija en 85% en el MVP (puede refinarse cuando importes baterías reales).
