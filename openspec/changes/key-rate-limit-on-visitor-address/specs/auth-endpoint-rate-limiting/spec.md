# Spec Delta

## Purpose

This capability makes sure that the request limits on the authentication endpoints count each visitor by their own address.

## ADDED Requirements

### Requirement: Authentication endpoints count requests for each visitor

In production, the application SHALL apply its request limits to each visitor address and path. The limits cover paths under `/api/auth/` and the discovery documents under `/.well-known/`. Requests from one visitor SHALL NOT use the allowance of another visitor. An IPv6 visitor SHALL be counted by their `/64` prefix.

#### Scenario: One visitor reaches the limit

- **WHEN** one visitor reaches the limit for an authentication endpoint and a second visitor sends a request to the same endpoint
- **THEN** the application rejects further requests of the first visitor with a 429
- **AND** it accepts the request of the second visitor

#### Scenario: An IPv6 visitor changes address in the same prefix

- **WHEN** an IPv6 visitor reaches the limit and then sends a request from another address in the same `/64` prefix
- **THEN** the application rejects the request with a 429
- **AND** it accepts a request from an address in a different `/64` prefix

### Requirement: The application gets the visitor address from the edge only

The edge SHALL send the visitor address to the application in `X-Client-IP` and SHALL replace any value that the visitor sent in that header. The application SHALL NOT use another header to identify the visitor for its request limits. The exception for senders in a published Cloudflare range in `edge-rate-limiting` also applies here.

#### Scenario: A visitor forges the address headers

- **WHEN** a visitor sends forged values in `X-Client-IP` and `X-Forwarded-For`
- **THEN** the application receives the visitor address from the edge in `X-Client-IP`
- **AND** the request counts against the allowance of that visitor
