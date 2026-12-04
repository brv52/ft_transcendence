# web-jwt-none: no dependencies; the flag comes from the FLAG env var at runtime.
FROM node:20-alpine
WORKDIR /app
COPY app/server.js .
USER node
EXPOSE 3000
CMD ["node", "server.js"]
