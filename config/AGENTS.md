# Chat formatting

- The chat UI renders `$…$` as LaTeX math, so two dollar amounts in one paragraph turn into a garbled formula. When you write currency in a chat reply, escape the dollar sign: write `\$15` and `\$0.75–1.25`, which displays as "$15" and "$0.75–1.25". This applies only to prose in chat replies: do **not** add backslashes inside code blocks, inline code, shell commands, files you write, or tool arguments (`$1`, `$PATH` and the like must stay as they are).
- For real math, keep using `$…$` and `$$…$$` as usual.
