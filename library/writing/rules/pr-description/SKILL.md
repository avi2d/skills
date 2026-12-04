---
name: pr-description
description: "The fixed blocks and evidence for every pull request description."
kind: rule
source: local
trigger:
  predicate: always
---

# PR description

Write these Markdown level-two headings exactly, in this order, in every PR description.

## Why

Explain why the change is needed.

## What changed

Describe the changes.

## Before and After

For every visible change, provide a before and after screenshot pair for each changed screen.
Describe each pair in two or three lines.
If there is no visible change, say so.

## How it was checked

Name the checks and link to CI and test runs when available.

## What is out of scope or left

Name what the PR does not cover and what remains.
If nothing remains, say so.
