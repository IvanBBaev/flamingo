/**
 * English technical prose of the prompt corpus. Written for memfit about systems that do not
 * exist; nothing here is quoted or adapted from another text (ADR 0007). Editing a passage
 * changes the corpus digest and every prompt.
 */
export const PROSE: readonly string[] = [
  String.raw`The tide mill at the mouth of the estuary runs on two basins. The upper basin fills while the sea rises, and the lower one drains while it falls, so there is a usable difference in height for about nine hours out of twelve. The controller does not try to use all nine. It keeps the first forty minutes after each turn of the tide free, because the gates are stiff then and a wheel that starts against moving silt wears its bearings in a season.

A run is planned one day ahead. The planner reads the predicted heights, subtracts the losses measured during the previous week, and proposes a list of intervals. Each interval has a start, an end and the lowest height at which the stones still turn at full speed. The miller may shorten an interval but never extend it. When the measured height drops below the limit, the gate closes within twenty seconds, whatever the plan says, and the remaining grain stays in the hopper until the next run.

What surprised the operators was how little the forecast mattered. Most lost hours came from weed on the screens, not from a wrong prediction of the water.`,

  String.raw`A shelf in the seed archive is addressed by four parts: the vault, the row, the column and the drawer. The first version of the catalogue stored them as one string, which was easy to print on a label and difficult to do anything else with. Sorting put drawer ten before drawer two, and a search for every drawer in one column had to read the whole table.

The second version stores the parts separately and builds the label only when it is printed. This sounds like an obvious improvement, but it broke an assumption that nobody had written down. The hand scanners in the vault compared the printed label with the stored string, character by character. After the change there was no stored string, so each scanner built its own, and two of them padded the numbers with zeros.

The repair was small. One function now turns an address into a label, the scanners receive the label together with the address, and a test prints every address in the vault and reads it back. The lesson was larger: a format that two devices share is an interface, even if it began as a convenience for the person holding the label printer.`,

  String.raw`Lantern buoys report their state every six minutes over a slow radio link. A report is eleven bytes long, and the budget leaves no room for a retry, so the receiver has to live with gaps. The original receiver treated a missing report as a fault and raised an alarm after two of them. On a rough night this produced several hundred alarms, and the watch officer learned to silence the panel, which is the worst result an alarm can have.

The current design separates silence from failure. Each buoy has an expected loss rate, learned from the last thirty nights with a similar sea state. Silence counts against the buoy only when it lasts longer than that rate can explain. A buoy that reports a low battery and then falls silent is raised at once, because the two facts together mean something that neither means alone.

The panel shows three groups: lit, quiet and lost. Quiet is not a warning. It says that the system has no fresh information and does not pretend to have any. In the first winter the number of alarms fell to nine, and seven of them led to a boat being sent out.`,

  String.raw`The kiln monitor takes a reading from each of its twelve probes once per second and keeps every reading for the length of a firing, which can be three days. Nobody needs that much detail afterwards. What the potters ask for is the shape of the curve and the moments at which it left the plan.

Compaction therefore runs when the kiln has cooled. It walks through the readings and keeps a point only if leaving it out would move the drawn line by more than one degree. The rule is applied to each probe separately, since the probes near the door follow a different curve from those at the back. A firing of a quarter of a million readings usually shrinks to about four hundred points for each probe.

Two kinds of reading are never removed. The highest value of each hour stays, because the glaze recipes are written in terms of peaks. Any reading during which a door was open stays too, with a mark, so that a dip in the curve can be explained a year later. The raw readings are deleted only after the compacted file has been read back and compared, probe by probe, against the original.`,

  String.raw`Water in the terraced orchard is shared by turns. Every terrace owns a number of minutes per week, and the minutes can be lent to a neighbour but not sold. For a long time the turns were kept in a notebook that hung in the pump house, and disputes were settled by whoever remembered the notebook best.

The scheduler that replaced it had to respect three rules that the growers considered beyond discussion. A turn, once started, is never interrupted. A terrace that lent minutes gets them back before the end of the month. No terrace waits more than five days in the hot season, even when its owner has borrowed more than was fair.

These rules can contradict each other. If two terraces reach the fifth day at the same hour, one of them has to wait, and the program cannot know which. Instead of inventing a priority, it prints both names and asks. The growers liked this more than any other part of the system. A machine that admits it has no answer was easier to trust than one which quietly picked the terrace that came first in the alphabet, which is what an early prototype had done for a fortnight before anybody noticed.`,

  String.raw`Configuration for the canal locks is read once, at start, and is never reloaded while a boat is inside a chamber. This is a deliberate limit. An earlier release watched the file and applied changes as soon as they were saved, and one afternoon an engineer corrected a spelling mistake in a comment while a barge was halfway down. The controller restarted its state machine, decided that the chamber was empty and began to open the lower gate.

Nobody was hurt, because the gates cannot move against that much water, but the motor burned out. The review found that the file watcher had worked exactly as designed. The fault was in the idea that a setting and a running operation can be changed independently.

Now a new file is parsed, checked and placed beside the old one. The controller picks it up when all chambers are idle and the sluices are closed, and it writes one line to the log that names both versions. If the new file is not valid, the old one stays in force and the operator sees the reason. Waiting for an idle moment can take most of a summer day, and that delay has never caused a problem.`,

  String.raw`Moth counts are made with a white sheet, a lamp and a camera that takes one picture every half minute. The software has to answer a narrow question: how many different animals visited the sheet? Counting the shapes in each picture and adding them up gives an answer that is far too high, since a moth may sit still for an hour.

The matcher links shapes from one picture to the next when they are close together and similar in size. Links are cheap to make and expensive to undo, so the matcher works backwards from the end of the night. A resting moth is easy to follow in that direction because its last position is the most certain one. When two shapes merge, both tracks are kept open for ten pictures before the program decides which one ended.

The count comes with a range. The lower number treats every doubtful link as true, and the upper number treats every doubtful link as false. On calm nights the two are nearly equal. In wind they drift apart, and the report says so in its first line, because a reader who sees only a single number will compare it with last year without asking how it was obtained.`,

  String.raw`The mail sledges of the northern stations carry a small computer that knows the route only as a sequence of cairns. There is no map in it. Each cairn has a number, a bearing to the next one and a distance in minutes of travel at an ordinary pace. This turned out to be enough for navigation and very hard to explain to people who expected a map.

Distances in minutes have one awkward property: they depend on the snow. The computer keeps a correction factor and updates it at every cairn, comparing the time that passed with the time in the table. After three cairns the factor is usually stable. If it changes by more than a third between two cairns, the driver is told to stop and look for the marker, since the likeliest explanation is that one was missed.

The table is written by hand after each summer survey and copied to the sledges over a cable. A checksum of the table is printed on the lid of the case. Drivers compare it aloud before they leave, which began as a joke and is now part of the departure routine, and it has caught two sledges carrying the previous year's route.`,

  String.raw`Memory use in the weather loom grows with the number of open threads, not with the length of the cloth. A thread is one variable at one station, and it stays open as long as a later row may still refer to it. When the first version was tested with forty stations, everything fitted comfortably. With four thousand it did not, and the failure was confusing, because the process ended in the middle of a row that was no larger than the others.

The cause was a cache of finished threads that was meant to save time when a row is woven again. In practice almost no row was woven twice. The cache held on to every thread that had ever been closed, and its size was never reported anywhere.

Two changes followed. The cache received a fixed budget in bytes, and the loom prints the peak of each part of its memory when it finishes: open threads, cached threads and output buffers. The second change was worth more than the first. A limit protects one release from one mistake. A number in the log lets somebody notice the next mistake before the machine runs out of room, and it costs a single line of output.`,

  String.raw`A bell tower with nine bells can be described by a table of nine columns, in which every row is one moment and every mark is one stroke. The ringing machine reads such a table and moves the hammers. The difficult part is not the order of the strokes but their weight. A heavy bell answers its hammer almost a quarter of a second late, a light one nearly at once, so a row that is struck together is not heard together.

Each bell has a lead time that was measured with a microphone in the square below. The machine subtracts the lead from the written moment and sorts the resulting commands. Because of the sorting, the command for a heavy bell in one row can be sent before the command for a light bell in the row above it. The log looks wrong to anyone who has not been warned.

Lead times change with the cold. Rather than model the metal, the keeper repeats the measurement at the start of each season and stores the new table with its date. A table older than two hundred days still works, but the machine refuses to begin a long piece with it until the keeper confirms that this is intended.`,

  String.raw`Requests to the map kitchen arrive in bursts. A school class opens the same valley at the same minute, thirty tiles are asked for thirty times, and then nothing happens until the bell rings. The service was built for a steady stream and handled such a burst by drawing every tile again for every pupil.

Joining equal requests removed most of the work. The first request for a tile starts the drawing, and the others wait for its result. The subtle question is what should happen when the first pupil closes the page. If the drawing belongs to that request, it is cancelled, and twenty nine pupils receive an error that they did not cause. The drawing therefore belongs to nobody. It carries a count of those who wait and stops only when the count reaches zero.

There is a second limit, on the number of drawings that run together. It is set to the number of processor cores minus one, which leaves a core for the part that answers requests. Before that change the service looked dead during a burst, although it was working as fast as it could. A short message that says how many tiles are still ahead is better than silence.`,

  String.raw`Every parcel in the pneumatic post has a leather collar with a ring of notches. The notches are read by feelers at each junction, and the junction sends the parcel left or right. A collar has twelve positions, two of which are used as a check. If the check fails, the parcel goes to the hall, where a person looks at it.

About one parcel in nine hundred ends up in the hall, and the rate is the same in summer and in winter. That was the clue. Wear or damp would have shown a season. The collars that failed had all been cut on the same bench, by a tool whose stop had moved by the thickness of a sheet of paper. Every notch was slightly late, and the feelers read the last one as belonging to the next position.

The bench was corrected, but the more useful outcome was a new counter. Each junction now records which position it could not read. A fault in one collar appears at a single position on many junctions, and a fault in one junction appears at many positions on a single junction. The two patterns can be told apart from a printed page without opening any tube at all.`,

  String.raw`The backup of the glass library runs at night and copies only what has changed. To decide what has changed it compares the date and the size of each file with the values from the night before. This is fast, and it is wrong in one case that matters: a file that was damaged by the disk keeps its date and its size. The copy from the previous month is still good, and the program sees no reason to look at either.

For that reason a second job reads a thirtieth of the library each night and computes a digest of every file it touches. After a month the whole library has been read once. If a digest differs while the date is unchanged, the file is reported as damaged and the good copy is protected from deletion until a person decides.

The first full round found four damaged files among two million. None of them had been opened for years. It is tempting to call this a small number, yet every one of them would have replaced its good copy at the next yearly cleaning. A backup that has never been read is a hope, and the reading should be scheduled just as firmly as the copying.`,

  String.raw`When the pump in the lower gallery stops, water rises by a hand's width in about twenty minutes. The alarm therefore has time, and the design uses it. At the first sign of trouble nothing is announced. The controller tries the second pump, waits for ninety seconds and looks at the level again. Only if the level still rises does it ring in the guard room.

Some visitors find this alarming in itself. They ask why the guard is not told at once. The answer lies in the records: the first pump stops around three times a week, mostly because a float has stuck, and the second pump settles the matter within a minute. A guard who is called three times a week for nothing will walk more slowly on the day when it counts.

The events are not hidden. They are written to a list, and the list is read every Monday morning by the person who maintains the pumps. If the same float has stuck more than twice, it is replaced. In this way the frequent small fault goes to somebody who can repair it, and the rare large one goes to somebody who can run. Mixing the two would serve neither.`,

  String.raw`Translating the signs of a mountain railway sounds like a job for a dictionary. There are only about three hundred phrases, and most of them are short. The trouble begins with the phrases that are assembled from parts. The display shows a destination, a platform and a delay, and the program used to join them in the order that suited its authors.

In two of the five languages the delay has to come first, and in one of them the form of the word for minutes depends on the number. The team first added special cases to the code. After the sixth special case they stopped and moved the sentence itself into the translation. A translator now writes the entire sentence, with named gaps, and chooses between forms by simple rules that belong to the language.

The code became shorter, and a class of mistakes disappeared. A new class took its place: a gap may be misspelled, and then the sign shows an empty space. A check at build time reads each sentence, compares its gaps with those of the original and rejects any that differ. The check is forty lines long, and in the first week it found eleven mistakes, two of them old.`,

  String.raw`Two clocks control the greenhouse, and they do not agree. One is the clock of the building, which follows daylight saving and is corrected over the network. The other counts the seconds since the controller was switched on and never jumps. Choosing the wrong one of the two caused the only serious loss of plants in ten years.

The vents were programmed to stay open for thirty minutes, and the program stored the time at which they should close. On the last Sunday of October the building clock went back by an hour while the vents were open. They stayed open for ninety minutes on a night with frost.

The rule since then is easy to state. Anything that means a moment in the life of people, such as the start of the working day, uses the building clock. Anything that means a length of time uses the counter. The two are different types in the program and cannot be compared, so a mistake is found by the compiler and not by the seedlings. The rule does not answer every question. A light that burns from sunset for four hours needs both, and its code is the only place where one is converted into the other.`,

  String.raw`The harbour crane keeps a journal of what it is about to do. Before a container is lifted, the crane writes its number, the place it leaves and the place it goes to. After it has been set down, a second line says that the move is complete. If power fails between the two lines, the crane knows on waking that one container is not where the plan says.

An early proposal was to write only the second line and save half of the work. It was rejected after a simple exercise on paper. With only the second line, a crash leaves no trace of the container that was in the air, and the plan shows it in its old place with complete confidence. An absent fact cannot be told apart from a fact that nobody recorded.

Recovery is slow on purpose. The crane does not guess whether the container was lifted. It moves its camera to both places, reads the number that it finds and asks the operator to agree. This takes four minutes and has been needed about twice a year. Nobody has suggested making it faster, since the time is spent exactly where a wrong answer would put a load onto a truck that is not there.`,

  String.raw`Measurements from the wind bridge are averaged over ten minutes, and the average hides what the engineers want to know. A gust lasts for a few seconds. A bridge that moves by two centimetres in the mean may have moved by nine for a moment, and it is the moment that loosens the bolts.

The report was therefore changed to show three values for each period: the mean, the largest value and the number of seconds spent above the limit. The third value was added last and is now read first. A single large value can be an error of the sensor. Forty seconds above the limit cannot, because the sensor would have to fail forty times in a row in the same direction.

The change also showed a weakness of the older data. For six years only the averages had been kept, and no calculation can bring back the peaks. The new system still deletes the raw samples after a month, since they are large, but it decides what to keep before it deletes, and the list of what is kept was written by the people who use the report. They asked for less than expected. What they wanted was a small number of values that could be trusted.`,
];
