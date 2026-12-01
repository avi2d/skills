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

The text states the same facts as the picture.
A shopper uses a web store.
The web store calls an ordering service.
The service reads an order store.

```mermaid
flowchart TB
    shopper[Shopper]
    web[Web store]
    ordering[Ordering service]
    store[Order store]
    shopper --> web
    web --> ordering
    ordering --> store
```

## A sequence diagram in Mermaid

The text states the same facts as the picture.
The window asks the main process to run a command.
The main process forwards the command to the backend.
The backend answers with task ids.
The main process passes a change notice to the window.
The window then loads the transcript from the backend.

```mermaid
sequenceDiagram
    participant W as Window
    participant M as Main process
    participant B as Backend
    W->>M: run command
    M->>B: run command
    B-->>M: task ids
    M-->>W: changed notice
    W->>B: load transcript
```
