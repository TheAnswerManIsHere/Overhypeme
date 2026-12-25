### Sharing, `acceptance/sharing` (2026-12-24): 13 tests stay 13, and one check that could not fail now can

56 faults, tried once both halves of the feature were on `main`. The tests
notice 54. The other two change nothing a person could see: the shared link's
marker is added both by the page and by the server, and taking it out of one
leaves the other's. Taken out of both, three tests notice. The 13 take 253
seconds of test time on one machine.

**"Nothing goes before it is ready" was said of a picture button nobody had
tapped**, so it passed whatever the button did. The test taps it now, while it
still reads *Getting the picture…*. A button that sent the link at that moment
passed before and fails now.

| Item | What its tests notice |
|---|---|
| A meme or an Overhype on a phone (PI-1) | networks shown; the wrong order; no picture; the computer's list |
| What is handed over (PI-2) | words or a link with the picture; the larger picture; a name that is no picture's; a sheet not opened by the tap; no marker on the link |
| While the picture is fetched (PI-3) | not said; something sent early; Copy link held back; a failure or a refusal not said; Try again dead; no Download where files are refused |
| Private items (PI-4) | Share on a private tile; a Library not read again; anything sent before the server's answer, or whatever it answers; the window staying open |
| A fact on a phone (PI-5) | networks, or a picture, offered; an iPad taken for a computer |
| A computer (PI-6) | More options first, missing, or shown with no sheet; a network missing; Download for a fact |
| No share sheet (PI-7) | Facebook on an iPhone, or missing on the others |
| Download (PI-8) | missing; doing nothing; counted as a share |
| A private item's page (MNC-1) | no Download, or no Make public, in its menu |
| Links (MNC-2) | the preview without its picture, its words or the friend's name; the marker left in the address; an opening counted twice |
| What is recorded (MNC-3) | a dismissed share recorded; a sent one not; a silent phone blocking the next tap |
| A fact's link (MNC-4) | the friend's name or pronouns lost; Send to a friend opening nothing |
| Email (MNC-5) | no human check signed out; no pause while read-only |

