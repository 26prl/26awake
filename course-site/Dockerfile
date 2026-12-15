FROM node:22-alpine
WORKDIR /app
COPY . .
ENV NODE_ENV=production PORT=3000 DB_PATH=/app/data/course.db
VOLUME /app/data
EXPOSE 3000
CMD ["node", "server.js"]
