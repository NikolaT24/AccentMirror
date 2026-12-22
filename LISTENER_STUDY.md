# Listening study

## Question

When listeners hear one English recording and two Bulgarian versions, do they choose Personal more often than Rhythm only as the closer match to how the English was spoken?

Both Bulgarian clips use the same voice, duration, timing, pauses and emphasis. Personal adds the measured changes in local frequency balance. This comparison measures a preference on four specific recordings. Even unanimous preference cannot establish how accurately the sound recreates another person's perception or how native somebody sounds.

## Prepare a panel

Run the following command at the project root using Node 22 or newer. No packages, network connection or API keys are needed.

```sh
node scripts/build-panel.mjs --out ../synthetic-pilot
```

This creates a pilot with four edited synthetic English examples. Use it to check the instructions, playback and answer collection. The two matching HTML files display the same study code at the bottom.

For a separate study, record the four guided English sentences in order with **one consenting speaker**. Select Original English in the studio, use **Save full WAV** for each take, and name the downloads `1.wav` through `4.wav` in a private folder outside the repository. Check that the speaker understands that people who receive the listening file can extract their English speech and the synthesized Bulgarian clips. Agree on who will receive them and when they will be deleted.

```sh
node scripts/build-panel.mjs --recordings ../private-takes --out ../private-study
```

The builder uses the local model to process the 22,050 Hz mono PCM16 files. It stops on an uncertain prompt match or identical alternatives. Check the actual words and the clarity of each recording separately. The study code follows the exact set of exported clips. A new rendering can produce different audio and a different code. Distribute copies of the same original export to everyone in a panel.

## Collect responses

1. Decide on a fixed recruitment target and closing date before seeing responses. A pilot could close after 30 eligible sessions or on the chosen date, whichever comes first. This example does not guarantee sufficient statistical power. Report the actual counts, including incomplete recruitment.
2. Invite individual volunteers who understand spoken English and Bulgarian and have not heard the labelled versions. Ask them to participate once, independently, in a quiet place. Explain who will see their responses, the retention period and how to decline. Keep any recruitment list separate.
3. Give them only **AccentMirror-Listen.html**. Download the file and open it in a full browser with JavaScript enabled. Choose English or Bulgarian. The page needs no microphone or account. It shuffles the rounds, puts Personal first twice and second twice, and repeats one prompt with an identical pair separated from the other presentation. Listeners can replay the audio. The interface hides the labels, but anyone inspecting the source or the exported JSON can read the assignments.
4. Ask each participant to return their saved JSON privately. Closing the page clears unsaved answers. The report includes the response order, prompt numbers, assignments, choices, self-confirmations, interface language and study and session codes. A file transfer or email may identify the sender. Keep all recordings and returns outside Git.
5. Open **AccentMirror-Results.html** and add all returned files. Selection is cumulative until you clear or reload. The page accepts only complete panel reports for the matching code. It rejects malformed and oversized files, unconfirmed eligibility or blinding, and incompatible reports from the studio's single-take comparison. Reimporting the same response counts once. Conflicting valid versions of one session are all excluded. A new session from the same person cannot be recognized automatically.
6. Save the aggregate JSON. It contains no recording, filename or individual session ID. Keep the original data private for the agreed retention period. Keep pilot and real recordings separate. Browser automation generates disposable test choices that must never enter a study.

## Read the results

For each accepted session, subtract Rhythm choices from Personal choices across four sentences. Ignore the identical pair. No clear difference and Neither add zero and remain visible as separate counts. A positive total favours Personal, a negative total favours Rhythm and a zero total means no overall preference.

Report all three totals. The Personal share and its 95% Wilson interval are conditional on sessions with a preference. The two-sided exact sign test compares the number of Personal wins to a binomial distribution with equal odds among those sessions. These calculations assume independent listeners. They return no estimate when all listeners tie. Four choices from each person do not constitute four independent observations.

The identical pair is a diagnostic. Report the responses to it separately and show the secondary analysis restricted to people who heard no clear difference on it. Keep the primary analysis intact.

## What remains to establish

A preference can reflect sound quality alone. To test whether the transfer carries information specific to a take, obtain two distinct readings of each sentence from the same consenting speaker. Apply both measured profiles to one common Bulgarian rendering, counterbalance which English reading listeners hear, and ask which output matches that reading. Use previously unseen speakers and independent listeners. To evaluate perceived accent strength, also collect separate blinded ratings from English listeners for the original speech and Bulgarian listeners for the corresponding outputs. Define the rating scales and the criterion for agreement before collecting data. The current studio percentage is an acoustic comparison with synthetic examples.

For background on paired speech comparisons, see [ITU-T P.800, Annex F](https://www.itu.int/rec/T-REC-P.800-199608-I/en). The question and response options here are specific to AccentMirror.
