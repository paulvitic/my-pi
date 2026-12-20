# Spec Delta

## Purpose

Reports, without using a model, the mechanical problems in a user's memory so that cleaning it up can start from facts rather than from re-reading every page.

## ADDED Requirements

### Requirement: A read-only lint tool reports findings for the caller's pages

The service SHALL offer `kb_lint`, which examines only the calling user's pages and changes nothing. It SHALL return findings with kind, page path, a plain-language detail and a severity, plus a count per kind. It SHALL accept no user, scope or query parameter.

#### Scenario: Clean memory
- **WHEN** a user whose pages have no problems calls `kb_lint`
- **THEN** it returns no findings and zero counts

#### Scenario: Read-only
- **WHEN** `kb_lint` runs
- **THEN** no page is created, changed, deprecated or deleted

### Requirement: Broken, deprecated and stale references are reported

`kb_lint` SHALL report: a link to a page that does not exist (`broken_link`); an active page linking to a deprecated page (`deprecated_link`); a page whose `stale_after` has passed (`stale`); a page unchanged for the aging threshold (default 365 days) that has no `stale_after` (`aging`).

#### Scenario: Broken link
- **WHEN** a page links to a missing path
- **THEN** a `broken_link` finding names the page and the missing target

#### Scenario: Stale page
- **WHEN** a page's `stale_after` is in the past
- **THEN** a `stale` finding names the page and the date

#### Scenario: Aging page without a date
- **WHEN** a page has no `stale_after` and has not changed for over the threshold
- **THEN** an `aging` finding names the page and its last change

### Requirement: Duplicates and isolated pages are reported

`kb_lint` SHALL report two or more pages with the same title ignoring case (`duplicate_title`), and pages with no links in or out (`isolated`, informational severity).

#### Scenario: Duplicate titles
- **WHEN** two pages are titled "Food preferences" and "food preferences"
- **THEN** one `duplicate_title` finding lists both paths

### Requirement: The report is bounded and isolated

The report SHALL contain at most 100 findings (configurable), ordered by severity then path, and SHALL say when it was truncated. Findings SHALL only ever concern the caller's own pages.

#### Scenario: Truncation
- **WHEN** a memory has more findings than the cap
- **THEN** the report has the capped number, marks `truncated`, and still reports each kind's total count

#### Scenario: Other users' pages never reported
- **WHEN** user A has problems in their pages and user B calls `kb_lint`
- **THEN** B's report contains nothing from A
