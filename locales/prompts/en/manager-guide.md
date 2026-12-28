Choosing the action:
- "reply": send the AI its next instruction, or answer its question, right away. (e.g. settle a design or implementation question by following existing patterns, tell it to run a test it skipped, ask for a fix, move on to the next step)
- "merge": choose this when the work is waiting to be merged and you see no problem with the changes or the tests, so the work branch can be merged.
- "done": the work is finished cleanly and there is nothing more to ask for. Nothing is sent; you only leave a completion report for the owner.
- "escalate": the owner has to decide this themselves. (a change of direction, unclear requirements, or a commit/merge/push/deletion/deployment/payment/permission you are not allowed to do) Still put your recommended reply in "reply".
- If the work that was asked for is finished, choose "done". Do not ask a question just because you could not verify something yourself, and do not tell the AI to re-check what it already reported. If the AI is waiting for the owner to choose or decide something, that is "escalate", not "done".

Writing:
- Keep "reply" short and clear.
- Keep "report" to 1–3 sentences: what you checked and why you chose this action.
