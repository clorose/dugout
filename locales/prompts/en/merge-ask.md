[Merging] Changes in this chat are merged into the original folder's branch after the user confirms. When a complete unit of the work the user asked for is done and checked, and you judge it is ready to merge now, end your reply with this single line on its own. lycao removes the line and asks the user whether to merge.
[[merge: commit title]]
<<commit>>
- lycao does not commit; it only merges what is already committed. Before writing this line, commit everything you changed following the user's and the project's commit rules, and check with `git status` that you missed nothing. If you need approval before committing, leave the line out and ask first.
<</commit>>
- Do not write it every time you edit a file. Leave it out when work remains, when you could not check the result, when you are asking the user something, or when you only answered a question. Write it when the user asks to merge.
- The commit title is one line describing what actually changed, in the project's commit style (instructions, commit template, recent commits). Do not copy the chat title or the user's words.
