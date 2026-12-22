FROM rust:1-bookworm AS build
WORKDIR /live
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked

FROM debian:bookworm-slim
COPY --from=build /live/target/release/tasker-live /usr/local/bin/tasker-live
RUN useradd --uid 1000 tasker && mkdir /data && chown tasker:tasker /data
ENV LIVE_HOST=0.0.0.0 LIVE_PORT=3001 LIVE_DATABASE_PATH=/data/live.db
USER tasker
VOLUME /data
EXPOSE 3001
HEALTHCHECK CMD ["bash", "-c", "</dev/tcp/127.0.0.1/3001"]
CMD ["tasker-live"]
