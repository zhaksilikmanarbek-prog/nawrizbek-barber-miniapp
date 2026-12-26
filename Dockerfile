FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY public ./public
COPY .env.example ./

RUN mkdir -p /app/data /app/uploads/receipts /app/uploads/qr

ENV NODE_ENV=production
ENV PORT=3000
ENV TIMEZONE=Asia/Almaty

EXPOSE 3000

CMD ["node", "--no-warnings", "src/server.js"]
