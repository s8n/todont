# Quick Add and filter syntax

## Quick Add

When adding a task, the title is read for these markers. Whatever is
recognized is tinted in the field and shown as a chip below it; remove the
chip to keep the text as part of the title.

| Write | Meaning |
| --- | --- |
| `tomorrow`, `fri`, `12 dec`, `24.12.`, `in 3 days`, `next week` | Due date |
| `5pm`, `17:30`, `tomorrow at 9` | Time |
| `every monday`, `every 3 days`, `every other fri`, `every 15th`, `every weekday 9am` | Repeats |
| `every! 2 weeks` | Repeats, counted from the day it was completed |
| `every day until 24 dec`, `every week starting next mon` | Repeats within bounds |
| `#shopping list` | Project (names may contain spaces) |
| `/dairy` | Section of that project |
| `@errand` | Label; a new name creates the label |
| `p1` to `p4` | Priority, p1 highest |
| `{fri}` | Deadline |
| `!30m`, `!1h` | Reminder that long before it is due |
| `!tomorrow 9am` | Reminder at a set time |
| `for 45 min` | Duration |
| `+sam` | Assign to a member of a shared project |

Short words that are also ordinary words (`sun`, `sat`, `mon`) only count as
dates at the end of the text or before a time, so "sun cream" stays "sun
cream". `tom` only means tomorrow before a time, since it is also a name. Dates are written day first: `24.12.` is 24 December. Fractions
such as `1/2` are never dates.

Pasting several lines into the task name adds one task per line.

## Filters

A filter is a saved query over open tasks.

| Term | Matches tasks that |
| --- | --- |
| `today`, `tomorrow`, `fri`, `12 dec` | are due on that day |
| `overdue` | are past their date |
| `no date`, `no time` | have no date, or a date without a time |
| `7 days` | are due within the next 7 days, today included |
| `-7 days` | were due in the last 7 days |
| `due before: 12 dec`, `due after: +3 days` | are due before or after a date |
| `deadline: today`, `deadline before: fri`, `no deadline` | by deadline |
| `created: today`, `created before: -30 days` | by creation date |
| `recurring` | repeat |
| `p1` … `p4`, `no priority` | have that priority |
| `@waiting`, `@wait*`, `no labels` | have that label; `*` matches anything |
| `#work`, `#*list` | are in that project |
| `/ikea`, `no section` | are in a section with that name |
| `search: report` | contain the text in the title or description |
| `assigned to: me`, `assigned to: sam`, `assigned to: others`, `assigned` | by assignee |
| `shared` | are in a shared project |
| `subtask` | are subtasks |

Combine terms with `&` (and), `|` (or), `!` (not) and brackets:

```
(p1 | p2) & 7 days
@waiting & #work & !subtask
!no date & !assigned
```

`&` binds tighter than `|`. A comma separates groups, shown as separate
sections: `overdue, today, no date`.
