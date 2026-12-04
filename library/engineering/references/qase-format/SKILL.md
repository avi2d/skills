---
name: qase-format
description: "How a project that reports to Qase writes test cases and publishes automated step results: numbered steps, one framed screenshot and a technical comment per step, and a step table whose Observed column holds only the checked text. Pull before writing a Qase case or the code that publishes results to Qase."
kind: reference
source: local
---
# Qase format

This page holds how a project that reports to Qase writes its test cases and publishes automated step results.

## Test cases

Keep test cases only in Qase, with numbered steps that each hold an action and an expected result.
Keep source code links and file links out of case descriptions.
Keep machine names, hosts, people, tokens, and other private information out of Qase.

## Step results

Publish each automated step result in this order:

1. One screenshot of the step, with each checked element outlined by a frame.
1. Under the screenshot, a technical comment that names the action, the locator, the checked properties, and the values seen.
1. A video, only where the step needs one to show what happened.
1. The step table.

## The step table

The step table has these columns, in this order:

| Element | Visible | Expected | Observed | Locator | Position and size | Result |
| --- | --- | --- | --- | --- | --- | --- |

Put only the short text the step checked on the matched element in Observed.
Attach a read of the full screen as a file instead of putting it in the table.
