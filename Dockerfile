# 1. Builder image
FROM node:26.14.0-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS compile-image

 # install git
RUN apk update; \
    apk add --no-cache git;

## and get github data for GitRevisionPlugin
COPY .git /work/app/.git


# Set the working directory.
WORKDIR /work/app
# copy directories need for build
COPY app /work/app
COPY docs /work/docs

# Install the dependencies and build
RUN npm ci && \
    npm install -D mocha && \
    npm run build

# start secvisogram in docker
FROM nginx:1.31-alpine@sha256:7fc0fb4af7bf006aeb31aea88069976060f8f0a0a86b667126742cc17f4e31ae
# configure access to csaf-validator-service on localhost
COPY --from=compile-image  /work/app/dist /usr/share/nginx/html
