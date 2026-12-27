#!/bin/bash
# Starts the built server for the ZAP run (in Web-App) as in operation (NODE_ENV=production: start
# bans, cookies, CSP) and waits for its health answer. The log goes to a file, so a failed start
# is readable in the annotation.
nohup node dist/server.js > "$RUNNER_TEMP/server.log" 2>&1 &
for i in $(seq 1 90); do
  if curl -fsS http://localhost:3000/api/v2/health > /dev/null; then echo "Server ready after ${i}x2 s"; exit 0; fi
  sleep 2
done
echo "::error title=Server does not start::$(tail -c 1500 "$RUNNER_TEMP/server.log" | tr '\n' ' ')"
exit 1
