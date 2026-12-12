FROM node:24-bookworm-slim
WORKDIR /app
RUN install -d -o node -g node -m 0700 /app/data
COPY server.mjs settings.mjs auth.mjs ./
COPY ui/ ui/
ENV METRIKA_HOST=0.0.0.0 METRIKA_DATA_DIR=/app/data
USER node
CMD ["node", "server.mjs"]
