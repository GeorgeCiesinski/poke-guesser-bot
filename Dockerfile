FROM denoland/deno:2.9.10
WORKDIR /app
USER deno
COPY deno.json .
COPY deno.lock .
RUN deno install
COPY . .
RUN deno cache src/main.ts
# The bot connects to the database before logging in to Discord and exits if
# it is unreachable, so the restart policy (and depends_on with a health check
# in docker-compose.yml) handles waiting for PostgreSQL.
CMD ["run", "-ERN", "src/main.ts"]
