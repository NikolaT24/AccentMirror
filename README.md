# AccentMirror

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

Select **Personal** or **Rhythm only** on a confident match to hear the comparison phrase by phrase. Tap an individual part to replay it. The initial selection highlights the group with the largest estimated tone adjustment. The excerpts use short fades and level matching. **Save full WAV** exports the selected main recording. Use your own voice and label simulations when sharing.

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
2. The worker compares 12 normalized cepstral features and energy using constrained dynamic time warping. A 206 KB index represents the 36 synthetic reference clips. The closest waveform is loaded for the detailed comparison.
3. English word groups are linked to Bulgarian groups by meaning. The transfer estimates local pace and emphasis on a clock that excludes long pauses, then adds excess silence near a quiet point in the output.
4. OpenVoice V2 estimates the speaker characteristics. For the timing control, the worker stretches the converted Bulgarian representation before decoding. It reuses that audio for Personal so the two versions have identical timing and a common neural rendering.
5. For Personal, the worker measures local differences between the aligned English spectra in 14 overlapping frequency bands. It subtracts the median difference in each band across active frames to reduce persistent microphone and voice effects. It smooths the residuals and limits the adjustment to ±5 dB per band before energy normalization. Tiny changes are suppressed. For near-identical copies of the reference, an additional waveform check suppresses diffuse noise after aligning the delay and gain. This check is specific to copies of the same signal. Independent readings can still differ because of background noise. The studio maps each group by relative time, applies the response to overlapping windows of Bulgarian speech and reconstructs the waveform with the original spectral phases.

The transferred quantity is a change in frequency balance. This method cannot establish that a specific consonant was substituted, identify a native language or determine a listener’s reaction. A different microphone, background noise and alignment errors can all change the result. Light and Stronger demonstrate separate [handwritten pronunciation rules](local/VOICE.md).

## Reading the percentage

**Compare samples** shows acoustic similarity to each of nine synthetic readings of the selected prompt. The index combines 78% aligned sound similarity and 22% rhythm similarity. These weights are heuristic. A value of 90% describes a comparison with that clip. It has no calibrated interpretation as pronunciation accuracy, fluency or probability of sounding native.

The comparison is hidden for a weak or ambiguous script match. The best reading must score at least 72%, lead every other script by two points and have a take-to-reference duration ratio between 0.52 and 1.85. Guided mode always plays the selected translation. The match does not verify each word. [Reference voices and limitations](scripts/english/ENGLISH_AUDIO.md)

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

The tests cover audio validation, reference matching, timing, local frequency changes, WAV export, the local HTTP service and actual neural synthesis. Node runs the studio event handlers with a simulated DOM and a real worker thread. For the Chrome layout, blind listening, offline study, synthetic microphone, cancellation and WAV download checks, install Python Playwright and Chrome or Chromium and run `python tests/check_player.py`.

After changing the English clips, run `node scripts/index-voices.mjs`. Rebuild all paired example audio and phrase boundaries with `node tests/engine.mjs --demos`, then refresh the comparison files with `node scripts/score-demo.mjs`. Regeneration can vary because the voice model samples noise.

For a reproducible line count on a clean checkout, run `python scripts/count_lines.py` or add `--files`. The source column excludes blank lines, comment-only lines and Python docstrings. It includes HTML and CSS. Bundled library code is listed separately. Audio, models, reference data and documentation are excluded.

These checks use synthetic recordings. A useful next evaluation would recruit bilingual speakers and independent listeners, randomize control and Personal playback order, and report ratings on unseen speakers separately from the acoustic scores.
