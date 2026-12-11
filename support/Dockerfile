FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src/ src/
USER node
EXPOSE 4400
CMD ["node", "src/start.js"]
