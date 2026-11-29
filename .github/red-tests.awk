# Turns a test log into ANNOTATIONS — with the reason, not only the name. Through the API
# only annotations are readable, not the job log; a name alone says that a test was red,
# not why. Everything between the `not ok` line and `stack:` is the reason; the stack
# stays out (long, and `location` already names the spot). Both reporter forms occur:
# TAP `not ok …` and spec `✖ name`, whose heading `✖ failing tests:` is skipped.
# A file of its own so it is testable: test/ci-rote-tests.test.js feeds it real logs.

function esc(s) { gsub(/%/, "%25", s); gsub(/\r/, "%0D", s); return s }

function flush() {
  if (title == "") return
  # Above the cap only counting: GitHub shows at most ten annotations per job and step;
  # the tenth is the summary message below.
  if (counted >= MAX) { suppressed++; title = ""; return }
  printf "::error title=Roter Test::%s\n", message
  counted++
  title = ""
}

BEGIN {
  MAX = 9
  # GitHub truncates a too long annotation without a hint; truncate here and say so.
  CHARS = 900
  counted = 0; suppressed = 0; title = ""; collecting = 0
}

/^(not ok|✖ )/ {
  flush()
  z = $0
  sub(/^not ok [0-9]+ - /, "", z)   # TAP with number
  sub(/^not ok /, "", z)            # TAP without
  sub(/^✖ /, "", z)                 # spec
  if (z == "failing tests:") { title = ""; collecting = 0; next }
  title = z; message = esc(z); collecting = 1
  next
}

{
  if (title == "" || !collecting) next
  if ($0 ~ /^[[:space:]]*stack:/) { collecting = 0; next }
  if (length(message) >= CHARS) {
    message = message "%0A… (truncated here — complete in the summary of the step)"
    collecting = 0
    next
  }
  message = message "%0A" esc($0)
}

END {
  flush()
  if (suppressed > 0)
    printf "::error title=Weitere rote Tests::%d more red tests. GitHub shows at most ten annotations per job and step; the complete list is in the summary of this step.\n", suppressed
}
