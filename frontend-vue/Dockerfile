# Dev server for the Vue PWA (local run; not the production image).
#
# Build context must be the repo root: vite.config.ts resolves the @core
# alias to ../frontend/src, which lives outside frontend-vue/. The container
# therefore mirrors the repo layout under /workspace.
FROM node:22-alpine

WORKDIR /workspace

# Deps first for layer caching (frontend-vue package.json only; the shared
# core sources need nothing beyond dexie/decimal.js, which are its deps).
COPY frontend-vue/package.json frontend-vue/package-lock.json ./frontend-vue/
RUN cd frontend-vue && npm ci

# Shared core sources + the Vue app itself.
COPY frontend/src ./frontend/src
COPY frontend-vue ./frontend-vue

EXPOSE 5174
WORKDIR /workspace/frontend-vue
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]
