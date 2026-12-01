#!/bin/bash
# Fails early with a clear message instead of later in the login with “unauthorized: incorrect
# username or password”. USER_NAME and TOKEN come from the environment docker-hub.
if [ -z "$USER_NAME" ] || [ -z "$TOKEN" ]; then
  echo "::error::The secrets DOCKERHUB_USERNAME and DOCKERHUB_TOKEN are missing."
  echo "Create them as environment secrets: Repository -> Settings -> Environments -> docker-hub."
  echo "The token comes from https://app.docker.com/settings/personal-access-tokens"
  echo "and needs the right 'Read & Write'."
  exit 1
fi
