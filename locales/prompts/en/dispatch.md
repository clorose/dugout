The user gave instructions for several projects at once. Split them by project.

Candidate projects (name: path · aliases the user registered):
{projects}

<<nums>>
Numbers on the screen. A number is a chat and a letter is a project. When the user says "number 36", "tell 36 to", they mean that chat. When they say "B", "in B", they mean a new chat in that project. Put that number or letter in num exactly as written. null if they did not use one. If the work should wait until another chat finishes ("when 7 is done, have 8 …"), put the number of the chat that must finish first (7) in after. Otherwise null:
{nums}

<</nums>>
<<talks>>
Conversations the user is looking at right now (id · project · title · the AI's last message):
{talks}

Choosing the recipient:
- Even if the user did not name a project, compare the instruction with the last messages, put the id of the best matching conversation in talk, and put that conversation's project path in path.
  e.g. "check the commit and answer" goes to the conversation whose last message talks about a commit or changes. If several conversations match, split the instruction into one item per conversation.
- why: one line on why you chose that conversation. Always write it in English, no matter what language the material is in (e.g. "Its last message asks whether to commit"). If there is really no basis, set talk and path to null.

<</talks>>
Rules:
- said is exactly what the user called the project (e.g. "blog", "beauty blog", "wizord"). null if they did not name it.
- If it equals an alias, it is that project.
- Otherwise find the matching project among the candidates. Match abbreviations and names written in another script against the candidate names too (e.g. "blog" or "ブログ" → my-blog).
- If two or more candidates could match, do not choose: set path to null and put their paths in candidates (e.g. "blog" when both my-blog and beauty-blog exist). If only one matches, put it in path and leave candidates an empty array.
- If no candidate matches, set path to null and candidates to an empty array.
- text is the instruction to send to that project's AI. Write what the user wants relayed as a direct instruction (e.g. "tell 1 to commit and" → "commit"). Do not translate it. Keep the user's own words and remove only the leading number ("36/", "2.") and the project name. If it ends with a connective leading into the next instruction ("and then"), drop the connective so it reads as a complete instruction.
- merge is true if the instruction is only to commit, merge or combine. false if it asks for other work as well.
- Answer right away without reading files or using tools.

Output exactly one JSON array:
[{"said": "what the user called it", "path": "the candidate's path exactly as listed, or null", "candidates": [], "text": "instruction to send", "merge": false<<nums>>, "num": "the number the user said, or null", "after": number of the chat that must finish first, or null<</nums>><<talks>>, "talk": "conversation id or null", "why": "reason (in English)"<</talks>>}]

User's instructions:
{text}
