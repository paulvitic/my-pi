# knowledge-store Specification

## Purpose

Stores each user's memory as linked, searchable OKF-style pages, keeping every user's pages invisible and untouchable to every other user.

## Requirements

### Requirement: A page is an OKF concept addressed by path

A page SHALL have a path unique within its owner (a user, or the product scope), a `type`, a `title`, a markdown body, and the OKF fields `description`, `tags`, `status` (`draft`, `stable` or `deprecated`; default `stable`), `generated`, `verified`, `stale_after` and `sources`. A page without `type` or `title`, with an invalid path, or with a body over 64 KB SHALL be rejected.

#### Scenario: Create and read back a page
- **WHEN** a user writes a valid page at `preferences/food` and reads that path
- **THEN** the same frontmatter fields and body are returned

#### Scenario: Invalid page rejected
- **WHEN** a write has no title, a path containing `..`, or an oversized body
- **THEN** it is rejected with a reason and nothing is stored

### Requirement: Writing a page again replaces it

Writing to an existing path SHALL replace that page's fields and body and refresh its `generated.at`; it SHALL NOT create a second page. The page's links SHALL be recomputed from the new body.

#### Scenario: Upsert
- **WHEN** a page is written twice with different bodies
- **THEN** one page exists and it has the second body

### Requirement: Markdown links between pages form graph edges

Standard markdown links in a body that point to another page's path (for example `[x](/people/anna.md)`) SHALL be stored as links from that page. A link to a page that does not exist SHALL be kept as unresolved and SHALL become a link when that page is created. Links SHALL be readable per page in both directions.

#### Scenario: Backlinks
- **WHEN** page A links to page B
- **THEN** reading B's links lists A as a backlink and A's links list B

#### Scenario: Link to a page created later
- **WHEN** A links to a path that does not exist yet, then that page is created
- **THEN** the link resolves without rewriting A

### Requirement: Pages are searchable by full text

The store SHALL search title, description, tags and body, returning path, title, description, a text snippet and status, best match first, limited to a caller-supplied count (default 10, maximum 50). Deprecated pages SHALL be returned only when asked for and flagged as deprecated.

#### Scenario: Search finds a page by body text
- **WHEN** a user searches a word that occurs only in one of their page bodies
- **THEN** that page is returned with a snippet

#### Scenario: Deprecated pages hidden by default
- **WHEN** a page is deprecated and the user searches without asking for deprecated pages
- **THEN** it is not returned

### Requirement: Pages can be listed by path prefix or tag

The store SHALL list the caller's pages (and the product pages) under an optional path prefix and optional tag, with path, scope, title, type, tags, status, `stale_after` and `generated.at`, ordered by path, up to a limit (default 200).

#### Scenario: List a folder
- **WHEN** a user lists the prefix `projects/`
- **THEN** only their pages whose path starts with `projects/` are returned

#### Scenario: List by tag
- **WHEN** a user lists pages tagged `food`
- **THEN** only their pages carrying that tag are returned

### Requirement: Lifecycle: deprecate and delete

Deprecating a page SHALL set its status to `deprecated`, keep its content and links, and be reversible by writing the page again. Deleting a page SHALL remove it and its links, and turn links that pointed to it into unresolved links.

#### Scenario: Deprecate keeps content
- **WHEN** a page is deprecated
- **THEN** reading it still returns its body and status `deprecated`

#### Scenario: Delete removes the page
- **WHEN** a page is deleted
- **THEN** reading it reports not found and pages that linked to it still exist with an unresolved link

### Requirement: Every operation is scoped to the caller

Each operation SHALL take the calling user's id and SHALL act only on that user's pages and, for reading, listing and searching, the shared product pages. No operation SHALL read, list, search, change or delete another user's page, and the store SHALL expose no way to run an arbitrary query.

#### Scenario: Same path, different users
- **WHEN** users A and B each write `notes/todo`
- **THEN** each reads only their own page

#### Scenario: Another user's page is invisible
- **WHEN** user B reads, lists or searches for a page that only user A has
- **THEN** it is reported as not found or absent from results

#### Scenario: Product pages are read-only here
- **WHEN** an operation targets the product scope with write, deprecate or delete
- **THEN** the operation is refused

#### Scenario: Missing caller refused
- **WHEN** an operation is called without a user id
- **THEN** it is refused and no data is read or written
