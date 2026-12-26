FROM node:26-alpine
WORKDIR /app
USER node
EXPOSE 3000
CMD ["./node_modules/.bin/nodemon", "--watch", "src", "--ext", "ts", "--exec", "node", "src/index.ts"]
