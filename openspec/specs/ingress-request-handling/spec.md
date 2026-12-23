# ingress-request-handling Specification

## Purpose

This capability makes sure that sign-in requests and planner requests reach the auth app through the nginx ingress and get the correct response.

## Requirements

### Requirement: The OAuth sign-in flow works through the ingress

The ingress SHALL pass each request of the OAuth sign-in flow to the application. It SHALL return redirects, form responses and session cookies to the client without a change that breaks the flow.

#### Scenario: A guest signs in with a magic link

- **WHEN** a guest starts the authorize request at the ingress, submits the magic link form and follows the link
- **THEN** the session cookie from the verification response authenticates the next authorize request
- **AND** that request redirects to the planner callback with a code and the original state

### Requirement: The ingress accepts requests with production proxy headers

The ingress SHALL pass requests that carry the public host name and `X-Forwarded-Proto: https` to the application.

#### Scenario: An authorize request carries production proxy headers

- **WHEN** a guest sends a valid authorize request to the ingress with `Host: auth.codebar.io` and `X-Forwarded-Proto: https`
- **THEN** the application returns a 302 redirect to the relative path `/login`

### Requirement: Planner requests pass the user agent filter

The ingress SHALL pass requests with the user agent `Codebar Planner/1.0` to the token, userinfo and JWKS endpoints.

#### Scenario: The planner gets the signing keys

- **WHEN** a client with the planner user agent requests the JWKS endpoint through the ingress
- **THEN** the response has status 200 and contains at least one key

#### Scenario: The planner sends an invalid authorization code

- **WHEN** a client with the planner user agent sends an invalid code to the token endpoint through the ingress
- **THEN** the application returns status 400 with the error `invalid_grant`

#### Scenario: The planner requests user information without a token

- **WHEN** a client with the planner user agent requests the userinfo endpoint through the ingress without an access token
- **THEN** the application returns status 401 with the error `invalid_request`

### Requirement: CI tests the real application behind the ingress

The end-to-end CI job SHALL send its test requests through nginx to the real application. It SHALL use the nginx config template from the repository. It SHALL fail if the requests do not pass through nginx.

#### Scenario: The tests connect to the application directly

- **WHEN** the CI job runs the end-to-end tests and the public port belongs to the application instead of nginx
- **THEN** the job fails

#### Scenario: The magic link has the address of the application

- **WHEN** the CI job runs the OAuth flow and the magic link has the private application port instead of the public port
- **THEN** the job fails

#### Scenario: The application does not become ready

- **WHEN** the health endpoint does not return a successful response through nginx before the readiness limit
- **THEN** the job fails before the tests start and shows the nginx and application logs
