# ShiftGuard design

**English** · [Español](README.es.md)

A clickable prototype of the portal, the build tab and the hub. It uses the findings of the demo report; the people, dates, trends and exceptions are sample data. It does not connect to anything.

To open it: `python3 -m http.server 5180 --bind 127.0.0.1 --directory design` and then <http://localhost:5180>.

## Idea

**The gate.** There is one lane per pipeline or file, one cell per finding and one post for the policy. What sits on the left stops the build. Marking a fix empties the cells it closes and shows which lane opens. The same piece appears in the simulator, in the trend and when an exception is approved.

## Decisions

| Topic | Decision |
| --- | --- |
| Color | Petrol and aqua, taken from the shield. Severities validated for color blindness in light and dark |
| Severity | Color, shape, size and text; never color alone |
| Typography | Archivo (wide headings, normal tables) and JetBrains Mono only for file paths. The portal serves them itself |
| Azure DevOps | The tab and the hub inherit its font, its blue and its theme |
| Structure | Sections separated by space and lines, no cards. Menu at the top on desktop and at the bottom on mobile |
| Detail | Side panel with its own link: it can be shared and the Back button works |
| Fixes | Findings are grouped by the change that closes them, first the ones that unblock the most builds |
| Keyboard | `⌘K` or `Ctrl K` searches everything; `J` and `K` move to the next or previous finding |
| Motion | Only when it explains a change; it lives in `motion.js`, with no libraries. With reduced motion none of it runs |
| Login | The drawing is fixed: a public page reveals no figures |

## Motion

| Moment | What it tells |
| --- | --- |
| Portal entry | A live gate with invented data. It can be paused |
| When the overview opens | High findings hit the post and the others cross it |
| When a fix is marked | The findings dissolve, the post opens and the headline changes its number |
| Screen change | The pipeline name travels from the list to its page |
| Simulator | The post and the findings move to their new place |
| Scan in the hub | The button says which scanner it is on while a light runs along the row |
| Approval | The step line advances to the next approver |

Search with `⌘K` and stepping with `J` and `K` are not animated: they are used many times in a row.

## Build plan

1. Shared package with the variables, the gate, the severities and the states.
2. Portal 4a: entry, overview, pipelines, findings and states, in Spanish and English.
3. Redesign of the build tab and the hub with the same pieces.
4. Component, browser and accessibility tests.
5. New README with screenshots and video of the final interface.
6. Exceptions and audit, in Phase 4b.

## What it asks of the API

- `GET /api/overview`: group by fix for "What opens the gate".
- `GET /api/scans`: findings that stopped the build in each scan, for the history.
- Due date of each finding: `firstSeen` plus the target in [METRICS.md](../docs/METRICS.md).
- Fixed version: propose the closest one above the installed version, never a lower one.
