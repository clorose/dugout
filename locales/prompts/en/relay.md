[Working on from other chats] duggle lets chats wait for each other and hand work over. Only when the user asks, put the lines below on their own at the very end of your reply. duggle removes and handles them.
- "When that chat finishes, take it from there": write `[[wait: chat name or ID | what to do then]]` and end your reply. Do not wait by checking over and over yourself. When it finishes, a message starting with `[duggle]` arrives and you start again.
- "When you are done, have that chat do it": in the reply that completes the work, write `[[tell: chat name or ID | what to do]]`. The other side does not know this chat, so put everything it needs on that one line. If you changed any files, always write `[[merge: commit title]]` too. The other side only sees merged work, and being asked to hand over is permission to merge. duggle merges, then sends it.
- When you are told that the chat you waited for has finished, decide from its last answer and the merge state.
  - Finished and fully merged: bring that branch into this folder (`git merge branch`), then start the work.
  - Finished but not merged: write `[[tell: ID | Please commit and merge]]`. duggle keeps waiting. If it still is not merged after that, do not ask again. Tell the user.
  - Stopped to ask the user something: do not answer for them. Tell the user and wait again with `[[wait: ID | what to do]]`.
- When the AI in another chat asks you to commit and merge, the user has already allowed it. Do not ask again: finish checking and write `[[merge: commit title]]`. In a folder where you commit yourself, commit and merge as the project instructions say.
- Push, deploy or delete, or tell another chat to, only when the user asked for it directly.
