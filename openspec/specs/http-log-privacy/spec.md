# http-log-privacy Specification

## Purpose

This capability keeps verification tokens from request queries and `Referer` out of production HTTP logs. It retains request records for diagnostics.

## Requirements

### Requirement: Edge access records omit URLs that contain secrets

Nginx SHALL record the method, path, protocol, and status without the request query string or the `Referer` header. It SHALL apply this format to all routes.

#### Scenario: Magic-link verification request reaches the edge

- **WHEN** a request to `/api/auth/magic-link/verify` carries a token in the query string
- **THEN** the access record contains the path with no query string or token

#### Scenario: A later request carries the verification URL as its referrer

- **WHEN** a different route receives a query string and a `Referer` that contains a verification token
- **THEN** its access record contains neither the query string nor the referrer

### Requirement: HTTP error logs do not disclose the request URL

Nginx SHALL keep HTTP error details out of the production log stream. It SHALL retain access records for failed requests and keep startup diagnostics on stderr.

#### Scenario: The upstream is unavailable during verification

- **WHEN** nginx returns 502 for a magic-link verification request because the upstream is unavailable
- **THEN** the access record shows 502 and neither nginx output stream contains the token

### Requirement: Application request records omit the query and referrer

The application SHALL log the request path without the query string. It SHALL redact `Referer` and retain the existing redactions for `Cookie`, `Authorization`, and `User-Agent`.

#### Scenario: The application logs a request with sensitive URL values

- **WHEN** a request carries a verification token in its query string or in `Referer`
- **THEN** the application request record contains the path but no token or value of `Referer`

#### Scenario: The verification handler fails

- **WHEN** the verification handler throws while it processes a request with synthetic tokens in the query and `Referer`
- **THEN** the application returns 500 and logs the request path and status
- **AND** neither application output stream contains either token

### Requirement: The production router redacts request queries

The production router SHALL redact request queries in the records it sends to the log drain.

#### Scenario: The router logs a verification request

- **WHEN** a production verification request carries an invalid synthetic token in its query
- **THEN** the router record contains the path with the query redacted

### Requirement: Downstream log verification requires records from each source

A production log check SHALL require the router, nginx access, and application request records for the test requests in each downstream store. Any test marker in the check window SHALL fail the check. If records do not arrive within the check timeout and no marker appears, the result SHALL be inconclusive.

#### Scenario: Both stores receive the expected records

- **WHEN** an operator checks a verification query and a separate `Referer` that carry different invalid synthetic tokens
- **THEN** the check passes only if both stores contain the expected records and neither marker appears in any record in the check window

#### Scenario: Expected records do not arrive

- **WHEN** the timeout expires with no marker match and an expected record missing from either store
- **THEN** the check is inconclusive and the live sign-in check does not proceed

### Requirement: Log redaction does not change request handling

The service SHALL pass the original query string to the application. Log redaction SHALL NOT change magic-link verification or redirects.

#### Scenario: A member follows a valid magic link

- **WHEN** a member follows a valid verification URL with callback parameters
- **THEN** verification receives the token and callback parameters unchanged
- **AND** the member gets the same sign-in result as without log redaction
