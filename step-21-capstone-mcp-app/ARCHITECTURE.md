# Stockroom Inventory boundaries

The request enters src/index.ts. Better Auth verifies the bearer token. The Worker verifies the sole audience, user and company claims, resolves current D1 membership, checks the caller's rate, and authorizes the requested operation from the JSON body. Only the verified request context supplies company and user IDs.

- src/database.ts alone imports pg, opens connections, starts transactions and sets app.tenant_id. Business queries receive a parameterized query function. The connector cannot bypass RLS. The database helper checks live membership before committing a write.
- src/tenant.ts constructs object names. Only src/index.ts and src/user-state.ts resolve USER_STATE stubs. No object binding points at another Worker. Drafts hold temporary private quantities. Committed inventory belongs in Neon.
- src/tools.ts registers the approved tool set. src/confirmation.ts seals reviewed inputs. src/references.ts reuses the database helper. src/widgets.ts serves static assets. Widgets use the host bridge and never import Worker code, read credentials or call a database.
- src/observability.ts emits allowlisted operation names, opaque caller tags and outcomes. HTTP errors contain no raw stack or database errors.

Run npm run check:architecture or scripts/check-architecture.sh. These checks guard imports and key configuration invariants. The integration suite checks runtime isolation. Review changes to a boundary separately from code that would cross it.
