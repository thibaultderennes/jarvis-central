# Plan: <what is being built>

**Done means:** <the observable result, one or two sentences>

**Branch:** <name, per the project's rules>

## Steps
| # | Files | Change | Depends on | Builder |
|---|---|---|---|---|
| 1 | `path/to/file` | <what changes> | — | sonnet |
| 2 | `path/a`, `path/b` | <what changes> | 1 | haiku |
| 3 | `path/to/test` | <tests to add> | 1 | sonnet |

## Tests and checks
- <tests to add or update>
- <the project's check commands, exactly as they are run>

## Risks and open questions
- <what could break>
- <what needs the user's decision before building>

## Brief for a builder (copy per step)
> **Goal:** <step N, and how it serves "done means">
> **Files to change:** <paths> · **Read for patterns:** <paths>
> **Constraints:** <project rules that apply; branch; no commits, pushes or PRs; no new dependencies>
> **Checks:** run `<commands>` before you report; report a failure, don't hide it.
> **Report:** files changed, commands run and their result, anything undone or uncertain.
