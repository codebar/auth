# Spec Delta

## Purpose

Defines how the service delivers sign-in links by email in production: the provider it uses, the credential that authorizes the send, how the transport is chosen, and the guarantee that the link reaches the recipient unmodified.

## ADDED Requirements

### Requirement: Production magic links are delivered through Amazon SES

In production the service SHALL deliver magic-link email through Amazon SES in `eu-west-1`, using credentials from the environment that are scoped to the effective sender address. The service SHALL NOT call another email provider.

#### Scenario: Magic link requested in production

- **WHEN** a user requests a magic link while the service runs in production
- **THEN** the service submits the message to Amazon SES and sends no request to another email provider

#### Scenario: Configured sender outside the credential's scope

- **WHEN** the effective sender address differs from the address the credential permits
- **THEN** Amazon SES refuses the message, the service logs the failure, and the requester still receives the standard success response, so the response does not reveal whether an account exists

### Requirement: The sender address comes from configuration and is verified before use

The sender SHALL come from `MAGIC_LINK_FROM_EMAIL`, defaulting to `auth-noreply@codebar.io`. The sending credential SHALL be scoped to exactly the effective value, and that value SHALL be confirmed in production before the provider switch.

#### Scenario: Default sender

- **WHEN** `MAGIC_LINK_FROM_EMAIL` is unset or set to `auth-noreply@codebar.io`
- **THEN** the message is sent as `auth-noreply@codebar.io`, which the credential permits

#### Scenario: Different sender configured

- **WHEN** `MAGIC_LINK_FROM_EMAIL` names any other address
- **THEN** that address is provisioned as a sending identity with its own credential scope, and domain alignment for its visible From domain is confirmed, before the switch

### Requirement: The sign-in link is delivered unmodified

The plain-text part SHALL contain the generated verification URL exactly. The HTML anchor target, after entity unescaping, SHALL equal that same URL. The message SHALL NOT route the URL through a tracking domain. The link SHALL expire after five minutes.

#### Scenario: Message with several query parameters

- **WHEN** the message is built from a URL that carries a token plus callback parameters
- **THEN** the plain-text part contains the URL exactly, the unescaped HTML anchor target equals it, and every parameter survives unchanged

#### Scenario: Recipient follows the link

- **WHEN** the recipient follows the link
- **THEN** the browser reaches the service's own host with the original token and parameters, and no provider tracking domain appears in the URL

#### Scenario: Link outlives its expiry

- **WHEN** more than five minutes pass before the link is used
- **THEN** the service rejects the link as expired

### Requirement: Mail configuration is validated before the service serves requests

While SendGrid remains selectable, production SHALL require the SES settings only when the SES transport is selected. After the SendGrid path is removed, production SHALL refuse to start when the SES region, access key identifier or secret access key is missing. Outside production the service SHALL record links locally and SHALL NOT require SES settings.

#### Scenario: Rollout deploy with SendGrid selected

- **WHEN** the rollout release runs in production with SendGrid selected and no SES settings present
- **THEN** the service starts and sends through SendGrid, so the deploy changes no behaviour

#### Scenario: SES selected with a setting missing

- **WHEN** the SES transport is selected and one of the three SES settings is absent
- **THEN** startup fails with an error that names the missing setting

#### Scenario: Production after cleanup

- **WHEN** the SendGrid path is gone and a production process starts without one of the three SES settings
- **THEN** startup fails with an error that names the missing setting

#### Scenario: Development and test runs

- **WHEN** the service runs outside production
- **THEN** it logs the generated link, stores it for the development route, and sends no email

### Requirement: The transport choice is explicit and recorded

The service SHALL reject an unrecognized non-empty transport value rather than falling back to a provider. For every production send it SHALL record the provider used and either the provider's message identifier or the error name.

#### Scenario: Unrecognized transport value

- **WHEN** the transport setting holds a value the service does not recognize
- **THEN** startup fails instead of silently selecting a provider

#### Scenario: Send recorded

- **WHEN** a production send completes or fails
- **THEN** the log line names the provider and the message identifier or error name, and contains no recipient address, link or credential

### Requirement: No SendGrid dependency remains

The service SHALL NOT reference SendGrid in runtime code, tests, configuration or operator documentation, and `SENDGRID_API_KEY` SHALL NOT be required to start or to send a magic link. Change records such as this proposal and spec are exempt from the search.

#### Scenario: Repository search

- **WHEN** runtime code, tests, configuration and operator documentation are searched for `sendgrid`, case-insensitively
- **THEN** no tracked file matches, apart from change records under `openspec/changes/`

#### Scenario: Production without a SendGrid key

- **WHEN** the service runs in production with no `SENDGRID_API_KEY` set
- **THEN** magic links are still delivered through Amazon SES
