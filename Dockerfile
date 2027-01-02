FROM node:22-slim AS interface
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 TERMINAL_DATA=live PORT=8080
RUN useradd --create-home openterm
WORKDIR /app/backend
COPY backend/requirements.lock ./
RUN pip install --no-cache-dir -r requirements.lock
COPY backend/*.py ./
COPY backend/ledger/ ./ledger/
COPY backend/trades/ ./trades/
COPY backend/portfolio/ ./portfolio/
COPY --from=interface /build/dist /app/frontend/dist
# backend/.cache (indicateurs économiques) doit être accessible en écriture.
RUN mkdir .cache && chown openterm .cache
USER openterm
EXPOSE 8080
# Un seul processus : le cache des cours est en mémoire.
CMD ["sh", "-c", "exec uvicorn serve:app --host 0.0.0.0 --port $PORT"]
