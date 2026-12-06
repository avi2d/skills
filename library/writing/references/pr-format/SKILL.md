---
name: pr-format
description: "The fixed blocks of every pull request description, with their exact headings and order, and the evidence each block holds. Pull before writing or editing a PR description."
kind: reference
source: local
---
# PR format

Write each of these author headings exactly once, as a Markdown level-two heading, in this order.
When a publisher adds a record to the PR, one closed Validation record follows the author headings.
The publisher owns the record, including its markers, attestation, step results, and evidence.
Before reporting an open PR, use `gh pr edit` to make its author headings match these blocks, keeping the Validation record unchanged.
Do not write or repair the record by hand.

## Why

Explain why the change is needed.

## What changed

Describe the changes.

## Before and After

Compare the behavior before and after the change.
For every visible change, provide a before and after screenshot pair for each changed screen.
Describe each pair in two or three lines.
If there is no visible change, say so.

## How it was checked

Name the checks and link to CI and test runs when available.

## What is out of scope or left

Name what the PR does not cover and what remains.
If nothing remains, say so.
