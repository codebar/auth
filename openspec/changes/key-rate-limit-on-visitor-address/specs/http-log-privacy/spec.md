# Spec Delta

## Purpose

This capability keeps verification tokens and visitor addresses out of production HTTP logs where a request record does not need them. It retains request records for diagnostics.

## ADDED Requirements

### Requirement: Edge access records omit the visitor address

Nginx SHALL record the address of the router that connects to it. It SHALL NOT record the visitor address or any other value from `X-Forwarded-For`.

#### Scenario: A request carries a visitor address

- **WHEN** a request reaches nginx through a router with a visitor address in `X-Forwarded-For`
- **THEN** the access record starts with the router address
- **AND** neither nginx output stream contains the visitor address

#### Scenario: The edge rejects a request

- **WHEN** nginx rejects a request because the visitor is over the limit
- **THEN** the access record shows 503 with the router address
- **AND** neither nginx output stream contains the visitor address
