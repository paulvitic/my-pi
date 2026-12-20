# Spec Delta

## Purpose

Lets a signed-in user see everything the agent has stored about them, and which pages are shared product pages, so they can trust and check their memory.

## ADDED Requirements

### Requirement: The owner can list their memory

The service SHALL provide the signed-in owner a list of their memory pages and the shared product pages, each with path, title, status, whether it is shared, and whether it is past its stale date. Pages of other users SHALL never be listed. When identity is enabled the request SHALL require the owner's token.

#### Scenario: Own pages listed
- **WHEN** a signed-in user requests the list
- **THEN** their pages and the product pages are returned and the product ones are marked shared

#### Scenario: Another user's pages absent
- **WHEN** user B requests the list while user A has pages
- **THEN** none of A's pages appear

#### Scenario: Unauthenticated request refused
- **WHEN** identity is enabled and the request has no valid token
- **THEN** it is refused and nothing is returned

### Requirement: The owner can read one page

The service SHALL return a page's full text and fields to the owner for a path in their memory or the product scope, and report not found otherwise.

#### Scenario: Read a page
- **WHEN** the owner requests one of their pages
- **THEN** its fields and text are returned

#### Scenario: Not found
- **WHEN** the owner requests a path that only another user has
- **THEN** the response is not found

### Requirement: The chat page shows memory read-only

The chat page SHALL offer a Memory panel listing the pages grouped by folder with status and a stale marker, and showing a page's text when selected. The panel SHALL offer no way to edit or delete. When memory is not available the panel SHALL say so instead of showing an error.

#### Scenario: Browse
- **WHEN** the user opens the panel and selects a page
- **THEN** the page text is shown with its status

#### Scenario: Memory unavailable
- **WHEN** the knowledge service is unreachable or not configured
- **THEN** the panel states that memory is not available and the rest of the chat is unaffected
