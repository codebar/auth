# Spec Delta

## Purpose

This capability limits how fast one visitor can send requests to the service, so that a scanner cannot use up the capacity that other visitors need.

## ADDED Requirements

### Requirement: Each visitor has one request allowance

The edge SHALL count requests by visitor address, except requests that it already blocks by path or user agent. It SHALL allow 10 requests per second with a burst of 20 for each address, and SHALL reject the excess with a 503. The addresses of the Heroku router and of Cloudflare SHALL NOT affect the count.

#### Scenario: Two visitors arrive through the same router address

- **WHEN** one visitor uses up the burst and a second visitor sends requests through the same router address
- **THEN** the edge accepts the requests of the second visitor up to the full burst

#### Scenario: One visitor arrives through two router addresses

- **WHEN** a visitor uses up the burst through one router address and immediately sends a second burst through another
- **THEN** the edge rejects requests in the second burst with a 503

#### Scenario: Two visitors arrive through the same Cloudflare address

- **WHEN** one visitor uses up the burst and a second visitor sends requests through the same Cloudflare address
- **THEN** the edge accepts the requests of the second visitor up to the full burst

#### Scenario: One visitor arrives through two Cloudflare addresses

- **WHEN** a visitor uses up the burst through one Cloudflare address and immediately sends a second burst through another Cloudflare address and another router address
- **THEN** the edge rejects requests in the second burst with a 503

### Requirement: The visitor address comes from trusted proxies

The edge SHALL use the last address in `X-Forwarded-For` that is not a Heroku router address or a published Cloudflare address. Values that a visitor puts in the header SHALL NOT change the address that the edge uses. This guarantee does not cover a sender whose own address is in a published Cloudflare range.

#### Scenario: A forged header arrives through Cloudflare

- **WHEN** a visitor uses up the burst through Cloudflare and then sends requests with a different forged `X-Forwarded-For` value
- **THEN** the edge counts those requests against the same allowance and rejects the excess with a 503

#### Scenario: A forged header arrives without Cloudflare

- **WHEN** a visitor connects to the Heroku router directly, uses up the burst, and then sends requests with a different forged `X-Forwarded-For` value
- **THEN** the edge counts those requests against the same allowance and rejects the excess with a 503
