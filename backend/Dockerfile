FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npx tsc && npm prune --omit=dev
ENV NODE_ENV=production
# PORT and INSTANCE_NAME come from docker-compose
CMD ["node", "dist/server.js"]
