# 다른 호스트(Fly.io, Railway, 자체 서버)용 컨테이너. Render는 render.yaml만으로 충분하다.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev
COPY . .
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY server ./server
COPY src ./src
COPY tsconfig.base.json ./
EXPOSE 8080
CMD ["npm", "start"]
