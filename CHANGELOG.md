# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
- Brought `DOCS.md` up to date with OAuth 2.1 support and current config options/tools. See `postgresql-mcp-server/CHANGELOG.md` for details.

## [1.5.6] - 2026-08-12

### Security
- Resolved all 7 npm audit vulnerabilities (SDK bump, removed unused morgan, patched body-parser/qs/path-to-regexp). See `postgresql-mcp-server/CHANGELOG.md` for details.

## [1.5.5] - 2026-08-12

### Security
- Added per-IP rate limiting on /register, /authorize, /token via express-rate-limit. See `postgresql-mcp-server/CHANGELOG.md` for details.

## [1.5.4] - 2026-08-12

### Security
- Scoped CORS on the OAuth `/token` and `/register` endpoints instead of inheriting the app-wide wildcard. See `postgresql-mcp-server/CHANGELOG.md` for details.

## [1.5.3] - 2026-08-12

### Removed
- Redundant/unsafe `server_port` addon option (use the Network tab instead). See `postgresql-mcp-server/CHANGELOG.md` for details.

## [1.5.2] - 2026-08-12

### Fixed
- OAuth `/authorize`'s Home Assistant public URL auto-detection now uses the Supervisor proxy (`http://supervisor/core`) instead of the user-configurable `ha_base_url`, fixing a 401 error. See `postgresql-mcp-server/CHANGELOG.md` for details.

## [1.5.1] - 2026-08-12

### Fixed
- Added Dynamic Client Registration (RFC 7591) support so claude.ai's connector can complete sign-in. See `postgresql-mcp-server/CHANGELOG.md` for details.

## [1.5.0] - 2026-08-12

### Added
- OAuth 2.1 support for claude.ai custom connectors, proxying Home Assistant's own OAuth2 authorization-code flow. See `postgresql-mcp-server/CHANGELOG.md` for details.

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
- Removed unused `scripts/` folder and broken test script reference
- Removed unnecessary root `.env.example` file (dev-environment has its own)
- Removed empty `init-db.sql` file

### Improved
- Cleaned up project structure for better maintainability
- Removed redundant files that were not used by the Home Assistant addon
- Updated documentation to reflect current project structure

## [1.3.2] - 2025-07-13

### Changed
- Consolidated SDK-compliant implementation into main index.ts file
- Removed redundant index-sdk-compliant.ts file for cleaner codebase
- Updated all build scripts and configurations to use standard index.js

### Improved
- Simplified project structure with single main entry point
- Reduced complexity and potential configuration errors

## [1.3.1] - 2025-07-13

### Fixed
- CRITICAL: Updated addon to run SDK-compliant implementation instead of legacy version
- Fixed VS Code MCP integration hanging on initialize request

## [1.3.0] - 2025-07-13

### Added
- SDK-compliant MCP server implementation using official @modelcontextprotocol/sdk
- StreamableHTTPServerTransport for proper HTTP MCP protocol compliance
- Proper tool registration with McpServer.registerTool() instead of manual handling
- Enhanced authentication integration with Home Assistant tokens in SDK transport
- Comprehensive testing infrastructure:
  - PowerShell test script (test-mcp-server.ps1)
  - Node.js test client (test-client.js)
  - Jest unit tests (mcp-server.test.js)
  - Postman collection (postman-tests.json)
  - Testing documentation (TESTING.md)
- Zod schema validation for tool parameters
- Session management with proper SDK patterns

### Changed
- Major architectural improvement: replaced custom Express MCP implementation with official SDK
- Updated all version numbers to 1.3.0 across config.yaml, package.json, and source files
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

## [1.1.1] - 2025-01-13

### Added
- Enhanced addon configuration with required metadata fields
- Comprehensive addon documentation (DOCS.md, CHANGELOG.md)
- Logo instructions for proper icon setup
- Improved repository metadata in repository.json

### Fixed
- Addon visibility issues in Home Assistant store
- Missing required configuration fields (boot, stage, codenotary)
- Image reference removed for local addon building
- Enhanced schema validation

### Changed
- Updated version to 1.1.0 in addon configuration
- Set addon stage to 'stable' for better visibility
- Improved documentation structure

## [1.1.0] - 2025-01-13

### Added
- Repository restructured for Home Assistant addon store compatibility
- Added `repository.json` file for proper addon repository recognition
- Created dedicated addon directory structure (`postgresql-mcp-server/`)
- Added addon-specific README and icon placeholder

### Changed
- Moved all addon files to `postgresql-mcp-server/` subdirectory
- Updated repository README with proper installation instructions
- Repository now follows Home Assistant addon repository conventions

### Fixed
- Repository can now be properly added to Home Assistant addon store

## [1.0.0] - 2024-01-XX

### Added
- Initial release of PostgreSQL MCP Server addon for Home Assistant
- Home Assistant authentication integration
- PostgreSQL database connection with connection pooling
- MCP tools for database operations:
  - `listTables`: List database tables with schema information
  - `queryDatabase`: Execute read-only SQL queries
  - `executeDatabase`: Execute write operations (configurable)
  - `health`: Health check endpoint
  - `serverInfo`: Server configuration information
- SQL injection protection and query validation
- Role-based access control for write operations
- Docker-based Home Assistant addon packaging
- Comprehensive logging and error handling
- Configuration through Home Assistant UI
- Support for Cloudflare tunnel integration

### Security
- Authentication required for all operations
- SQL injection protection
- User permission validation
- Connection limits and pooling
- Audit logging

### Documentation
- Complete README with setup instructions
- Addon documentation for Home Assistant
- MCP client configuration examples
- Security guidelines
- Troubleshooting guide
