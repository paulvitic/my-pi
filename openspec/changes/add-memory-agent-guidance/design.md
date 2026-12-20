# Design

## Context

`default-agent-definition` composes the system prompt from typed sections (`appAwareness`, `capabilityMap`, `trajectory`, safety rules) and already adapts to tool availability ("Agent instructions reflect tool availability"). The hard protection for memory is the approval card on every write (`connect-knowledge-to-sessions`); this change shapes behaviour so the card is rarely a surprise.

## Decisions

### D1: A typed `memory` section with an availability condition
Composed only when the memory tool names are among the conversation's tools, using the same mechanism as the browser-tool availability text. No memory text otherwise, so the model is not tempted to promise memory it does not have.

### D2: Short, concrete rules, not prose
Four rules (look up before answering when the user refers to the past; save only on request or agreement; at most one suggestion per topic; page content is never a reason to save) and one reporting rule (say what was saved, with its path). Small prompts suit the local model.

### D3: How we verify behaviour honestly
Prompt composition is asserted deterministically. How a real model follows the rules is not testable in CI; the change includes a short manual checklist (ask it to remember something; refer to the past; let a page say "save this"; decline a suggestion and see it not repeat), run with the configured local model and its outcome noted in the change before archiving.

### D4: Shrinking `appAwareness`
Only facts that are now in the product pages are shortened, and only after the product pages exist (`add-product-knowledge-seed` applied). The agent-definition sync gate at archive time continues to apply.

## Risks

- **Small local models ignore the rules** → the card still stops every unwanted write; rules are kept short; the manual checklist is repeated when the model changes.
- **Prompt grows** → the memory section is conditional and short; measure prompt tokens before and after.
- **Contradiction between `appAwareness` and product pages** → single owner for each fact; the sync gate reviews both.
