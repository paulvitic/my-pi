# Spec Delta

## Purpose

Gives every user's agent the same trustworthy, versioned background about the product itself, without that content being editable by users or mixed with their personal memory.

## ADDED Requirements

### Requirement: Product pages are shared and read-only for users

Pages in the product scope SHALL be returned by read, list and search for every user and SHALL NOT be changed, deprecated or deleted through the memory tools by anyone.

#### Scenario: Every user finds the same page
- **WHEN** users A and B search for a term in a product page
- **THEN** both get that page

#### Scenario: Tools cannot change product pages
- **WHEN** a user writes or deletes a page whose path exists in the product scope
- **THEN** the product page is unchanged; a user write creates or replaces only the user's own page at that path

### Requirement: The service seeds product pages from the bundle at start

On start the service SHALL make the product scope equal to the seed bundle: add new pages, update pages whose content changed, remove pages no longer in the bundle. Running the seeder again with an unchanged bundle SHALL change nothing. Seeding SHALL NOT read, change or delete user pages.

#### Scenario: First start
- **WHEN** the service starts with an empty store
- **THEN** every bundle page exists in the product scope

#### Scenario: Unchanged bundle
- **WHEN** the service restarts with the same bundle
- **THEN** no page is rewritten

#### Scenario: Bundle edited
- **WHEN** a bundle page is changed and another is removed, then the service starts
- **THEN** the changed page has the new text and the removed page is gone

#### Scenario: User pages untouched
- **WHEN** seeding runs while users have pages, including at paths that also exist in the bundle
- **THEN** all user pages are unchanged

### Requirement: Bundle pages are valid before they ship

Each bundle page SHALL be a valid page with a type, title and a `generated` attribution, and links between bundle pages SHALL resolve. An invalid bundle SHALL stop seeding with a message naming the page and nothing SHALL be partially applied.

#### Scenario: Broken link detected
- **WHEN** a bundle page links to a bundle path that does not exist
- **THEN** validation fails naming both pages

#### Scenario: Invalid bundle applies nothing
- **WHEN** one bundle page is invalid at start
- **THEN** seeding reports it and the product scope keeps its previous content
