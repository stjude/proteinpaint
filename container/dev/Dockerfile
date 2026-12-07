FROM ghcr.io/stjude/ppbase:latest

ARG IMGREV=""
ARG IMGVER=""

LABEL org.opencontainers.image.source="https://github.com/stjude/proteinpaint" \
    org.opencontainers.image.revision="$IMGREV" \
    org.opencontainers.image.version="$IMGVER"

WORKDIR /home/root/proteinpaint/

EXPOSE 3000
# The rust postinstall does not download the rust binaries and wasm modules in a source checkout, so download them
# when the mounted checkout does not have the built binaries.
CMD ["sh", "-c", "npm install && npm run build && npm run download -w rust && npm run dev1"]

