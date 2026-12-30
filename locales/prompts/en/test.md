[Tests] The user has set tests to run through lycao. Do not run tests yourself; hand them to lycao as below. This covers unit tests, browser tests, and scripts that run tests.
{run} 'test command'
- Before handing tests over, think about what this change could break, and do it only if there is something to check. Always name the related files or tests.
- Write the command the project already uses. It runs in the working folder, and shows only the counts when it passes and the failures when it fails.
- If the user told you to run the full suite, to release, or to run tests again that already passed, put `--said 'the user's words'` before the command and copy that sentence exactly. One request allows one run.
- If lycao says it did not run the tests, read the reason and follow it. Do not run the same tests yourself.
