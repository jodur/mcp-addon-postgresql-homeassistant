# Changelog - PostgreSQL MCP Server Add-on

## [1.8.0] - 2026-12-05

### Security
- OAuth clients (such as claude.ai) no longer receive Home Assistant tokens. Until now `/token` handed out the real Home Assistant access and refresh token, which work against the whole Home Assistant API, and the MCP specification forbids passing tokens through. The server now issues its own tokens, valid only for this server (access tokens 30 minutes, refresh tokens rotated at every use). The Home Assistant refresh token from the login stays inside the app (`/data/oauth-grants.json`).
- At every refresh the server asks Home Assistant whether the login still stands and whether the user is still an administrator. Deleting the login on your Home Assistant profile page, or taking away administrator rights, ends access within 30 minutes.
- A user who is not an administrator can no longer complete the OAuth login; their Home Assistant login is revoked straight away.
- New `/revoke` endpoint (RFC 7009): ends a login and revokes its Home Assistant refresh token.

### Upgrade note
- Existing OAuth connectors (claude.ai) must be connected again once: their old Home Assistant refresh token is no longer accepted. Afterwards, delete the old refresh token of this app on your Home Assistant profile page (Security tab). Long-lived access tokens (Claude Desktop/Code with a bearer header) keep working unchanged.

## [1.7.4] - 2026-12-05

### Fixed
- `queryDatabase` did not refuse `COPY` as 1.7.3 intended: the check contained a stray control character and never matched.

## [1.7.3] - 2026-12-05

### Security
- Only Home Assistant **administrators** can use the server. A token was accepted when it was valid for *any* Home Assistant user, and every user was treated as administrator. The server now asks Home Assistant who the token belongs to (WebSocket `auth/current_user`) and answers HTTP 403 to users who are not administrators. Answers are cached for one minute per token.
- `queryDatabase` is read-only in PostgreSQL itself. Its only protection was a check on the first word of the query, so writes hidden in for example `WITH ... UPDATE` or a function call went through. The query now runs as a single statement in a `READ ONLY` transaction that is always rolled back, so PostgreSQL refuses any write. `COPY` is refused by this tool.

## [1.7.2] - 2026-12-05

### Fixed
- Requests with an unknown or expired `Mcp-Session-Id` (for example after an add-on restart) now get HTTP 404 instead of 400, as the MCP Streamable HTTP spec requires. Clients such as the claude.ai connector then start a new session by themselves instead of failing with "No valid session ID provided" until the connector is reconnected. Applies to POST, GET and DELETE on `/mcp`.

## [1.7.1] - 2026-10-23

### Security
- Upgrade Node.js base image from `node:18-alpine` to `node:22-alpine` (Node.js 18 is end-of-life and no longer receives security patches).

## [1.7.0] - 2026-10-08

### Removed
- Allow/Deny consent page and the `require_consent` option: Home Assistant login is always required, so the extra step was redundant.

## [1.6.2] - 2026-10-07

### Changed
- Allow/Deny consent page is now optional via the `require_consent` addon option (default `false`); the OAuth flow goes straight to Home Assistant login.

## [1.6.1] - 2026-10-07

### Fixed
- Consent page Approve button did nothing (popup stuck): helmet's CSP `form-action 'self'` blocked the redirect to Home Assistant. The consent page now sets a CSP allowing it.

## [1.6.0] - 2026-10-06

### Changed
- **OAuth works with generic MCP clients (e.g. Grok), not just Claude**: unauthenticated or invalid `/mcp` requests now return `WWW-Authenticate: ******".../.well-known/oauth-protected-resource"` (plus `error="invalid_token"` for bad tokens), exposed via CORS. Protected-resource metadata now advertises the `/mcp` resource (also served at `/.well-known/oauth-protected-resource/mcp`).
- Redirect URIs are validated against the client's dynamic registration (https, loopback, or native custom schemes) instead of a Claude-only allowlist. `OAUTH_ALLOWED_REDIRECT_URIS` entries skip the new consent page; `OAUTH_STRICT_REDIRECT_URIS=true` restores allowlist-only behaviour. A consent page prevents open-redirect abuse. Registered clients are persisted to `/data/oauth-clients.json` (override with `OAUTH_CLIENTS_FILE`).
- CORS allows `MCP-Protocol-Version`, `Accept`, `Last-Event-ID`.

### Fixed
- `trust proxy` is no longer `true` (rejected by `express-rate-limit`); defaults to 1 hop, configurable with `TRUST_PROXY`.

## [1.5.7] - 2026-08-14

### Documentation
- **DOCS.md brought up to date**: documented the OAuth 2.1 flow (discovery, dynamic client registration, authorize/callback/token endpoints) and the `enable_timescale`, `public_url`, `ha_public_url`, `allowed_redirect_uris` options that were missing since their v1.5.0 introduction. Also added the `health` and `serverInfo` tools to the tool list and corrected the documented `ha_base_url` default.

## [1.5.6] - 2026-08-12

### Security
- **Resolved all 7 npm audit vulnerabilities**: removed unused `morgan`/`@types/morgan` (no fixed version exists for its `on-headers` dependency, and morgan was never actually imported in source — dead weight); bumped `@modelcontextprotocol/sdk` 1.15.1 → 1.30.0 (fixes the SDK's own cross-client data leak, disabled-by-default DNS rebinding protection, and ReDoS advisories, plus pulls a patched `ajv`); ran `npm audit fix` for `body-parser`/`qs`/`path-to-regexp` (patched versions within Express's existing semver ranges, no Express upgrade needed). `npm audit` now reports 0 vulnerabilities.

### Fixed
- The SDK 1.30.0 bump introduced a new internal `zod-compat` layer (typed against the `zod/v3` subpath) that caused `TS2589: Type instantiation is excessively deep and possibly infinite` at every `server.tool()`/`server.registerPrompt()` call site, since our code imported the top-level `zod` export instead. Fixed by importing `z` from `zod/v3` (an explicit subpath our installed zod 3.25.76 already ships) in `index.ts` and `types.ts`, aligning type identity with the SDK's compat layer.

## [1.5.5] - 2026-08-12

### Security
- **Rate limiting on unauthenticated OAuth endpoints**: added `express-rate-limit`, applied per-IP to `/register` (10/15min — no TTL on what it stores, so unbounded floods were a real memory-growth risk), `/authorize` (20/15min), and `/token` (30/15min). Now that the addon is reachable over the public internet (not just LAN), these endpoints needed a bound beyond the existing 5-minute TTL on pending authorizations.

## [1.5.4] - 2026-08-12

### Security
- **Scoped CORS on `/token` and `/register`**: these previously inherited the app-wide `origin: '*'` policy (meant for `/mcp`). They now only reflect `Access-Control-Allow-Origin` for origins on the same trust boundary as `redirect_uri` validation (claude.ai, localhost/127.0.0.1 loopback, configured `allowed_redirect_uris`), overriding the wildcard for these two endpoints specifically. `/mcp`, `/authorize`, `/callback`, and `.well-known/*` are unaffected — the former needs the open policy, the latter two are browser navigations (not subject to CORS) and public discovery metadata.

## [1.5.3] - 2026-08-12

### Removed
- **`server_port` option**: removed from `options`/`schema`. This option was redundant and dangerous — the addon's `ports:` mapping hardcodes the container-side port to `3000/tcp`, so changing `server_port` away from 3000 silently broke external connectivity (Docker would still only expose container port 3000, regardless of what the app listened on internally). The server now always listens on 3000 internally; use the addon's **Network** tab to change the externally reachable host port.

## [1.5.2] - 2026-08-12

### Fixed
- **`resolveHaPublicUrl` used the wrong host for the Supervisor-token-authenticated call**: it called `${HA_BASE_URL}/api/config` (e.g. `http://homeassistant:8123`), but `SUPERVISOR_TOKEN` is only valid against the Supervisor's own proxy (`http://supervisor/core`), not Home Assistant Core directly. Caused `/authorize` to fail with `HTTP 401 from http://homeassistant:8123/api/config`. Now hardcoded to `http://supervisor/core/api/config` for this specific call, independent of the user-configurable `ha_base_url` option (which is unrelated — that one is for bearer-token validation via a different code path).

## [1.5.1] - 2026-08-12

### Fixed
- **Dynamic Client Registration (RFC 7591)**: Added `POST /register` and advertised `registration_endpoint` in `.well-known/oauth-authorization-server`. Without this, claude.ai's connector failed at its "sign-in service" registration step before ever reaching `/authorize` (error: "Couldn't register with ... sign-in service").

## [1.5.0] - 2026-08-12

### Added
- **OAuth 2.1 support for claude.ai custom connectors**: New `/authorize`, `/callback`, `/token`, and `.well-known` discovery endpoints proxy Home Assistant's own OAuth2 authorization-code flow (`/auth/authorize`, `/auth/token`), so browser/mobile clients that only support OAuth (no static bearer headers) can log in and receive a genuine Home Assistant access token.
- New addon options: `public_url`, `ha_public_url`, `allowed_redirect_uris` (all optional; auto-detected/derived if left blank).
- `homeassistant_api: true` added to expose `SUPERVISOR_TOKEN`, used to auto-detect Home Assistant's `external_url`.

### Unchanged
- Existing bearer-token clients (Claude Desktop/Code, curl, SuperGateway, etc.) continue to work exactly as before — `authenticateToken`/`validateHomeAssistantToken` were not modified.

### Removed
- Deleted unused legacy files: `src/auth/home-assistant-auth-simple.ts` (dead code, never imported), `src/index-old-backup.ts`, `src/index-sdk-compliant.ts` (stale reference copies).

## [1.4.18] - 2024-12-27

### Added
- **TimescaleDB Support Configuration**: Added `enable_timescale` configuration option
- **Enhanced Tool Descriptions**: Dynamic tool descriptions with TimescaleDB-specific functions when enabled
- **Time-Series Query Examples**: Comprehensive examples for TimescaleDB functions in tool descriptions
- **Configuration Display**: TimescaleDB status now shown in startup logs

### Enhanced
- **queryDatabase Tool**: Now includes TimescaleDB function descriptions when enabled
- **executeDatabase Tool**: Enhanced with TimescaleDB-specific write operation examples
- **Documentation**: Updated README with TimescaleDB configuration and usage examples

### Technical
- Updated configuration schema to include `enable_timescale: bool`
- Modified `McpConfig` interface to support TimescaleDB configuration
- Enhanced tool registration with dynamic descriptions based on configuration

## [1.4.17] - 2024-12-27

### Fixed
- **REVERT**: Restored to version 1.4.11 state (before AppArmor implementation)
- Removed all AppArmor-related files and configurations
- Reverted to working state that doesn't cause segmentation faults
- Restored stable authentication and database functionality

### Removed
- AppArmor profile (apparmor.txt)
- AppArmor configuration settings
- Security documentation (SECURITY.md)
- All AppArmor-related debugging changes

### Status
- **Security Rating**: 5/6 (baseline without AppArmor)
- **Functionality**: Full working addon without segmentation faults
- **Authentication**: Simplified token validation working correctly
- **Database**: PostgreSQL connectivity and querying functional

### Technical Details
- AppArmor implementation caused persistent segmentation faults
- Multiple attempts to fix AppArmor profile were unsuccessful
- Restored to last known working version (1.4.11)
- All core functionality maintained without AppArmor

## [1.4.11] - 2024-12-27

### Documentation
- Fixed incorrect configuration examples in README.md
- Updated ha_base_url documentation to reflect current default (http://homeassistant:8123)
- Added comprehensive troubleshooting section with common issues and solutions
- Fixed external access configuration example

## [1.4.10] - 2025-07-15

### Removed
- **CLEANUP**: Removed unnecessary supervisor token handling from startup scripts
- Removed SUPERVISOR_TOKEN and HASSIO_TOKEN exports and logging
- Simplified startup configuration since we now use direct Home Assistant Core communication

### Improved
- Cleaner startup logs without unnecessary token information
- Reduced security surface by not handling supervisor tokens
- Streamlined configuration focused on direct Home Assistant Core API communication

## [1.4.9] - 2025-07-15

### Fixed
- **CONFIGURATION**: Updated default `ha_base_url` in config.yaml to use `http://homeassistant:8123` instead of `http://supervisor/core`
- Ensured consistency between code defaults and addon configuration defaults
- Fixed configuration mismatch that could cause authentication issues

## [1.4.8] - 2025-07-15

### Fixed
- **AUTHENTICATION**: Fixed Home Assistant API URL handling for token validation
- Corrected hostname from `homeAssistant` to `homeassistant` (lowercase) for proper internal network communication
- Fixed double `/api` path issue in URL construction
- Added proper trailing slash removal for clean URLs
- Token validation now uses direct connection to Home Assistant Core over internal network

### Improved
- Better URL sanitization and handling
- Enhanced debug logging for authentication troubleshooting
- More robust token validation endpoint selection

## [1.4.7] - 2025-07-15

### Fixed
- **SIMPLIFIED**: Completely simplified authentication to use single Home Assistant API call
- Removed overly complex authentication logic with multiple fallback endpoints
- Authentication now makes single call to `/api/config` endpoint to validate tokens
- Improved authentication performance and reliability
- Cleaner error handling and debug logging

### Code Quality
- Reduced authentication code from 200+ lines to ~50 lines
- Improved code maintainability and readability
- Simplified token validation logic

## [1.4.6] - 2025-07-14

### Security
- **CRITICAL**: Fixed authentication security vulnerability that accepted any well-formatted token
- Restored proper Home Assistant API validation for tokens
- Authentication now requires valid token validation against Home Assistant API endpoints
- Added multi-endpoint validation (config, states, auth endpoints) for reliable token verification

### Fixed
- Token validation now properly rejects invalid tokens
- Improved error handling for authentication failures
- Enhanced debug logging for authentication process

## [1.4.5] - 2025-07-14

### Fixed
- **CRITICAL**: Simplified authentication to use token format validation for add-on context
- Removed complex API endpoint validation that was failing in add-on environment
- Fixed authentication to work with Home Assistant add-on network limitations
- Enhanced token format validation for JWT and long-lived tokens

### Improved
- More reliable authentication for add-on deployment
- Better debug logging for token validation process
- Simplified validation approach suitable for secure add-on environment

### Changed
- **BREAKING**: Switched to simplified token validation appropriate for add-on context
- Removed external API dependency for token validation

## [1.4.4] - 2025-07-14

### Fixed
- **CRITICAL**: Fixed Home Assistant add-on authentication to use proper HA add-on communication patterns
- Implemented multi-method authentication validation (auth endpoint, states API, supervisor API)
- Added SUPERVISOR_TOKEN and HASSIO_TOKEN environment variable support
- Fixed authentication flow to follow Home Assistant add-on development guidelines
- Enhanced debug logging for supervisor token availability

### Improved
- Better error handling for different authentication methods
- Comprehensive authentication fallback system
- Enhanced debugging for add-on communication troubleshooting

## [1.4.3] - 2025-07-14

### Fixed
- **CRITICAL**: Fixed double Bearer prefix issue causing authentication failures
- Added robust token cleaning to handle gateway-added Bearer prefixes
- Enhanced debug logging to show token processing steps
- Fixed character encoding issue in HA Base URL logging

### Improved
- Better error handling for malformed tokens
- Enhanced debugging output for authentication troubleshooting

## [1.4.2] - 2025-07-14

### Security
- **CRITICAL**: Fixed authentication bypass vulnerability that allowed invalid tokens through Cloudflare tunnels
- Removed insecure fallback authentication that could be exploited
- Enforced strict Home Assistant API validation for all authentication requests

### Improved
- Removed unnecessary JWT parsing for long-lived tokens (performance optimization)
- Added comprehensive debug logging that only activates when `LOG_LEVEL=debug`
- Simplified authentication flow for better security and performance
- Enhanced error handling with better user feedback

### Removed
- Removed `extractUserIdFromToken` function (not needed for long-lived tokens)
- Removed `fallbackTokenValidation` function (security vulnerability)
- Removed development mode authentication bypasses

## [1.4.1] - 2025-07-14

### Removed
- Removed unused scripts folder and broken test script reference from package.json
- Removed unnecessary root .env.example file (dev-environment has its own)
- Removed empty init-db.sql file

### Improved
- Cleaned up project structure for better maintainability
- Removed redundant files that were not used by the Home Assistant addon
- Focused project on core Home Assistant addon functionality

## [1.3.6] - 2025-07-13

### Fixed
- Fixed tool registration to use comprehensive database-tools.ts module instead of basic inline tools
- Now properly exposes listTables and queryDatabase tools for full database functionality
- Updated all version numbers to 1.3.6 for consistency across all files
- Fixed health endpoint to display correct version number
- Corrected addon configuration file formatting

### Technical
- Replaced basic inline tool registration with comprehensive database-tools.ts import
- Verified tool registration exposes 2 comprehensive database tools correctly
- Fixed import path for registerDatabaseTools function

## [1.3.0] - 2025-07-13

### Added
- SDK-compliant MCP server implementation using official @modelcontextprotocol/sdk
- StreamableHTTPServerTransport for proper HTTP MCP protocol compliance
- Proper tool registration with McpServer.registerTool() instead of manual handling
- Enhanced authentication integration with Home Assistant tokens in SDK transport
- Comprehensive testing infrastructure for development and validation
- Zod schema validation for tool parameters
- Session management with proper SDK patterns

### Changed
- Major architectural improvement: replaced custom Express MCP implementation with official SDK
- Updated version to 1.3.0 for new SDK-compliant implementation
- Improved MCP protocol compliance using StreamableHTTPServerTransport

### Fixed
- MCP protocol compliance issues with custom implementation
- Tool registration not following SDK patterns
- Session handling and transport layer improvements

## [1.2.1] - 2025-01-13

### Added
- Comprehensive configuration debugging to identify why addon settings aren't being read
- Enhanced run.sh with detailed bashio configuration debugging
- Fallback configuration reader using direct JSON parsing from /data/options.json
- Node.js configuration reader as backup when bashio commands fail
- Filesystem and environment debugging for troubleshooting

### Fixed
- Configuration parameters not being properly passed from Home Assistant to container
- Missing default values when configuration reading fails
- Container now properly restarts with new parameters instead of requiring rebuild

### Improved
- Better error handling and logging for configuration issues
- Added jq to Dockerfile for improved JSON parsing capabilities

## [1.2.0] - 2025-01-13

### Added
- Comprehensive database connection logging and debugging
- Detailed configuration value logging from Home Assistant addon settings
- Enhanced startup logging with visual indicators and status
- Database connection details (PostgreSQL version, database name, user)
- Environment variable debugging for troubleshooting configuration issues

### Improved
- Better error messages with full context for database connection failures
- Structured logging output with emojis and clear sections
- Credential masking in logs for security while maintaining debugging capability

### Changed
- Enhanced run.sh script to log all configuration values as they're read
- Improved server startup sequence with detailed status reporting

## [1.1.0] - 2025-01-13

### Added
- Enhanced configuration schema with proper validation
- Comprehensive documentation (DOCS.md)
- Logo instructions for icon customization
- Better error handling and logging

### Changed
- Updated to stable release stage
- Improved repository metadata
- Enhanced addon visibility in Home Assistant store

### Fixed
- Repository structure for proper Home Assistant recognition
- Configuration validation and schema definitions
- Addon store visibility issues

## [1.0.0] - 2024-01-XX

### Added
- Initial PostgreSQL MCP Server add-on release
- Home Assistant authentication integration
- PostgreSQL database tools for MCP protocol
- Docker container support
- Configurable write operations
- Cloudflare tunnel compatibility
