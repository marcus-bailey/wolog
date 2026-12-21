# Wolog

A single-user workout tracker: named Routines, an Exercise library, and dated Sessions of Sets.

## Language

**Routine**:
A named plan whose rotation is an ordered list of Turns over its Days. The rotation may be empty while Days still belong to it off-rotation. Several Routines can exist; one is the Engaged Routine.
_Avoid_: Workout, program, split (as the name of the whole plan)

**Day**:
A named plan for one visit, belonging to one Routine for good, holding an ordered list of Lines. It is on the rotation while it has at least one Turn, and off it otherwise until it is put back or destroyed. A Day is not a calendar weekday.
_Avoid_: Workout (as the name of the Day)

**Turn**:
One place in a Routine's rotation, naming one Day of that Routine. A Day may have several Turns. A Turn keeps its identity when the rotation is reordered. Sessions and Skips pin a Turn, and the suggestion is the next Turn.
_Avoid_: slot, position, step (as the rotation entry); Day (as the rotation entry)

**Rest**:
A calendar date with no Session and no Skips. Rest is not a Day and does not advance the Routine.
_Avoid_: Rest day (as a Day), off day (as a slot)

**Skip**:
A dated pass of the then-suggested Turn on a Routine, recording that Turn and its Day, with no Session on that Routine that date. Several Skips may share a date and a Routine; a date cannot hold both Skips and a Session for the same Routine. Skip belongs to the Engaged Routine at skip time.
_Avoid_: Rest (as a pass), skipped Day (as a Day)

**Exercise**:
A reusable named movement in the user's library, with a stable identity and a unique name (trimmed, internal whitespace collapsed, compared case-insensitively). The user authors the library; there is no starter catalog.
_Avoid_: Movement, lift (as the identity of the thing)

**Retire**:
A mark on an Exercise that hides it from new picks until it is Un-retired. The identity remains, so history and last-time still attach.
_Avoid_: delete, archive, hide (as a second kind of thing)

**Session**:
A dated record of work performed against a Day of one Routine, as ordered Lines of Sets. The first Set pins calendar date, Routine, and Day — date and Routine do not change; Day may; at most one Session per date; none without a Set.
_Avoid_: Workout, log (as the name of the dated record), timestamp (as the date)

**Line**:
An ordered appearance of an Exercise on a Day or on a Session. The same Exercise may appear as more than one Line. Sets belong to a Session Line. A Line may be in a Circuit with the Lines next to it.
_Avoid_: slot (as the Exercise appearance), appearance, position, item

**Circuit**:
A run of two or more adjacent Lines, on a Day or a Session, done in rounds: one Set of each in turn without resting, then rest, then the next round. A Line is in at most one Circuit. A Day's Circuits are copied with the Snapshot. A Circuit is an arrangement of Lines; it changes nothing a Set records, and nothing enforces its order.
_Avoid_: superset, giant set, group, block (as the name of the run)

**Target**:
An optional plan on a Line for its Working Sets, in one or more steps: each says how many Sets, how many Reps (one number or a range), and optionally what Weight, such as two lighter Sets then a heavier one. A Day Line's Target is copied onto the Session Line with the Snapshot. A Target is a plan, not a record; nothing checks Sets against it.
_Avoid_: goal, prescription, plan (as the name of the field), rep range (as the whole Target); stage, phase, block (as a step)

**Set**:
One recorded effort on a Session Line, with Reps, Weight, a mark of Warmup or Working, and an optional Note.
_Avoid_: Effort, bout

**Reps**:
How many times the movement was completed on a Set. A positive integer. There is no Set if nothing was completed.
_Avoid_: repetitions, count (as the field)

**Warmup**:
A mark on a Set. The default is Working, not Warmup.
_Avoid_: feeder, backoff, top (as kinds of Set)

**Working**:
The default mark on a Set.
_Avoid_: work set (as a second kind of thing), top set (as a kind)

**Note**:
Optional free text on a Set for how that Set was performed. A record, unlike a Cue, which is a plan.
_Avoid_: comment, memo, RPE (as the Note)

**Cue**:
Optional free text on a Line saying how to perform it, such as a rest-pause protocol. A Day Line's Cue is copied onto the Session Line with the Snapshot, and shown every time that Line is logged. A Cue is a plan, not a record; nothing checks Sets against it.
_Avoid_: instructions, note, comment (as the Cue)

**Weight**:
The load on a Set, in pounds. A non-negative number; fractions are allowed. Zero means no added load. The number is what was typed; the product does not add a bar, a bodyweight, or a negative (assisted) load.
_Avoid_: BW, bw+N, load (as a second field), kilogram

**Engaged Routine**:
The one Routine the user is currently running. Once any Routine exists, exactly one is engaged; it changes only by switching to another. New Sessions and Skips always go to this Routine. Engagement is sticky; it is not a calendar week. Past engagements are not recorded beyond what Sessions and Skips point at.
_Avoid_: Active program, current workout, weekly assignment

**Last-time**:
The Sets of an Exercise from the most recent earlier Session on the same Day (and so the same Routine) that has any. Other Days never count, so a Day not yet logged with the Exercise has none. It is derived from history and not stored, and it follows the Exercise's and the Day's identity through rename and Retire.
_Avoid_: previous workout, PR, best (as last-time)

**Snapshot**:
The copy of a Day's Lines, with their Targets, Circuits and Cues, taken when the first Set of a Session is saved. After that the Session has one list of Lines; later Day edits do not change it. Snapshot is that copy-on-create, not a second stored planned list.
_Avoid_: Template, live link
