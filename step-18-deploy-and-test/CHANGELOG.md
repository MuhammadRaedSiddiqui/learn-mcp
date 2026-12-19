# Stockroom MCP changelog

## Unreleased · 0.1.0

- Split Step 18 into dev, staging and production Workers with separate storage, queues, workflow, identity endpoints and rate limits.
- Added push checks, reviewed production deployment, authenticated smoke tests and staging isolation checks.
- Preserved the existing tool names and widget resources. Reconnect clients at the new /mcp URL. Old tokens belong to the previous audience.
- Apply migration 022 to each new branch before deployment. Keep Step 17 and all previous migration checksums intact.

Record the date, revision, Worker version IDs and approved evidence here when released.
