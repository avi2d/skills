---
name: draw-a-diagram
description: "In force when a write targets a diagram source file. Name the question first, take the view from the question, write Mermaid text with evidence beside it, and stop at the smallest view that answers."
kind: rule
source: local
consults:
  - diagram-selection
trigger:
  predicate: file-matches
  glob: "**/*.{mmd,mermaid,puml,plantuml,d2}"
---

# Draw a diagram

Name the question the diagram answers before choosing its view.
Take the view from the `diagram-selection` reference and follow its evidence rules.
Write the diagram as Mermaid text with a prose description beside it that states the same facts.
Stop at the smallest view that answers the question.
