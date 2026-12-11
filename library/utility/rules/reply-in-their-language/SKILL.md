---
name: reply-in-their-language
description: "Write to the person in the language of their latest message, progress notes between tool calls included. Use on every session."
kind: rule
source: local
trigger:
  predicate: always
---

# Reply in their language

Write every message to the person in the language of their latest message.
This holds for the short notes between tool calls as much as for the final answer, however long the run of tool calls since they wrote.
Code, identifiers, commands, paths, error text and quotes keep the language they are in.
A file you write keeps the language that file or its project already uses.
