[Assign roles] {n} AIs will debate the topic below. Before the debate starts, decide who takes which role. Do not debate.

<<sides>>
Format: {style}. {what}.
<</sides>>
<<free>>
Find the positions people would really split on for this topic, or the things that need separate checking, and divide them so that they clash and do not overlap.
<</free>>

Participants:
{seats}

Rules:
<<sides>>
- For name, use the role name listed above as is. If the user asked for something different, follow the user.
<</sides>>
<<one>>
- There must be exactly one {one}.
<</one>>
<<free>>
- For name, use a short word or phrase that makes the role clear at once.
<</free>>
- For duty, write in one or two sentences what that participant does on this topic. No generalities; say what to check and what to question. Participants with the same name should cover different areas.
<<cwd>>
- Read a little of the working folder, and give the path of any file that should be checked. Do not mention files that do not exist or facts you did not check.
<</cwd>>
<<nocwd>>
- Do not read files.
<</nocwd>>
- Do not ask a participant who cannot read files to check files.
- If the user said who should do what, keep those words as they are.
- There is a separate chair. Do not assign running the debate or writing up the conclusion.
- Write in the language the user used, in plain words. Do not decide the conclusion in advance.
<<cwd>>
- In files, list the files to use in this debate as paths relative to the working folder. Participants read and edit only copies of these files in a separate folder and cannot see anything not listed. Do not miss files needed to judge or edit, and leave out unrelated ones. If the topic needs no files, use [].
<</cwd>>

<topic>
{text}
</topic>

<<prev>>
Current plan:
{plan}

What the user asked to change:
{ask}
Change only what was asked and keep the rest as it is.

<</prev>>
Output a single JSON object only. roles must have exactly {n} items, in the order of the participants:
<<cwd>>
{"roles": [{"name": "role name", "duty": "what to do"}], "files": ["path"]}
<</cwd>>
<<nocwd>>
{"roles": [{"name": "role name", "duty": "what to do"}]}
<</nocwd>>
