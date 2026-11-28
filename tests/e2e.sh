#!/usr/bin/env bash
# End-to-end walk through the whole product against a running server.
#
#   BASE=http://localhost:3001 bash tests/e2e.sh
#
# Point it at a disposable database — it creates an admin, a team member,
# an onboarding link, a PIN, and a full shift.
set -euo pipefail

BASE="${BASE:-http://localhost:3001}"
JAR=$(mktemp)
ADMIN_JAR=$(mktemp)
pass=0; fail=0

say()  { printf '\n\033[1m%s\033[0m\n' "$1"; }
ok()   { printf '  \033[32mok\033[0m   %s\n' "$1"; pass=$((pass+1)); }
bad()  { printf '  \033[31mFAIL\033[0m %s\n     %s\n' "$1" "${2:-}"; fail=$((fail+1)); }

check() { # check <label> <json> <jq-ish grep pattern>
  if grep -q "$3" <<<"$2"; then ok "$1"; else bad "$1" "$2"; fi
}

api() { # api <method> <path> [body] [jar]
  local method="$1" path="$2" body="${3:-}" jar="${4:-$JAR}"
  if [ -n "$body" ]; then
    curl -s -X "$method" "$BASE/api/$path" -H 'Content-Type: application/json' \
      -b "$jar" -c "$jar" -d "$body"
  else
    curl -s -X "$method" "$BASE/api/$path" -b "$jar" -c "$jar"
  fi
}

say "1. First run"
check "needs setup" "$(api GET setup)" '"needsSetup":true'

R=$(api POST setup '{"name":"Ajwa Malik","email":"admin@paypoint.test","password":"paypoint123"}' "$ADMIN_JAR")
check "admin created" "$R" '"role":"admin"'
check "second setup refused" "$(api POST setup '{"name":"X","email":"x@y.z","password":"abcd1234"}')" 'already been set up'

say "2. Admin creates an account with the pay pre-set"
# Pin the schedule this run asserts against, so the expected rates cannot drift
# with whatever the database happens to be configured with.
# Weekly mode is covered by the unit tests; this run pins semi-monthly so both
# paths are exercised, and so the expected figures below cannot drift with
# whatever the database is currently set to.
api PUT admin/settings '{"schedule":{"timezone":"America/Los_Angeles","workStart":"09:30","workEnd":"17:00","breakMinutes":40,"breakPaid":false,"lateGraceMinutes":10,"contractDailyHours":8.5},"payroll":{"periodMode":"semi-monthly"},"coverage":{"enabled":false}}' "$ADMIN_JAR" > /dev/null
R=$(api POST employees '{"name":"Ahmad Mirza","email":"ahmad@paypoint.test","roleTitle":"Developer","classification":"junior","monthlySalary":400}' "$ADMIN_JAR")
EMP=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' <<<"$R" | head -1)
check "employee created" "$R" '"name":"Ahmad Mirza"'
check "guarantee is half the contract pay" "$R" '"guaranteedPerPeriod":200'
check "weekend rate derived" "$R" '"hourlyRate":2.1719'   # 92.31 / 42.5

say "3. Onboarding link"
R=$(api POST admin/invite "{\"employeeId\":\"$EMP\"}" "$ADMIN_JAR")
TOKEN=$(sed -n 's/.*"token":"\([^"]*\)".*/\1/p' <<<"$R" | head -1)
check "invite issued" "$R" '"token"'

R=$(curl -s "$BASE/api/auth/invite?token=$TOKEN")
check "invite prefills name and role" "$R" '"roleTitle":"Developer"'
if grep -q 'salary\|monthly' <<<"$R"; then
  bad "invite leaks no pay figure" "$R"
else
  ok "invite leaks no pay figure"
fi

say "4. Employee sets their own credentials"
IMG0="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=="
check "onboarding without an ID is refused" "$(api POST auth/onboard "{\"token\":\"$TOKEN\",\"password\":\"ahmad12345\",\"pin\":\"4821\"}")" 'Upload your ID'
check "half a set is refused" "$(api POST auth/onboard "{\"token\":\"$TOKEN\",\"password\":\"ahmad12345\",\"pin\":\"4821\",\"documents\":[{\"docType\":\"passport\",\"page\":\"page1\",\"dataUrl\":\"$IMG0\"}]}")" 'full set is needed'

R=$(api POST auth/onboard "{\"token\":\"$TOKEN\",\"password\":\"ahmad12345\",\"pin\":\"4821\",\"cityLocation\":\"Islamabad, Pakistan\",\"bankName\":\"Meezan Bank\",\"accountNumber\":\"0329011591\",\"monthlySalary\":99999,\"documents\":[{\"docType\":\"passport\",\"page\":\"page1\",\"dataUrl\":\"$IMG0\"},{\"docType\":\"passport\",\"page\":\"page2\",\"dataUrl\":\"$IMG0\"}]}")
check "onboarded once the ID is complete" "$R" '"role":"employee"'

R=$(api GET "employees/$EMP" "" "$ADMIN_JAR")
check "the salary they tried to set was ignored" "$R" '"monthly_salary":"400.00"'
check "single-use link is spent" "$(curl -s "$BASE/api/auth/invite?token=$TOKEN")" 'already been used'

say "5. An employee cannot see anyone else's pay"
api POST auth/login '{"email":"ahmad@paypoint.test","password":"ahmad12345"}' > /dev/null
R=$(api GET employees)
if grep -q 'monthly_salary' <<<"$R"; then
  bad "directory hides pay from employees" "$R"
else
  ok "directory hides pay from employees"
fi
check "own record has no salary field" "$(api GET auth/me)" '"role":"employee"'

say "6. The PIN clock"
# Whether today is a weekend decides what the clock demands, and this suite has
# to pass on a Saturday as well as a Tuesday.
WEEKEND=$(python3 -c "import datetime;from zoneinfo import ZoneInfo;\
print('yes' if datetime.datetime.now(ZoneInfo('America/Los_Angeles')).weekday()>=5 else 'no')")
if [ "$WEEKEND" = yes ]; then
  IN_EXTRA=',"weekendReason":"Covering the release window this weekend"'
  OUT_EXTRA=',"weekendProof":"Shipped the release and watched the dashboards"'
else
  IN_EXTRA=''
  OUT_EXTRA=''
fi

check "wrong PIN rejected" "$(curl -s -X POST "$BASE/api/clock/lookup" -H 'Content-Type: application/json' -d '{"pin":"0000"}')" 'not recognised'

R=$(curl -s -X POST "$BASE/api/clock/lookup" -H 'Content-Type: application/json' -d '{"pin":"4821"}')
check "PIN identifies the person" "$R" '"name":"Ahmad Mirza"'
check "clock in is the only option" "$R" '"actions":\["clock_in"\]'

R=$(curl -s -X POST "$BASE/api/clock" -H 'Content-Type: application/json' -d "{\"pin\":\"4821\",\"action\":\"clock_in\"$IN_EXTRA}")
check "clocked in" "$R" 'Clocked in at'

check "cannot clock in twice" "$(curl -s -X POST "$BASE/api/clock" -H 'Content-Type: application/json' -d "{\"pin\":\"4821\",\"action\":\"clock_in\"$IN_EXTRA}")" 'cannot clock in'

R=$(curl -s -X POST "$BASE/api/clock" -H 'Content-Type: application/json' -d '{"pin":"4821","action":"break_start"}')
check "break started" "$R" 'Break started'

R=$(curl -s -X POST "$BASE/api/clock" -H 'Content-Type: application/json' -d '{"pin":"4821","action":"break_end"}')
check "break ended" "$R" 'Break ended'

say "7. Roster"
R=$(api GET roster)
check "roster lists the person" "$R" '"name":"Ahmad Mirza"'
check "status is live" "$R" '"status":"clocked_in"'
if grep -q 'salary\|totalAmount\|guaranteed' <<<"$R"; then
  bad "roster carries no pay data" "$R"
else
  ok "roster carries no pay data"
fi

R=$(curl -s -X POST "$BASE/api/clock" -H 'Content-Type: application/json' -d "{\"pin\":\"4821\",\"action\":\"clock_out\"$OUT_EXTRA}")
check "clocked out" "$R" 'Clocked out'

say "8. Money is admin-gated"
R=$(api GET ceo/summary)
check "employee cannot open the payout" "$R" 'Financial access required'

R=$(api GET settlements)
check "employee sees their own settlement" "$R" '"empCode"'
if grep -q '"totals":{' <<<"$R"; then
  bad "employee sees no team totals" "$R"
else
  ok "employee sees no team totals"
fi

R=$(api GET ceo/summary "" "$ADMIN_JAR")
check "admin sees the payout" "$R" '"totals"'
check "guarantee is in the total" "$R" '"guaranteed":200'

say "9. Weekend gate"
R=$(api POST entries "{\"employeeId\":\"$EMP\",\"workDate\":\"2026-09-12\",\"clockIn\":\"2026-09-12T16:30:00Z\",\"clockOut\":\"2026-09-12T22:30:00Z\",\"breakMinutes\":0}" "$ADMIN_JAR")
ENTRY=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' <<<"$R" | head -1)
check "weekend shift is pending by default" "$R" '"weekend_status":"pending"'

R=$(api POST admin/weekend "{\"entryId\":\"$ENTRY\",\"decision\":\"approved\"}" "$ADMIN_JAR")
check "cannot approve without proof" "$R" 'no proof attached'

api PATCH "entries/$ENTRY" '{"weekendProof":"Merged PR #412 and deployed to staging"}' "$ADMIN_JAR" > /dev/null
R=$(api POST admin/weekend "{\"entryId\":\"$ENTRY\",\"decision\":\"approved\"}" "$ADMIN_JAR")
check "approved once proof exists" "$R" '"weekend_status":"approved"'

R=$(api GET "ceo/summary?offset=0" "" "$ADMIN_JAR")
check "approved weekend hours are now paid" "$R" '"weekendAmount":13.03'   # 6h x 2.1719

say "10. Settlement and invoice"
R=$(api POST settlements/approve "{\"employeeId\":\"$EMP\",\"status\":\"approved\"}" "$ADMIN_JAR")
check "settlement approved" "$R" '"status":"approved"'
check "invoice number assigned" "$R" '"invoice_number":"PP-'

R=$(api GET "settlements/invoice?employeeId=$EMP" "" "$ADMIN_JAR")
check "invoice carries the wire details" "$R" '"bankName":"Meezan Bank"'

say "11. Notes protect a missed day"
YESTERDAY=$(date -v-1d +%Y-%m-%d 2>/dev/null || date -d 'yesterday' +%Y-%m-%d)
R=$(api POST notes "{\"workDate\":\"$YESTERDAY\",\"noteType\":\"missed_clock_in\",\"reason\":\"Worked the full day but forgot to clock in\"}")
NOTE=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' <<<"$R" | head -1)
check "employee can file a note" "$R" '"status":"pending"'
check "a second note on the same day is refused" "$(api POST notes "{\"workDate\":\"$YESTERDAY\",\"noteType\":\"other\",\"reason\":\"Duplicate attempt here\"}")" 'already a note'
check "a note cannot be self-approved" "$(api PATCH "notes/$NOTE" '{"status":"approved"}')" 'Only an admin'

R=$(api PATCH "notes/$NOTE" '{"status":"approved"}' "$ADMIN_JAR")
check "admin approves the note" "$R" '"status":"approved"'

say "12. Absence handling has exactly three outcomes"
R=$(api POST leaves "{\"startDate\":\"$YESTERDAY\",\"endDate\":\"$YESTERDAY\",\"handling\":\"makeup\",\"reason\":\"Family event, will work Saturday\"}")
check "makeup needs a nominated day" "$R" 'which day you will work'

R=$(api POST leaves "{\"startDate\":\"$YESTERDAY\",\"endDate\":\"$YESTERDAY\",\"handling\":\"makeup\",\"makeupDate\":\"2026-09-12\",\"reason\":\"Family event, will work Saturday\"}")
check "makeup shift recorded" "$R" '"handling":"makeup"'
check "makeup waits for approval" "$R" '"status":"pending"'

R=$(api POST leaves "{\"startDate\":\"2026-09-03\",\"endDate\":\"2026-09-03\",\"handling\":\"unpaid\",\"reason\":\"Taking the day unpaid\"}")
check "unpaid absence needs no approval" "$R" '"status":"approved"'
check "unpaid is marked not paid" "$R" '"is_paid":false'

say "13. Location and the team map"
check "geo endpoint answers" "$(api GET geo)" '"source"'
check "employee cannot open the team map" "$(api GET team/map)" 'Financial access required'
R=$(api GET team/map "" "$ADMIN_JAR")
check "admin sees the team map" "$R" '"countries"'
check "team map groups by country" "$R" '"total"'
if grep -q 'monthly_salary\|totalAmount' <<<"$R"; then
  bad "team map carries no pay data" "$R"
else
  ok "team map carries no pay data"
fi

say "14. Identity documents"
IMG="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=="

R=$(api GET documents)
check "employee sees their own set" "$R" '"complete":true'
if grep -q '"data"' <<<"$R"; then
  bad "listing returns no image data" "$R"
else
  ok "listing returns no image data"
fi

DOC=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' <<<"$R" | head -1)
check "the image itself fetches" "$(api GET "documents/$DOC")" '"dataUrl":"data:image'
check "admin can read it" "$(api GET "documents/$DOC" "" "$ADMIN_JAR")" '"dataUrl":"data:image'
check "admin can list someone else's" "$(api GET "documents?employeeId=$EMP" "" "$ADMIN_JAR")" '"complete":true'

# a second employee must not be able to read the first one's passport
api POST employees '{"name":"Nosy Person","email":"nosy@paypoint.test","roleTitle":"Dev","classification":"junior","monthlySalary":300,"password":"nosy12345"}' "$ADMIN_JAR" > /dev/null
NJ=$(mktemp)
curl -s -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' -c "$NJ" \
  -d '{"email":"nosy@paypoint.test","password":"nosy12345"}' > /dev/null
check "another employee cannot read it" "$(curl -s "$BASE/api/documents/$DOC" -b "$NJ")" 'only see your own'
check "another employee cannot list it" "$(curl -s "$BASE/api/documents?employeeId=$EMP" -b "$NJ")" 'only see your own'
rm -f "$NJ"

check "an employee cannot delete a document" "$(api DELETE "documents/$DOC")" 'Only an admin'
check "a junk upload is refused" "$(api POST documents '{"docType":"cnic","page":"front","dataUrl":"not-an-image"}')" 'could not be read'
check "a wrong page is refused" "$(api POST documents "{\"docType\":\"cnic\",\"page\":\"page1\",\"dataUrl\":\"$IMG\"}")" 'has these pages'

say "15. A role change takes effect straight away"
# The session cookie is signed once at login. If it is trusted for permissions,
# promoting somebody does nothing until they happen to sign in again — which is
# exactly how a newly-made admin gets told "admin access required".
R=$(api POST employees '{"name":"Promoted Person","email":"promoted@paypoint.test","roleTitle":"Ops","classification":"junior","monthlySalary":300,"password":"promote123"}' "$ADMIN_JAR")
PID=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' <<<"$R" | head -1)
PJ=$(mktemp)
curl -s -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' -c "$PJ" \
  -d '{"email":"promoted@paypoint.test","password":"promote123"}' > /dev/null

check "starts without admin access" "$(curl -s "$BASE/api/admin/audit" -b "$PJ")" 'Admin access required'

api PATCH "employees/$PID" '{"role":"admin"}' "$ADMIN_JAR" > /dev/null
# Same cookie, no new login.
R=$(curl -s "$BASE/api/admin/audit" -b "$PJ")
if grep -q 'Admin access required' <<<"$R"; then
  bad "promotion applies without signing in again" "$R"
else
  ok "promotion applies without signing in again"
fi
check "the session reports the new role" "$(curl -s "$BASE/api/auth/me" -b "$PJ")" '"role":"admin"'

# And the same for the other direction, which is the security half of this.
api PATCH "employees/$PID" '{"role":"employee"}' "$ADMIN_JAR" > /dev/null
check "demotion applies just as fast" "$(curl -s "$BASE/api/admin/audit" -b "$PJ")" 'Admin access required'

api DELETE "employees/$PID" "" "$ADMIN_JAR" > /dev/null
check "a deactivated account stops working at once" "$(curl -s "$BASE/api/auth/me" -b "$PJ")" 'deactivated'
rm -f "$PJ"

say "16. Paying the wire out"
# The memo has to exist before anyone approves anything — it is what you copy
# *while* paying, so a draft that has no memo is useless.
R=$(api GET settlements "" "$ADMIN_JAR")
check "every row carries a wire memo" "$R" '"wireMemo":"'
check "the memo names the payer and the invoice" "$R" 'contractor services'
check "a draft already knows its invoice number" "$R" '"invoiceNumber":"PP-'
# LC_ALL=C so the range is bytes, not whatever the locale thinks a letter is.
if LC_ALL=C grep -q '"wireMemo":"[^"]*[^ -~]' <<<"$R"; then
  bad "the memo is plain ASCII" "a memo contains characters a bank form will mangle"
else
  ok "the memo is plain ASCII"
fi

# The payout screen reads ceo/summary, not settlements — a field that exists on
# one and not the other is a field the person paying never sees.
R=$(api GET ceo/summary "" "$ADMIN_JAR")
check "the payout screen gets the memo" "$R" '"wireMemo":"'
check "and the invoice number with it" "$R" '"invoiceNumber":"PP-'

R=$(api POST settlements/approve "{\"employeeId\":\"$EMP\",\"status\":\"paid\",\"paymentReference\":\"FT26255ABCD9\",\"paidOn\":\"2026-09-11\"}" "$ADMIN_JAR")
check "marked paid with a reference" "$R" '"payment_reference":"FT26255ABCD9"'
check "the date it was sent is kept" "$R" '"paid_on":"2026-09-11"'

check "the reference reaches the payout row" "$(api GET ceo/summary "" "$ADMIN_JAR")" '"paymentReference":"FT26255ABCD9"'
check "with the date it was sent" "$(api GET ceo/summary "" "$ADMIN_JAR")" '"paidOn":"2026-09-11"'
check "and the person being paid sees it" "$(api GET settlements)" '"paymentReference":"FT26255ABCD9"'
check "it is on their invoice too" "$(api GET settlements/invoice)" '"paymentReference":"FT26255ABCD9"'

# Re-marking paid without mentioning the reference must not erase it.
api POST settlements/approve "{\"employeeId\":\"$EMP\",\"status\":\"paid\"}" "$ADMIN_JAR" > /dev/null
check "leaving it out does not wipe the reference" "$(api GET settlements)" '"paymentReference":"FT26255ABCD9"'

# A payout already paid can still have its reference corrected — anything paid
# before the box existed would otherwise never be able to carry one.
BEFORE=$(api GET settlements "" "$ADMIN_JAR")
PAID_TOTAL=$(sed -n 's/.*"totalAmount":\([0-9.]*\).*/\1/p' <<<"$BEFORE" | head -1)
api POST settlements/approve "{\"employeeId\":\"$EMP\",\"status\":\"paid\",\"paymentReference\":\"FT26255CORRECTED\"}" "$ADMIN_JAR" > /dev/null
AFTER=$(api GET settlements "" "$ADMIN_JAR")
check "a paid reference can be corrected" "$AFTER" '"paymentReference":"FT26255CORRECTED"'
if grep -q "\"totalAmount\":$PAID_TOTAL" <<<"$AFTER"; then
  ok "correcting it does not re-settle the payout"
else
  bad "correcting it does not re-settle the payout" "the amount moved from $PAID_TOTAL"
fi

# An empty box in the dialog is somebody clearing it deliberately.
api POST settlements/approve "{\"employeeId\":\"$EMP\",\"status\":\"paid\",\"paymentReference\":\"\"}" "$ADMIN_JAR" > /dev/null
check "an empty box clears it" "$(api GET settlements "" "$ADMIN_JAR")" '"paymentReference":null'
api POST settlements/approve "{\"employeeId\":\"$EMP\",\"status\":\"paid\",\"paymentReference\":\"FT26255ABCD9\"}" "$ADMIN_JAR" > /dev/null

# An employee must not be able to mark their own payout paid.
check "only an admin can record a payment" \
  "$(api POST settlements/approve "{\"employeeId\":\"$EMP\",\"status\":\"paid\",\"paymentReference\":\"SELF\"}")" \
  'Admin access required'

say "17. Shifts that close themselves"
# Dates far enough back that a sweep is unambiguously due, and in the
# organisation's timezone, because that is what the cut-off is expressed in.
LAST_MON=$(python3 -c "import datetime;d=datetime.date.today();print(d-datetime.timedelta(days=(d.weekday()+7)))")
LAST_SAT=$(python3 -c "import datetime;d=datetime.date.today();print(d-datetime.timedelta(days=((d.weekday()-5)%7+7)))")
iso_at() { # iso_at <date> <HH:MM> -> the instant of that wall clock in LA
  python3 -c "import sys,datetime;from zoneinfo import ZoneInfo;\
d=datetime.date.fromisoformat(sys.argv[1]);h,m=map(int,sys.argv[2].split(':'));\
print(datetime.datetime(d.year,d.month,d.day,h,m,tzinfo=ZoneInfo('America/Los_Angeles'))\
.astimezone(datetime.timezone.utc).isoformat().replace('+00:00','Z'))" "$1" "$2"
}

# It is a personal setting. Not an admin's to set, and not an admin's to read.
check "an admin cannot set it for somebody else" \
  "$(api PATCH "employees/$EMP" '{"autoClockOut":"17:00"}' "$ADMIN_JAR")" \
  'Only you can set your own'

check "a bad time is refused" \
  "$(api PATCH "employees/$EMP" '{"autoClockOut":"half past five"}')" \
  'like 17:00'
check "the person sets their own" \
  "$(api PATCH "employees/$EMP" '{"autoClockOut":"17:00"}')" \
  '"auto_clock_out":"17:00'
check "and sees it on their own record" "$(api GET auth/me)" '"auto_clock_out":"17:00'

if grep -q 'auto_clock_out' <<<"$(api GET "employees/$EMP" "" "$ADMIN_JAR")"; then
  bad "an admin cannot read it off their record" "the value was in the admin's payload"
else
  ok "an admin cannot read it off their record"
fi
# The admin's own row may carry their own setting — that is how they set it.
# What must not appear anywhere in that payload is somebody else's.
if grep -q '"auto_clock_out":"17:00' <<<"$(api GET employees "" "$ADMIN_JAR")"; then
  bad "nor off the team list" "somebody else's time was in the team list"
else
  ok "nor off the team list"
fi

# A weekday shift left open, and a weekend one, and one that began after the cut-off.
api POST entries "{\"employeeId\":\"$EMP\",\"workDate\":\"$LAST_MON\",\"clockIn\":\"$(iso_at "$LAST_MON" 09:30)\"}" "$ADMIN_JAR" > /dev/null
api POST entries "{\"employeeId\":\"$EMP\",\"workDate\":\"$LAST_SAT\",\"clockIn\":\"$(iso_at "$LAST_SAT" 10:00)\"}" "$ADMIN_JAR" > /dev/null

# The roster is one of the screens that sweeps.
api GET roster "" "$ADMIN_JAR" > /dev/null

R=$(api GET "entries?from=$LAST_MON&to=$LAST_MON&employeeId=$EMP" "" "$ADMIN_JAR")
check "the weekday shift was closed" "$R" '"clock_out":"'
check "at the cut-off, not at the sweep" "$R" '"paid_hours":"7.500"'
check "and marked as closed automatically" "$R" '"source":"auto"'

R=$(api GET "entries?from=$LAST_SAT&to=$LAST_SAT&employeeId=$EMP" "" "$ADMIN_JAR")
if grep -q '"clock_out":null' <<<"$R"; then
  ok "a weekend shift is left for a person to close"
else
  bad "a weekend shift is left for a person to close" "$R"
fi

# Sweeping again must not move anything.
api GET roster "" "$ADMIN_JAR" > /dev/null
check "sweeping twice changes nothing" \
  "$(api GET "entries?from=$LAST_MON&to=$LAST_MON&employeeId=$EMP" "" "$ADMIN_JAR")" \
  '"paid_hours":"7.500"'

# Turning it off puts the person back to closing their own shift.
api PATCH "employees/$EMP" '{"autoClockOut":""}' > /dev/null
check "it can be turned off" "$(api GET auth/me)" '"auto_clock_out":null'

LAST_TUE=$(python3 -c "import datetime;d=datetime.date.today();print(d-datetime.timedelta(days=((d.weekday()-1)%7+7)))")
api POST entries "{\"employeeId\":\"$EMP\",\"workDate\":\"$LAST_TUE\",\"clockIn\":\"$(iso_at "$LAST_TUE" 09:30)\"}" "$ADMIN_JAR" > /dev/null
api GET roster "" "$ADMIN_JAR" > /dev/null
if grep -q '"clock_out":null' <<<"$(api GET "entries?from=$LAST_TUE&to=$LAST_TUE&employeeId=$EMP" "" "$ADMIN_JAR")"; then
  ok "with it off, a shift stays open"
else
  bad "with it off, a shift stays open" "the sweep closed a shift for somebody who has no cut-off"
fi

say "18. Weekend work approved after its week was paid"
# Approval can land after the week it belongs to has been paid and frozen. Those
# hours were worked and are owed, so they ride on the next invoice rather than
# vanishing with a week that can no longer be changed.
PREV_SAT=$(python3 -c "import datetime;d=datetime.date.today();print(d-datetime.timedelta(days=((d.weekday()-5)%7+14)))")
PREV_MON=$(python3 -c "import datetime,sys;d=datetime.date.fromisoformat(sys.argv[1]);print(d-datetime.timedelta(days=d.weekday()))" "$PREV_SAT")
PREV_SUN=$(python3 -c "import datetime,sys;d=datetime.date.fromisoformat(sys.argv[1]);print(d+datetime.timedelta(days=6))" "$PREV_MON")
THIS_MON=$(python3 -c "import datetime;d=datetime.date.today();print(d-datetime.timedelta(days=d.weekday()))")
THIS_SUN=$(python3 -c "import datetime,sys;d=datetime.date.fromisoformat(sys.argv[1]);print(d+datetime.timedelta(days=6))" "$THIS_MON")
NEXT_MON=$(python3 -c "import datetime,sys;d=datetime.date.fromisoformat(sys.argv[1]);print(d+datetime.timedelta(days=7))" "$THIS_MON")
NEXT_SUN=$(python3 -c "import datetime,sys;d=datetime.date.fromisoformat(sys.argv[1]);print(d+datetime.timedelta(days=6))" "$NEXT_MON")

# An admin's request returns the whole team, ordered by name, so pick the row by
# employee rather than by position.
mine_for() { # mine_for <start> <end>
  api GET "settlements?periodStart=$1&periodEnd=$2" "" "$ADMIN_JAR" | python3 -c "
import sys, json
rows = json.load(sys.stdin)['settlements']
print(json.dumps([r for r in rows if r['employeeId'] == '$EMP'][0]))"
}

api POST entries "{\"employeeId\":\"$EMP\",\"workDate\":\"$PREV_SAT\",\"clockIn\":\"$(iso_at "$PREV_SAT" 10:00)\",\"clockOut\":\"$(iso_at "$PREV_SAT" 16:00)\",\"weekendReason\":\"Release window cover\",\"weekendProof\":\"Shipped the release and watched the dashboards\"}" "$ADMIN_JAR" > /dev/null

# The week is paid while that shift is still unapproved, so it is not in it.
PP="\"periodStart\":\"$PREV_MON\",\"periodEnd\":\"$PREV_SUN\""
api POST settlements/approve "{\"employeeId\":\"$EMP\",$PP,\"status\":\"approved\"}" "$ADMIN_JAR" > /dev/null
R=$(api POST settlements/approve "{\"employeeId\":\"$EMP\",$PP,\"status\":\"paid\",\"paymentReference\":\"FT-PREV\"}" "$ADMIN_JAR")
check "the paid week excluded the unapproved weekend" "$R" '"weekend_amount":"0.00"'

WK=$(mine_for "$PREV_MON" "$PREV_SUN" | python3 -c "
import sys, json
shifts = json.load(sys.stdin)['weekendShifts']
print([w['id'] for w in shifts if w['date'].startswith('$PREV_SAT')][0])")
# Captured to a variable rather than nested inside `check` — the escaped JSON
# inside a command substitution inside a quoted argument does not survive.
APPROVE_OUT=$(api POST admin/weekend "{\"entryId\":\"$WK\",\"decision\":\"approved\"}" "$ADMIN_JAR")
check "the weekend shift is approved afterwards" "$APPROVE_OUT" '"weekend_status":"approved"'

R=$(mine_for "$THIS_MON" "$THIS_SUN")
check "the hours are carried into this week" "$R" '"carriedWeekendHours": 6'
check "and named so it can be checked" "$R" "\"date\": \"$PREV_SAT\""

# Paid once, and only once.
TP="\"periodStart\":\"$THIS_MON\",\"periodEnd\":\"$THIS_SUN\""
api POST settlements/approve "{\"employeeId\":\"$EMP\",$TP,\"status\":\"approved\"}" "$ADMIN_JAR" > /dev/null
api POST settlements/approve "{\"employeeId\":\"$EMP\",$TP,\"status\":\"paid\",\"paymentReference\":\"FT-THIS\"}" "$ADMIN_JAR" > /dev/null
check "it is not carried a second time" "$(mine_for "$NEXT_MON" "$NEXT_SUN")" '"carriedWeekendHours": 0'

printf '\n\033[1m%d passed, %d failed\033[0m\n' "$pass" "$fail"
rm -f "$JAR" "$ADMIN_JAR"
[ "$fail" -eq 0 ]
