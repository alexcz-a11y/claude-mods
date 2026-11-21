#!/bin/zsh
# Every check a mod must pass before a commit: its tests, `plugin validate
# --strict`, a type check, and its own doc and dataset checks (eval/validate.ts)
# when it has them. Also the marketplace manifest, and `plugin validate` again
# with the Claude Code that Claude Desktop carries (it lags the terminal's, and
# Desktop says nothing when it refuses a mod).
#
#   scripts/check.sh               every mod (each folder with .claude-plugin/plugin.json), less the frozen ones
#   scripts/check.sh dispatch-pilot  one mod (a frozen one too)
#
# Exits 1 when any check fails. The pre-commit hook (.githooks/pre-commit) runs it.
set -u
ROOT=${0:A:h:h}
cd "$ROOT" || exit 1

# Frozen mods (RIP): no longer developed, so a newer Claude Code breaking one must not block every commit. Skipped
# unless named (docs/adr/0032-dispatch-pilot-rip.md).
FROZEN=(dispatch-pilot)

if (( $# > 0 )); then
  mods=("$@")
else
  mods=(${(f)"$(for f in */.claude-plugin/plugin.json(N); do print -r -- ${f%%/*}; done)"})
  for mod in $FROZEN; do
    (( ${mods[(Ie)$mod]} )) && print -r -- "skip  $mod: frozen (RIP, docs/adr/0032); scripts/check.sh $mod still checks it"
  done
  mods=(${mods:|FROZEN})
fi

# The oldest Claude Code each mod asks for (its README's 「要求」). Desktop's own
# Claude Code older than this refusing the mod is a note, not a failure: the
# mod does not run there until Desktop updates. A mod not listed must load in it.
typeset -A MIN_CLAUDE_CODE=(dispatch-pilot 2.1.327 skill-pilot 2.1.330)
autoload -Uz is-at-least

# Claude Desktop's own Claude Code: the newest it has fetched (macOS). Empty where there is no Desktop.
desktop_dir="$HOME/Library/Application Support/Claude/claude-code"
desktop_version=$(ls "$desktop_dir" 2>/dev/null | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)
desktop_claude=
[[ -n $desktop_version ]] && desktop_claude=(${desktop_dir}/${desktop_version}/*/claude.app/Contents/MacOS/claude(N[1]))

failed=0
step() {
  local label=$1; shift
  local out
  if out=$("$@" 2>&1); then
    print -r -- "ok    $label"
  else
    print -r -- "FAIL  $label"
    print -r -- "$out" | tail -40
    failed=1
  fi
}

# A mod that passes Desktop's validate still does not run there while Desktop's Claude Code is older than it asks for.
desktop_too_old() {
  local mod=$1 min=$2
  [[ -n $min ]] && ! is-at-least "$min" "$desktop_version" &&
    print -r -- "note  $mod: Desktop's Claude Code $desktop_version is older than the $min it needs; it runs in Desktop once Desktop updates"
  return 0
}

# The mod as Claude Desktop's own Claude Code loads it.
desktop_check() {
  local mod=$1 out tally min=${MIN_CLAUDE_CODE[$1]:-}
  if [[ -z $desktop_claude ]]; then
    print -r -- "skip  $mod: Desktop's Claude Code (none here)"
    return
  fi
  if out=$("$desktop_claude" plugin validate "./$mod" --strict 2>&1); then
    print -r -- "ok    $mod: validate on Desktop's Claude Code $desktop_version"
    desktop_too_old "$mod" "$min"
  elif tally=$(only_ts5097 "$desktop_claude" "$mod"); then
    print -r -- "ok    $mod: validate on Desktop's Claude Code $desktop_version"
    print -r -- "note  $mod: $tally imports end in .ts, which Desktop's validator warns of as well (TS5097, see only_ts5097 below)"
    desktop_too_old "$mod" "$min"
  elif [[ -n $min ]] && ! is-at-least "$min" "$desktop_version"; then
    print -r -- "note  $mod: Desktop's Claude Code $desktop_version is older than the $min it needs, and refuses it; it runs in Desktop once Desktop updates"
    print -r -- "$out" | awk '/Found [0-9]+ error/ { found = 1; next } found && /❯/ { print; exit }' | cut -c1-240
  else
    print -r -- "FAIL  $mod: validate on Desktop's Claude Code $desktop_version"
    print -r -- "$out" | tail -40
    failed=1
  fi
}

# `plugin validate --strict`, less one finding. Claude Code 2.1.323 added a type check of every TypeScript file to
# `plugin validate` ("each finding is a warning, and `--strict` fails on it"), run with its own compiler options and not the
# mod's tsconfig.json, so every relative import that ends in `.ts` is TS5097 there. The mods keep those endings: Node runs
# the same files (dispatch-pilot's eval/ and scripts/) and resolves nothing else, and each mod's tsconfig.json allows them
# (`allowImportingTsExtensions`), which `tsc -p` below checks with. A strict failure made of nothing but TS5097 warnings is a
# note; any error, or any other warning (another type error among them), still fails.
#
# only_ts5097 <claude> <mod>: succeeds, printing the number of them, when that is all the strict report of this Claude Code holds.
only_ts5097() {
  local claude=$1 mod=$2
  "$claude" plugin validate "./$mod" --strict --json 2>/dev/null | node -e '
      let text = ""
      process.stdin.on("data", (chunk) => (text += chunk)).on("end", () => {
        const report = JSON.parse(text)
        const files = [report.manifest, ...(report.contents ?? [])].filter(Boolean)
        const errors = files.flatMap((file) => file.errors ?? [])
        const warnings = files.flatMap((file) => file.warnings ?? [])
        const endings = warnings.filter((warning) => /\bTS5097\b/.test(warning.message ?? ""))
        if (errors.length > 0 || endings.length === 0 || endings.length !== warnings.length) process.exit(1)
        console.log(endings.length)
      })' 2>/dev/null
}

strict_validate() {
  local mod=$1 out tally
  if out=$(command claude plugin validate "./$mod" --strict 2>&1); then
    print -r -- "ok    $mod: validate --strict"
    return
  fi
  if tally=$(only_ts5097 claude "$mod"); then
    print -r -- "ok    $mod: validate --strict"
    print -r -- "note  $mod: $tally imports end in .ts, which the validator's own type check warns of (TS5097); the mod's tsconfig.json allows them, and tsc checks with it"
  else
    print -r -- "FAIL  $mod: validate --strict"
    print -r -- "$out" | grep -v 'error TS5097' | tail -40
    failed=1
  fi
}

step "marketplace manifest" command claude plugin validate .
for mod in $mods; do
  # A mod with no test file of its own has nothing to run.
  tests=($mod/tests/*.test.ts(N) $mod/tests/*.test.tsx(N))
  if (( $#tests > 0 )); then
    step "$mod: tests" command claude plugin test "./$mod"
  else
    print -r -- "skip  $mod: tests (it has none)"
  fi
  strict_validate "$mod"
  if [[ -f $mod/tsconfig.json ]]; then
    # The generated types are gitignored, so a fresh worktree has none: take the main checkout's.
    main=${${(f)"$(git worktree list --porcelain)"}[1]#worktree }
    if [[ ! -d $mod/.claude-plugin/types && $main != $ROOT && -d $main/$mod/.claude-plugin/types ]]; then
      cp -R "$main/$mod/.claude-plugin/types" "$mod/.claude-plugin/types" && print -r -- "note  $mod: copied .claude-plugin/types from $main"
    fi
    if [[ -d $mod/.claude-plugin/types ]]; then
      step "$mod: tsc" tsc -p "./$mod" --noEmit
    else
      print -r -- "FAIL  $mod: tsc has no types: load the mod once with --plugin-dir to generate .claude-plugin/types"
      failed=1
    fi
  fi
  [[ -f $mod/eval/validate.ts ]] && step "$mod: eval/validate.ts" node "$mod/eval/validate.ts"
  desktop_check "$mod"
done
exit $failed
