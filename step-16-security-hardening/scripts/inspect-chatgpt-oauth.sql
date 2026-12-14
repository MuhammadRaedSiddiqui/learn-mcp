-- Read-only diagnostics. Never select token, clientSecret, session, user,
-- verification, signing-key or rotationReplayResponse values.
-- Client scopes are the allowed set; consent scopes are the granted set.
SELECT
  c."createdAt" AS client_created_at,
  c."disabled" AS client_disabled,
  c."tokenEndpointAuthMethod" AS client_auth_method,
  c."grantTypes" AS client_grant_types,
  c."scopes" AS client_allowed_scopes,
  (SELECT COUNT(*) FROM "oauthConsent" AS g
    WHERE g."clientId" = c."clientId") AS consent_count,
  (SELECT GROUP_CONCAT(DISTINCT g."scopes") FROM "oauthConsent" AS g
    WHERE g."clientId" = c."clientId") AS consented_scopes,
  (SELECT COUNT(*) FROM "oauthRefreshToken" AS r
    WHERE r."clientId" = c."clientId") AS refresh_records,
  (SELECT COUNT(*) FROM "oauthRefreshToken" AS r
    WHERE r."clientId" = c."clientId" AND r."revoked" IS NULL) AS unrevoked_refresh_records,
  (SELECT GROUP_CONCAT(DISTINCT r."scopes") FROM "oauthRefreshToken" AS r
    WHERE r."clientId" = c."clientId" AND r."revoked" IS NULL) AS unrevoked_refresh_scopes
FROM "oauthClient" AS c
WHERE c."redirectUris" LIKE '%https://chatgpt.com/%'
ORDER BY c."createdAt" DESC
LIMIT 5;
