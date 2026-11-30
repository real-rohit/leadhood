# syntax=docker/dockerfile:1.7

# Small-VM safe Coolify build:
# - Never download Chrome via Puppeteer (that layer OOMs with exit 255).
# - Compile Nest with a capped heap, then install Debian chromium at runtime.
FROM node:22-bookworm-slim AS base
WORKDIR /app

FROM base AS build
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# Transpile-only compile (no typecheck) so 4GB Coolify VMs don't SIGKILL nest/tsc (exit 255).
# 768MB ran out of heap on 2 Nov 2026 as the codebase grew; the VM has ~3.5GB free while building.
# 1280MB ran out of heap again on 12 Nov 2026 (every backend deploy failed from 13:36); prod is now
# the 16GB AWS box (~9GB free while building), so the build gets 3GB.
ENV NODE_OPTIONS="--max-old-space-size=3072"
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV HUSKY=0
# onnxruntime-node (Studio person cut-out) ships its CPU binaries; never fetch the CUDA ones.
ENV ONNXRUNTIME_NODE_INSTALL=skip
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund
COPY . .
RUN npm run build:docker \
    && mkdir -p dist/src/core/database \
    && cp -a src/core/database/migrations dist/src/core/database/
RUN npm prune --omit=dev \
    && rm -rf node_modules/onnxruntime-node/bin/napi-v6/darwin \
      node_modules/onnxruntime-node/bin/napi-v6/win32 \
    && ARCH="$(node -p process.arch)" \
    && find node_modules/onnxruntime-node/bin/napi-v6/linux -mindepth 1 -maxdepth 1 ! -name "$ARCH" -exec rm -rf {} +

FROM base AS production
ENV NODE_ENV=production
ENV PUPPETEER_SKIP_DOWNLOAD=true
# Debian Chromium — used by Puppeteer instead of a bundled Chrome download.
# ffmpeg + fonts-noto-core: template marketing videos (Indic/Arabic text renders in Chromium).
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
# 8GB VPS shared with Postgres (2GB shared_buffers) and builds. The live heap sits near
# 460MB, so 512MB ran out under a burst of report requests (OOM restart 2026-10-30).
ENV NODE_OPTIONS="--max-old-space-size=1536"
# Serialize: production apt cannot start until build finishes
COPY --from=build /app/package.json /tmp/.build-complete

# apt timeout + retries: a stalled mirror download otherwise hangs the deploy forever (seen 2026-10-14).
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean \
    && printf 'Acquire::Retries "5";\nAcquire::http::Timeout "30";\nAcquire::https::Timeout "30";\n' > /etc/apt/apt.conf.d/80-net \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
      ca-certificates \
      chromium \
      ffmpeg \
      fonts-liberation \
      fonts-noto-color-emoji \
      fonts-noto-core \
      libasound2 \
      libatk-bridge2.0-0 \
      libatk1.0-0 \
      libc6 \
      libcairo2 \
      libcups2 \
      libdbus-1-3 \
      libexpat1 \
      libfontconfig1 \
      libgbm1 \
      libgcc1 \
      libglib2.0-0 \
      libgtk-3-0 \
      libnspr4 \
      libnss3 \
      libpango-1.0-0 \
      libpangocairo-1.0-0 \
      libstdc++6 \
      libx11-6 \
      libx11-xcb1 \
      libxcb1 \
      libxcomposite1 \
      libxcursor1 \
      libxdamage1 \
      libxext6 \
      libxfixes3 \
      libxi6 \
      libxrandr2 \
      libxrender1 \
      libxss1 \
      libxtst6 \
      lsb-release \
      wget \
      xdg-utils \
    && rm -rf /var/lib/apt/lists/*

# Every ffmpeg in this container runs at low priority and is the first thing the kernel kills
# when memory runs out, so a heavy video job dies instead of the API (a 7 GB render hung the
# whole AWS box on 2026-11-12). /usr/local/bin is ahead of /usr/bin on PATH.
RUN printf '#!/bin/sh\necho 1000 > /proc/self/oom_score_adj 2>/dev/null\nexec nice -n 10 /usr/bin/ffmpeg "$@"\n' \
      > /usr/local/bin/ffmpeg \
    && chmod 755 /usr/local/bin/ffmpeg

# Studio "Portrait mode (AI)": the person cut-out model (Robust Video Matting, MobileNetV3, ONNX,
# 15 MB) runs on this server when no Replicate key is set. Pinned by checksum; if the download
# fails the deploy still goes on and portrait mode says it is not set up.
RUN mkdir -p /app/models \
    && (wget -q -T 60 -t 3 -O /app/models/rvm_mobilenetv3_fp32.onnx \
          https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx \
        && echo "88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828  /app/models/rvm_mobilenetv3_fp32.onnx" | sha256sum -c - \
        || (rm -f /app/models/rvm_mobilenetv3_fp32.onnx; echo "WARNING: matte model not downloaded"))

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/src ./src
COPY drizzle.config.ts ./
COPY package.json ./

EXPOSE 4000
CMD ["npm", "run", "start:prod"]
