# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.12.4] - 2026-12-22

### Fixed

- **JQL is sent to Jira unchanged.** `jira_search_issues` removed the characters `<`, `>`, `"`, `'` and `` ` `` from the query and collapsed whitespace. `created >= -7d` was sent as `created = -7d` and returned the wrong issues without an error; `status = "In Progress"` was sent without quotes and Jira answered 400. The query is now only trimmed.
- **Search results show the issues again.** `/search/jql` returns issue ids only unless `fields` is sent, so `jira_search_issues` and `jira_get_my_issues` printed `**undefined** - No summary | Status: Unknown`. Without `fields` the server now asks for `summary`, `status`, `assignee`, `priority`, `issuetype` and `updated`. A `fields` value from the caller is used as given.
- **The result count is no longer presented as a total.** `/search/jql` returns no total; the text said "Found N issue(s)" with the size of the page. It now says "Showing N issue(s) on this page" and gives the next page token when there are more.
- **`jira_create_subtask` and `jira_get_issue_types` with `projectKey` work.** They called `GET /project/{key}/issuetype`, which does not exist (404). The issue types now come from `GET /issue/createmeta/{projectIdOrKey}/issuetypes`, all pages.
- **`jira_add_comment` shows the comment text** in its result in place of `[object Object]`.
- **Failed requests are not repeated when that cannot help or can do harm.**
  - 401, 403 and 404 were retried three times, about 8 seconds, before the error came back. They are no longer retried.
  - A write (create, update, comment, link, transition, delete) answered with a server error or a timeout was sent up to four times, which could create duplicate comments or issues. Writes are now sent once. Reads, the JQL search included, are still retried.
  - On 429 the server waits as long as the `Retry-After` header says, then retries; this is safe for writes too, since Jira refused the request.
  - An attachment upload is sent once. The retry re-sent a body that had already been read and hung for over a minute.

### Changed

- **Error results set `isError: true`**, as the MCP specification asks, so the client can tell a failed tool call from a successful one. The text is unchanged.
- `jira_get_priorities` uses `GET /priority/search`; `GET /priority` is deprecated.
- Tests: a suite that runs the tool handlers against a local HTTP server (`tests/integration/http.test.ts`) covers the cases above. The coverage threshold in `vitest.config.ts` was misspelled (`threshold`) and never applied; it is now `thresholds`, set to the current coverage.

## [1.12.3] - 2026-11-24

### Security

- **`jira_add_attachment` with `fileUrl` no longer fetches internal addresses (SSRF, CWE-918).** In 1.12.2 and earlier the check compared the URL hostname against `localhost`, `127.*`, `10.*`, `192.168.*` and `172.16–31.*` as text, and axios then followed redirects without checking them. A URL could reach an internal address through the cloud metadata range (`169.254.169.254`), `0.0.0.0`, IPv6 forms (`[::1]`, `[::ffff:127.0.0.1]`, `fd00::/8`), decimal or hex IPv4 (`http://2130706433/`), a hostname that resolves to an internal IP, or a public URL that redirects to one. The downloaded body is uploaded to the Jira issue, so a prompt-injected tool call could read internal responses through Jira. Reported by Plumbline security research (MCPT-0003). Advisory: [GHSA-8w3h-m8gc-qhcc](https://github.com/freema/mcp-jira-stdio/security/advisories/GHSA-8w3h-m8gc-qhcc).
  - Addresses are checked after DNS resolution. Every resolved address must be public unicast: loopback, private, carrier-grade NAT, link-local, unique-local, IPv4-mapped and NAT64 IPv6, multicast, documentation and reserved ranges are refused. The connection goes to the address that was checked, so a second DNS answer cannot swap in an internal one.
  - Redirects are followed by the server, at most 5, and every hop goes through the same checks.
  - Only `http` and `https` URLs are accepted, without credentials in the URL. `localhost` and `*.localhost` are refused by name.
  - The download does not use `HTTP_PROXY`/`HTTPS_PROXY`: through a proxy the target would be resolved by the proxy, past the check. Attachments from URLs reachable only through a proxy now fail; upload them with `content` instead.

### Changed

- The `fileUrl` description says which URLs are accepted, so the agent knows before calling the tool.

## [1.12.2] - 2026-11-06

### Security

Dependency updates only. `npm audit --omit=dev` on the lockfile flagged 13 packages in 1.12.1 (1 critical, 10 high, 2 moderate) and flags none now. The tools, their names and their input schemas are unchanged.

- **`axios` 1.20.0 → 1.21.0, `follow-redirects` 1.16.0 → 1.16.2.** This is the HTTP client that sends the Jira credentials. `follow-redirects` 1.16.0 and 1.16.1 could keep credential headers on a redirect to another origin (GHSA-q3jh-wrc6-jgq8, GHSA-8r9p-f939-6h3c, GHSA-mrwp-f3q8-3g9p). The minimum `axios` version is now 1.21.0.
- **`@modelcontextprotocol/sdk` 1.31.0 → 1.32.2** (GHSA-22jm-h49p-29qw, GHSA-46jr-4wx8-v453, GHSA-rvq5-wwqv-78pq, GHSA-6prh-2h8m-c8cw).
- **`zod` 4.4.3 → 4.6.7.** Validating an oversized constrained collection could exhaust memory (GHSA-mrhx-c7xc-m3w5).
- Transitive dependencies of the SDK, most of them for its HTTP transports, which this stdio server does not start: `proxy-addr` 2.0.8 (GHSA-jqcg-44mw-7w3h), `hono` 4.13.16, `@hono/node-server` 2.1.6, `body-parser` 2.4.0, `express-rate-limit` 8.7.3, `path-to-regexp` 8.4.2, `fast-uri` 3.1.9, `ip-address` 10.7.6, `qs` 6.17.1, `ajv` 8.20.0.

### Changed

- Bumped the vitest group (`vitest`, `@vitest/coverage-v8`, `@vitest/ui`) from 5.0.3 to 5.0.5
- Bumped `@typescript-eslint/eslint-plugin` and `@typescript-eslint/parser` from 8.71.0 to 8.72.1
- Bumped `eslint-plugin-prettier` from 5.5.6 to 5.5.7
- Bumped `prettier` from 3.9.6 to 3.9.10
- Bumped `@types/node` from 26.6.4 to 26.6.6

### Fixed

- `bin` in `package.json` is written as `dist/index.js`, so `npm publish` no longer warns that it cleaned the script name.

## [1.12.1] - 2026-10-02

### Security

- **The Jira API token no longer reaches the logs.** Tool handlers log the error they catch, and the logger serialized it with `JSON.stringify`. An axios error carries its whole request config, including `auth.password`, so every 400, 403 or 5xx answer from Jira wrote the API token to stderr, which MCP clients such as Claude Desktop keep in their log files. Errors are now logged as name, message, status, method, URL and Jira's error messages, credential fields in logged objects are redacted, and log lines are scrubbed of the configured token. **If you ran an earlier version, rotate your Jira API token and clear old MCP client logs.**
- **Ids can no longer address a different Jira endpoint.** Ids were placed into REST paths as given, so `jira_delete_attachment` with `attachmentId: "../issue/PROJ-1"` deleted the issue PROJ-1 and reported a deleted attachment. Every path segment is now encoded and `.`/`..` are rejected; `attachmentId` must be numeric, `jira_create_subtask` validates `parentIssueKey`, and `jira_get_issue` accepts only an issue key or a numeric issue id (a full issue URL still works).

## [1.12.0] - 2026-09-14

### Added

- **Fix versions on update**: `jira_update_issue` accepts an optional `fixVersions` array of version names, mapped to Jira's `fixVersions` field (PR #244 by @rizzow, closes #243). Passing an array replaces the existing fix versions; passing an empty array clears them. Valid version names for a project can be listed with `jira_get_project_info` and `expand: ["versions"]`.

### Fixed

- Issue responses now display **Fix Versions** alongside Labels and Components. Previously the field was never rendered, so an update that set fix versions came back with no confirmation the write had landed.

### Changed

- Bumped `axios` from 1.19.0 to 1.20.0
- Bumped `tsx` from 4.21.0 to 4.23.12
- Bumped `prettier` from 3.9.4 to 3.9.6
- Bumped `@typescript-eslint/eslint-plugin` and `@typescript-eslint/parser` from 8.65.0 to 8.68.0
- Bumped the vitest group (`vitest`, `@vitest/coverage-v8`, `@vitest/ui`) from 4.1.10 to 4.1.11

## [1.11.1] - 2026-08-10

### Changed

- Bumped `axios` from 1.18.1 to 1.19.0
- Bumped `zod` from 4.4.2 to 4.4.3
- Bumped `eslint` from 9.39.4 to 9.39.5
- Bumped the vitest group (`vitest`, `@vitest/coverage-v8`, `@vitest/ui`) from 4.1.9 to 4.1.10
- Bumped `@typescript-eslint/eslint-plugin` and `@typescript-eslint/parser` from 8.62.1 to 8.65.0
- Bumped `actions/checkout` from 4 to 7 and `actions/setup-node` from 6 to 7 in CI

## [1.11.0] - 2026-07-27

### Added

- **MCP Registry**: the server is registered in the [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.freema/mcp-jira-stdio`, so it can be discovered and installed from there and not only from npm. `server.json` describes the stdio transport and the environment the server reads: `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` (required), `MCP_REDACT_SENSITIVE` and `LOG_LEVEL` (optional). Publishing runs on release over GitHub OIDC, with no new secrets.

### Changed

- Bumped `zod` from 3.25.76 to 4.4.2
- Bumped `axios` from 1.13.6 to 1.18.1
- Bumped `form-data` from 4.0.5 to 4.0.6
- The Docker image is built on `node:22-alpine`

## [1.10.2] - 2026-04-21

### Fixed

- **ADF format handling**: When `format: 'adf'` is used with `createIssue`, `updateIssue`, `addComment`, or `transitionIssue`, a stringified ADF payload is now `JSON.parse`d into an object before being sent to Jira (PR #212 by @dmduc72). Previously Jira REST rejected the request because MCP tool schemas pass description/body as strings, and the raw string was forwarded as-is. Invalid ADF now raises a clear error instead of a cryptic Jira REST failure.

## [1.9.0] - 2026-03-13

### Added

- **Issue transitions**: New `jira_get_transitions` tool to list available workflow transitions for an issue (ID, name, target status, category)
- **Transition execution**: New `jira_transition_issue` tool to transition issues to a new workflow status (e.g., "To Do" → "In Progress" → "Done")
  - Supports transition by ID or name (case-insensitive)
  - Optional comment and resolution during transition
  - Markdown/ADF/plain format support for comments
- **Parent field support**: Issue responses now display parent info (key, summary, status)
  - `jira_update_issue` accepts a `parent` parameter to set or remove an issue's parent
- **Claude Code plugin**: Added Claude Code plugin with commands, agents, and skills for Jira management
  - `/create` command for issue creation
  - `/my-issues` command to view assigned issues
  - `/search` command for JQL search
  - Issue manager agent for complex workflows

### Changed

- Bumped `@modelcontextprotocol/sdk` from 1.25.2 to 1.27.1
- Bumped `axios` from 1.13.2 to 1.13.6
- Bumped `@types/node` from 22.19.7 to 25.4.0
- Bumped `@typescript-eslint/parser` from 8.53.0 to 8.57.0
- Bumped `@typescript-eslint/eslint-plugin` from 8.53.0 to 8.57.0

### Fixed

- Fixed Prettier formatting issues in transition tools

### Tests

- Added 11 unit tests for `jira_transition_issue` (transition by ID/name, comments, resolution, error cases)
- Total test count increased from 319 to 330 tests

## [1.8.0] - 2025-01-15

### Added

- **URL-based attachment upload**: Token-efficient method for attaching files (~60 tokens vs ~330k for 1MB file)
  - New `fileUrl` parameter in `jira_add_attachment` tool
  - Downloads file from URL and uploads to Jira
  - Recommended for large files - upload to Dropbox/S3/imgur first, then provide URL
  - Supports content-type detection from response headers
  - 50 MB file size limit, 30 second timeout

- **SSRF protection**: Comprehensive security for URL downloads
  - Blocks localhost (127.x.x.x)
  - Blocks private networks (192.168.x.x, 10.x.x.x, 172.16-31.x.x)
  - URL validation and protocol whitelist (http/https only)
  - Prevents Server-Side Request Forgery attacks

- **Node.js 24.x support**: Added Node.js 24.x to GitHub Actions CI matrix

### Changed

- **Attachment upload optimization**: `jira_add_attachment` now supports two methods:
  - `fileUrl` (recommended): Efficient URL-based upload (~60 tokens)
  - `content` (legacy): Base64/plain text content (high token cost, only for small files)
- **Schema refinement**: Exactly one source (fileUrl or content) must be provided
- **Enhanced descriptions**: Tool descriptions now include token efficiency guidance and best practices

### Fixed

- GitHub Actions publish workflow now uses Node.js 20.x (meets minimum requirement)
- Added missing test file: `tests/unit/utils/attachment-url.test.ts`

### Tests

- Added 18 comprehensive SSRF protection tests
- Added 7 attachment API helper tests (addAttachment, getAttachments, deleteAttachment)
- Added schema validation refinement tests
- Total test count increased from 312 to 319 tests
- Improved coverage: api-helpers.ts from 75.94% to 79.72%

## [1.7.1] - 2025-12-09

### Fixed

- Fixed Prettier formatting issues in `src/types/tools.ts` and `src/utils/formatters.ts`
  - Corrected multi-line formatting for Zod schema chains
  - Corrected ternary operator formatting in pagination logic

## [1.7.0] - 2025-01-18

### Breaking Changes

- **Node.js requirement**: Minimum Node.js version increased from 18.0.0 to 20.0.0
  - Required for compatibility with `node:inspector/promises` module used by Vitest
  - GitHub Actions CI now tests against Node.js 20.x and 22.x only

### Security

- Fixed high severity vulnerabilities in `marked` package (transitive dependency via `md-to-adf`)
  - Added npm override to force `marked >= 4.0.10` (fixes CVE-2024-XXXXX for ReDoS vulnerabilities)
  - Resolves GHSA-rrrm-qjm4-v8hf and GHSA-5v2h-r2cx-5xgj

## [1.6.2] - 2025-01-18

### Added

- **Issue linking tool**: Added `jira_create_issue_link` tool for creating links between Jira issues
  - Supports common link types: "blocks", "relates", "duplicates", "clones"
  - Smart link type mapping and direction handling (inward/outward)
  - Intuitive parameters: `fromIssue`, `toIssue`, `linkType`
  - Full test coverage with 25 comprehensive tests

### Changed

- Merged Markdown support features from main branch (version 1.6.0)
- Updated dependencies and regenerated package-lock.json

## [1.6.0] - 2025-01-10

### Added

- **Markdown support**: Added optional `format` parameter to `jira_create_issue`, `jira_update_issue`, `jira_create_subtask`, and `jira_add_comment` tools
  - Three format options:
    - `markdown` (default): Automatically converts Markdown syntax to Atlassian Document Format (ADF)
    - `adf`: Uses description/comment as-is (assumes it's already in ADF format)
    - `plain`: Converts plain text to ADF with basic formatting heuristics
  - Backward compatible: defaults to `markdown` format
  - Automatic fallback to plain text if markdown conversion fails
- Added `md-to-adf` package (v0.6.4) for Markdown → ADF conversion
- Comprehensive test coverage for format parameter functionality (230 tests passing)
- Type declarations for `md-to-adf` module

### Changed

- Updated tool descriptions to reflect new format parameter
- Enhanced `ensureAdfDescription` function to handle all three formats
- Updated all tool schemas (Zod) to include format parameter with default value

### Technical Details

- All changes maintain backward compatibility
- Error handling includes fallback to plain text conversion if markdown parsing fails
- Full type safety with TypeScript type definitions

## [1.5.3] - 2025-01-06

### Fixed

- Fixed `jira_get_create_meta` to properly return custom field metadata and allowed values
  - Changed to use classic `/issue/createmeta` endpoint with `expand` parameter for better reliability
  - Now correctly returns `allowedValues` for select/radio/checkbox custom fields
  - Fixes "Resource not found or insufficient permissions" errors on some Jira instances
  - Enables automated issue creation in projects with required custom fields
  - Simplified implementation from per-issue-type endpoint to classic endpoint

### Changed

- Removed unused imports and variables to pass linter checks
- Updated test suite to match new `getCreateMeta` implementation
- All 222 tests passing

### Added

- Documentation for `jira_get_create_meta` tool in README.md

## [1.4.0] - 2025-01-31

### Fixed

- Fixed `jira_get_issue` tool to properly extract issue keys from Jira URLs
  - Tool now correctly handles URLs like `https://your.atlassian.net/browse/PROJECT-123`
  - Extracts issue key from URL before making API call
  - Maintains backward compatibility with plain issue keys
  - Fixes 404 errors when users paste Jira URLs

### Changed

- Improved URL parsing in `jira_get_issue` using existing `extractIssueKey` utility function
- Enhanced test coverage for URL parsing scenarios

## [1.3.0] - Previous Release

### Added

- Initial stable release with core Jira MCP tools
- Support for issue management (get, create, update)
- Search functionality with JQL
- Project and metadata tools
- Authentication with Jira Cloud API
- Docker support
- Comprehensive test coverage

---

[1.4.0]: https://github.com/freema/mcp-jira-stdio/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/freema/mcp-jira-stdio/releases/tag/v1.3.0
