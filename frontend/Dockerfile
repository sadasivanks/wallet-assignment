FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install
COPY . .
ARG VITE_API1_URL=http://localhost:3001
ARG VITE_API2_URL=http://localhost:3002
ENV VITE_API1_URL=$VITE_API1_URL VITE_API2_URL=$VITE_API2_URL
RUN npx vite build
EXPOSE 5173
CMD ["npx", "vite", "preview", "--host", "0.0.0.0", "--port", "5173"]
