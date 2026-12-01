---
name: diagram-selection
description: "Which view answers the question behind a diagram, how C4 scale and UML alternatives divide the work, and how to write the answer as Mermaid text with evidence beside it. Pull before writing or editing a diagram."
kind: reference
source: local
---

# Diagram selection

Name the question before drawing anything.
A diagram earns its place when one question reads faster as a picture than as prose.
A flow, a sequence, a state change, or a before and after each read faster drawn.
A paragraph that names more than a few relations wants a diagram too.
One diagram answers one question.

## Ask the question first

Write the question in one sentence.
Pick the smallest row of the table below that answers it.
Name the source of every box and every arrow.
Mark each guess in words next to the diagram.
Stop when the question is answered, and draw nothing more.

## Let the question pick the view

Read the question on the left and take the view on the right.

| Question | View |
| --- | --- |
| What contains what at this scale | A C4 view at that scale |
| What steps and branches does a process follow | A flowchart, or a UML activity diagram when control-flow semantics are needed |
| What changes between before and after | Two views of the same kind and scale, with matching element names |
| What calls what in one run | A UML sequence diagram, or a C4 dynamic view at the same scale |
| What states can one thing hold | A UML state machine |
| Where does it run | A C4 deployment view, or a UML deployment diagram for nodes and artifacts |
| What types relate to what | A UML class diagram |

## Hold one C4 level per diagram

C1 context shows people and systems.
C2 container shows the runnable parts inside one system.
C3 component shows the parts inside one container.
Draw the level the question asks about, and no deeper.
One diagram holds one level, and a deeper question gets a second diagram.

## Mark evidence and guesses

Every arrow names the file, the command, or the run that proves it.
A guess carries the word guess next to it, in text and never in color alone.
Never invent a state, a transition, or a call that no source shows.
When the source stays silent, write what is missing instead of filling it in.

## Write Mermaid first

Write every diagram as text, never as a drawing.
GitHub renders Mermaid with no new tooling.
The Excalidraw converter turns Mermaid flowcharts and sequence diagrams into shapes.
Reach for PlantUML only for UML notation that Mermaid cannot carry.
Reach for Structurizr only when many C4 views must share one model.
A clean render proves that the file parses.
Only the named source proves that the meaning holds.

## A container view in Mermaid

Question: which containers serve a shopper in the web store system?
The fictional source file `store-contract.md` contains these clauses, not facts about this repository.

- S1 names a shopper, a person outside the web store system.
- S2 puts a web application, an ordering service, and an order database inside that system.
  The web application runs JavaScript, the service runs Go, and the database runs PostgreSQL.
- S3 says the shopper browses the web application over HTTPS.
- S4 says the web application calls the ordering service over HTTPS.
- S5 says the ordering service reads the order database over SQL.

Each S label below names a clause of `store-contract.md`.
Guess: the service caches orders.
The contract says nothing about a cache, so none is drawn.

```mermaid
flowchart TB
    shopper["Shopper<br/>[Person]<br/>S1"]
    subgraph system["Web store system [Software System] S2"]
        web["Web application<br/>[Container: JavaScript]<br/>S2"]
        ordering["Ordering service<br/>[Container: Go]<br/>S2"]
        store[("Order database<br/>[Container: PostgreSQL]<br/>S2")]
    end
    shopper -->|"Browses [HTTPS] S3"| web
    web -->|"Calls [HTTPS] S4"| ordering
    ordering -->|"Reads [SQL] S5"| store
```

## A sequence diagram in Mermaid

Question: what messages follow one command until the window requests its transcript?
The fictional source file `command-contract.md` contains these clauses.

- C1 names the window, main process, and backend as participants.
- C2 says the window asks the main process to run a command.
- C3 says the main process forwards the command to the backend.
- C4 says the backend returns task ids to the main process.
- C5 says the main process then sends a change notice to the window.
- C6 says the window then asks the backend to load the transcript.

Each C label below names a clause of `command-contract.md`.
Guess: the backend retries a failed command.
No failure behavior is specified, so no retry is drawn.

```mermaid
sequenceDiagram
    participant W as Window [C1]
    participant M as Main process [C1]
    participant B as Backend [C1]
    W->>M: run command [C2]
    M->>B: run command [C3]
    B-->>M: task ids [C4]
    M->>W: changed notice [C5]
    W->>B: load transcript [C6]
```
