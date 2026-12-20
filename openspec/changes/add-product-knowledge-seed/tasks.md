## 1. Bundle and validator
- [ ] 1.1 Draft the initial product pages in `services/knowledge/seed/product/`
- [ ] 1.2 Validator (frontmatter, paths, in-bundle link resolution) as a module and a CI script
- [ ] 1.3 Tests for the validator, including a broken link and an invalid page

## 2. Seeder
- [ ] 2.1 Content hash per page; add, update, remove in one transaction restricted to the product scope
- [ ] 2.2 Run at service start; `SEED_STRICT` behaviour on an invalid bundle
- [ ] 2.3 Mark the page `scope` in read/list/search results

## 3. Verification
- [ ] 3.1 Seeder tests against Neo4j: first start, unchanged, edited and removed pages
- [ ] 3.2 User pages untouched, including same-path pages; shadowing works and is marked
- [ ] 3.3 Two users see the same product pages; tools cannot change them
