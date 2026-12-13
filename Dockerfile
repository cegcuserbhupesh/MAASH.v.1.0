FROM node:24-slim

WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY tsconfig.json server.ts ./
COPY src ./src
COPY frontend ./frontend
COPY data/policies_faqs.json ./data/policies_faqs.json
RUN npm run build

ENV NODE_ENV=production
EXPOSE 8080
CMD ["npm", "run", "start"]
