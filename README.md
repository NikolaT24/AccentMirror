# AccentMirror

[![Studio checks](https://github.com/NikolaT24/AccentMirror/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/NikolaT24/AccentMirror/actions/workflows/checks.yml)

[![Two profiles made of cyan and violet lines exchange a sound wave.](AccentMirror.jpg)](https://nikolatopalov.com/accentmirror/)

[Try the microphone in your browser](https://nikolatopalov.com/accentmirror/) · [Deutsch](https://nikolatopalov.com/de/accentmirror/)

Ask “Could you tell me what time it is?” Then switch between the Bulgarian baseline and the version that follows your intonation. The web demo uses a fixed synthetic voice. Microphone and file audio stay on your device. The desktop edition includes voice conversion and all four prompts.

**What would my English sound like to me if I heard it in Bulgarian?**

Try saying “Yesterday I went to the store to buy bread and milk.” In the studio, tap **I went → отидох**. First you hear your English. Then you hear the same Bulgarian voice twice, once with your timing alone and once with changes in tone measured from the recording.

This is an experimental listening tool. The correspondence between sounds in different languages is approximate. No listener study has established how closely the simulation matches another person’s perception.

## Try it locally

Download the repository, extract it, and run the following command at its root with Python 3.12.

```sh
python local/server.py
```

Open [the studio](http://127.0.0.1:8765/) in a current desktop browser. Choose **Try a sample** for immediate playback, or read one of the four English prompts. You can also import a recording up to 15 seconds and 12 MB. Guided mode includes the browser models and needs no Python packages or account. The first conversion loads about 45 MB locally and can take several seconds. The browser needs WebAssembly SIMD and a local server.

For your own sentences, install the optional [free speech service](local/LOCAL_SPEECH.md). It transcribes the English, translates it into Bulgarian and generates the base readings locally. Check both texts for errors, especially names and numbers. Free speech uses proportional timing and offers no reference score or Personal mode.

## What to listen for

| Playback | What changes |
| --- | --- |
| Original English | Your recording or the synthetic demo |
| Plain Bulgarian | A modeled voice with the base Bulgarian timing and pronunciation |
| Rhythm only | The same base voice with adapted timing, pauses and emphasis |
| Personal | The Rhythm only recording with local frequency changes derived from the English comparison |
| Light and Stronger | Two authored pronunciation examples with adapted timing |

Under **Start mode**, choose **Light**, **Rhythm only** or **Stronger** to hear that version first for guided samples and confident matches. Your browser saves only the mode name when local storage is available. Choose **Auto** to clear that preference and start confident matches in **Personal**. Changing playback after a take leaves the preference alone. Free speech and uncertain matches start with Rhythm only. Starting a blind comparison bypasses the preference.

In **Light**, switch on **Follow my intonation** to hear how the English pitch rises and falls carry over to Bulgarian. Switch it off to compare the exact same rendering without the adjustment. The option starts off on each page load and requires a confident guided match. The studio keeps the original playback if the pitch is unclear or already close. **Save full WAV** exports what you hear, with `light-intonation` in the filename when an adjustment was applied.

Select **Personal** or **Rhythm only** on a confident match to hear the comparison phrase by phrase. Tap an individual part to replay it. The initial selection highlights the group with the largest estimated tone adjustment. The excerpts use short fades and level matching. Use your own voice and label simulations when sharing.

## Listen without labels

For a fresh comparison, check **Start with a blind comparison** before recording or playing a sample. The app withholds labelled playback until you leave the comparison. You can also start from the phrase panel after listening normally.

1. Play English, A and B in order or listen to each one separately. Each clip must play through before you can answer.
2. Choose which Bulgarian version sounds closer to the way the English was spoken. Choose **No clear difference** if they sound alike, or **Neither** if both feel wrong.
3. Listen to the full sentence first, then the shorter phrases. The app reveals the labels after your last choice.

The test compares Personal with Rhythm only. Both use the same voice, duration and timing. For each pair, the player matches RMS levels and leaves peak headroom. It randomizes the labels, balances the two sides over phrase trials and inserts one identical pair. The summary keeps the whole sentence and the identical pair separate from phrase counts. Phrases with no measurable change are omitted. If there is no distinct pair, the studio offers ordinary playback.

Closing the dialog discards the responses. You can first save a JSON file with the prompt number, source type, order and choices. It contains no recording, transcript, filename or listener identifier. The app never sends responses to a server. Multiple phrases from one recording are related observations, so the counts cannot be treated as independent listener ratings.

## Run a listening study

Create a self-contained English and Bulgarian test and a separate results page with Node 22 or newer.

```sh
node scripts/build-panel.mjs --out ../synthetic-pilot
```

Give volunteers **AccentMirror-Listen.html**. Keep **AccentMirror-Results.html** to open returned JSON files offline. The pilot uses synthetic examples. The [study guide](LISTENER_STUDY.md) describes how to build a separate panel with a consenting speaker, protect recordings and interpret the results. Each session contributes at most one preference across four sentences. An identical comparison is reported separately.

## How it works

1. A browser audio worklet captures mono audio. The studio resamples to 22,050 Hz, removes exact digital silence at both edges before placing analysis frames, removes DC offset and quiet margins, and checks duration, clipping and signal variation. A bounded estimate of background level helps keep steady noise from extending the detected speech.
2. The worker compares 12 normalized cepstral features and energy using constrained dynamic time warping. A 231 KB index stores playback and scoring features for all 36 synthetic reference clips. The worker loads the waveform selected by the original timing alignment for voice transfer.
3. English word groups are linked to Bulgarian groups by meaning. The transfer estimates local pace and emphasis on a clock that excludes long pauses, then adds excess silence near a quiet point in the output.
4. OpenVoice V2 estimates the speaker characteristics. For the timing control, the worker stretches the converted Bulgarian representation before decoding. It reuses that audio for Personal so the two versions have identical timing and a common neural rendering.
5. For Personal, the worker measures local differences between the aligned English spectra in 14 overlapping frequency bands. It subtracts the median difference in each band across active frames to reduce persistent microphone and voice effects. It smooths the residuals and limits the adjustment to ±5 dB per band before energy normalization. Tiny changes are suppressed. For near-identical copies of the reference, an additional waveform check suppresses diffuse noise after aligning the delay and gain. This check is specific to copies of the same signal. Independent readings can still differ because of background noise. The studio maps each group by relative time, applies the response to overlapping windows of Bulgarian speech and reconstructs the waveform with the original spectral phases.

Personal transfers changes in frequency balance. Light and Stronger demonstrate separate [handwritten pronunciation rules](local/VOICE.md). None of these methods can establish that a specific consonant was substituted, identify a native language or determine a listener’s reaction. A different microphone, background noise and alignment errors can all change the result.

### Following intonation in Light

The [pitch tracker](dist/intonation.mjs) estimates periodicity using a [YIN-style difference function](https://pubmed.ncbi.nlm.nih.gov/12002874/). It compares the two recordings in semitones relative to their own median pitches. Within each matched group, it pairs the voiced sections in order using Light's own timing. It skips short or unreliable sections and caps each correction at 3.5 semitones. A [pitch-synchronous overlap-add](https://praat.org/manual/overlap-add.html) step repositions short sections of the waveform without changing the length of the clip. English and Bulgarian can distribute stress over different syllables, so a rise can still land on the wrong syllable.

## Reading the percentages

The **American English** and **British English** bars measure similarity to synthetic readings of the same sentence. The American bar averages San Francisco and Iowa. The British bar averages two readings from southern England and two from Edinburgh. Each voice counts equally within its group. Each bar independently ranges from 0 to 100. Both can be high.

The [calculation](dist/regions.mjs) uses the same Piper VCTK model for both groups. The separate LJ voice also generates the demo, so including it could favor the American bar. LJ and the two Australian readings remain available under **Compare samples**. The labels describe the training speakers. A shared pronunciation dictionary, individual voice differences and recording conditions all affect the result. A small gap does not establish a regional accent.

**Compare samples** shows the score for each of the nine voices. A separate check decides whether the recording matches the sentence closely enough to compare. Passing that check gives no points toward either bar. People can read the same words with different vowels, consonants and timing.

The [scorer](dist/speech.mjs) gives **85% to sound and 15% to rhythm**. It uses only audio and the selected sentence. There is no input for a speaker’s first language or background. The weights and scale are design choices. The percentage has no calibrated interpretation as fluency, human listener agreement or probability of sounding native.

1. For the sound comparison, the app floors band power relative to the recording level to reduce sensitivity to hiss. It aligns a second set of 12 cepstral features. Each pair contributes a distance based on spectral shape (40%), the direction of local changes (40%) and their magnitude (20%). The changes span 2, 4 and 8 frames in either direction, plus three intervals scaled to the length of the take.
2. Some reference voices are easier to match across speakers. For each of the six voices, the app measures the mean distance to the other voices reading the other three sentences. It divides that distance by the group mean to get a correction factor. The three extra voices use a factor of one.
3. Divide the aligned distance by that factor to get `d`. Let `b` be the take’s mean distance to the six voices reading the other three sentences. Sound similarity is `100 × max(0, 1 − (d / b)²)`. This gives zero sound credit at the mismatch baseline. Rhythm compares energy, relative timing and speaking rate. The bars average the displayed whole-number scores in each group.

The comparison is hidden for a weak or ambiguous script match. The separate sentence check requires an internal match of at least 72 out of 100. The best reading must lead every other script by two points and have a take-to-reference duration ratio between 0.52 and 1.85. For comparison, the studio shortens long internal pauses before it normalizes the sound features and measures duration. It keeps the original timestamps for playback. A second check looks for repeated halves, gaps in speech coverage and a better match to a fragment of the script or a reversed recording. These checks can miss omissions or reject complete readings. Guided mode still plays the selected translation. The match does not verify each word. [Reference voices and limitations](scripts/english/ENGLISH_AUDIO.md)

Two additional checks screen for continuous noise and incomplete phrases. The 90th percentile of short-window RMS levels must reach four times the 5th percentile. The first and last 30% of active reference speech must each cover at least 15% of the active take. These are heuristics, and some incomplete readings still pass.

### Can the higher bar identify an accent?

I tested this by removing each of the six voices from the entire reference bank before comparing its four readings. The remaining group sizes change in this check. The live bars always use all six voices. Run `node scripts/check-regions.mjs` to reproduce the comparison using the same rounding as the bars. Add `--check` to verify that all 24 readings received scores and that the table and total below still match. The release suite runs this check on every pull request.

| Held-out synthetic voice | Own group higher | Tie | Other group higher |
| --- | ---: | ---: | ---: |
| American | 8 | 0 | 0 |
| British | 9 | 0 | 7 |

The higher bar agreed with the training speaker’s region on 17 of 24 readings. The test removes the voice from both the reference comparisons and the correction factors. The same six voices recur across prompts and share a pronunciation dictionary. This small check illustrates why AccentMirror shows both similarities and leaves accent classification out. Assessing human perception would require independent listeners and recordings from new speakers.

### Do larger sound changes lower the scores?

Run `node --test tests/graded.test.mjs tests/pronunciation.test.mjs` to reproduce the current column. The previous column uses the same inputs with the [earlier scorer](https://github.com/NikolaT24/AccentMirror/commit/0f2c4a6f8428f51848df53c412e18b9e13641eaa). The table shows changes in percentage points, averaged over both bars.

| Synthetic comparison | Previous | Current |
| --- | ---: | ---: |
| Drop after local vowel and consonant edits, same timing and energy | 0.38 | 1.63 |
| Drop for the four altered demo readings, which also change pace | 1.13 | 6.25 |
| Drop after changing the spectral envelopes of several words, test voice excluded | 4.77 | 17.44 |
| Mean absolute change with white noise at 30 dB signal-to-noise ratio | 1.31 | 0.42 |
| Mean absolute change with white noise at 20 dB signal-to-noise ratio | 2.76 | 1.33 |

The [local edits](tests/graded.mjs) borrow sound patterns from short regions of the same synthetic voice. Word boundaries are approximate. Individual edits can leave a rounded score unchanged or move it in either direction. A change to a similar sound in a control word also moves the average by 0.25 points. At 30 dB, the worst individual noise shift rose from three points to seven despite the smaller average.

The broader stress test uses six voices and four prompts. It removes every recording by the test speaker, then transfers sound patterns between word centres in the same take. The mean score fell from 77.21 to 71.35 to 59.77 at zero, half and full edit strength. All 48 comparisons followed that order. These artificial changes test sensitivity. The clips share a synthesizer and do not represent a range of human accents. Real speech, microphone differences and listener judgments remain unvalidated.

## Data and credits

Guided recordings stay in browser memory. The optional service handles recordings and text on the loopback interface. The server allows revalidation of bundled speech assets and disables caching of API replies. Clear the take to discard it. WAV downloads remain on your device.

- [Audio, runtime and font credits](dist/credits/index.html)
- [OpenVoice export and model attribution](scripts/openvoice/README.md)
- [Local transcription, translation and setup](local/LOCAL_SPEECH.md)

## Verification

Run the release checks with Node 22 or newer and Python 3.12.

```sh
sh tests/test-release.sh
```

The tests cover audio validation, reference matching, timing, local frequency changes, WAV export, the local HTTP service and actual neural synthesis. Node runs the studio event handlers with a simulated DOM and a real worker thread. The optional browser checks cover layout, blind listening, offline study, the synthetic microphone, cancellation and WAV downloads.

```sh
python -m pip install playwright==1.51.0
# Skip this download if Chrome or Chromium is already on PATH.
python -m playwright install chromium
python tests/check_player.py
```

The runner looks for `google-chrome`, `chromium` and `chromium-browser` in that order. If none is on PATH, Playwright uses its own Chromium installation.

Two focused checks also run as part of the release tests.

- `node scripts/check-intonation.mjs` uses an independent autocorrelation estimator. It measures the change in median pitch between the first and last thirds of voiced frames. Both Bulgarian versions use the same frame positions. Across all 19 bundled phrase groups, the mean absolute difference from English falls from 3.097 to 1.635 semitones. Individual phrases can get worse. This measures a single feature of pitch movement.
- `node --test tests/match-quality.test.mjs` checks complete readings, including voices omitted from the reference set, and deliberately corrupted audio. The matching changes reduced scored corruptions from 350 to 16 out of 504. Complete readings accepted rose from 464 to 472 out of 472. A separate set excluded the test voice from all references. All 36 readings with two inserted pauses passed, but three of 36 readings with abrupt volume changes were rejected and 21 of 360 truncated readings still received scores. These are synthetic regression cases with repeated voices and prompts.

After changing the English clips, run `node scripts/index-voices.mjs`. Rebuild all paired example audio and phrase boundaries with `node tests/engine.mjs --demos`, then refresh the comparison files with `node scripts/score-demo.mjs`. Regeneration can vary because the voice model samples noise.

For a reproducible line count on a clean checkout, run `python scripts/count_lines.py` or add `--files`. The source column excludes blank lines, comment-only lines and Python docstrings. It includes HTML and CSS. Bundled library code is listed separately. Audio, models, reference data and documentation are excluded.

These checks use synthetic recordings. A useful next evaluation would recruit bilingual speakers and independent listeners, randomize control and Personal playback order, and report ratings on unseen speakers separately from the acoustic scores.
